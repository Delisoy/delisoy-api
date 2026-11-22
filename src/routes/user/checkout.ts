import { raw, Router } from 'express';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { loadCatalog } from '../../db/catalog';
import { getOrder, insertOrder } from '../../db/orders';
import { transaction } from '../../db/pool';
import { quote } from '../../lib/checkout';
import { AppError } from '../../lib/errors';
import { removeProof, saveProof } from '../../lib/proofs';
import { draftSchema } from '../../schemas/createOrder';
import { issueGuest } from '../auth';
import { activeFinanceEvent } from '../../db/finance';

const r = Router();
const lifetime = 30 * 60_000;
const recovery = 24 * 60 * 60_000;
type Draft = {
  id: string; input: z.infer<typeof draftSchema>; quote: ReturnType<typeof quote>;
  source: 'Preorder' | 'App_Onsite'; payment_code: string; merchant_name: string;
  proof_file: string | null; proof_uploaded_at: Date | null; order_id: string | null; created_at: Date; finance_event_id: string | null;
};
const expiresAt = (draft: Draft) => new Date(draft.created_at.getTime() + (draft.proof_file ? recovery : lifetime));
function view(draft: Draft) {
  return { id: draft.id, items: draft.quote.items.map(({ financeParts, ...item }) => item), costs: draft.quote.costs, contact: draft.input.contact,
    note: draft.input.note, voucher: draft.input.voucher, qrisImage: draft.payment_code,
    merchantName: draft.merchant_name, proofUploaded: !!draft.proof_file, orderId: draft.order_id, expiresAt: expiresAt(draft).toISOString() };
}
function requireFresh(draft: Draft) {
  if (Date.now() >= expiresAt(draft).getTime())
    throw new AppError('CONFLICT', 409, 'This payment session expired. If you already paid, contact Delisoy before paying again.');
}
async function find(client: PoolClient, id: string, owner: string) {
  if (!z.uuid().safeParse(id).success) throw new AppError('NOT_FOUND', 404);
  const { rows: [draft] } = await client.query<Draft>('SELECT * FROM checkout_drafts WHERE id=$1 AND owner=$2 FOR UPDATE', [id, owner]);
  if (!draft) throw new AppError('NOT_FOUND', 404, 'Checkout session not found.');
  return draft;
}

r.post('/', async (req, res) => {
  const parsed = draftSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, parsed.error.issues[0]?.message, parsed.error.issues);
  if (!parsed.data.items.length) throw new AppError('EMPTY_BAG', 422);
  if (!res.locals.identity) issueGuest(res);
  const owner: string = res.locals.identity!.subject;
  const input = parsed.data;
  const draft = await transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [owner]);
    const { rows: [existing] } = await client.query<Draft>('SELECT * FROM checkout_drafts WHERE id=$1 AND owner=$2', [input.requestKey, owner]);
    if (existing) {
      if (JSON.stringify(draftSchema.parse(existing.input)) !== JSON.stringify(input)) throw new AppError('CONFLICT', 409, 'This payment session belongs to a different checkout.');
      if (!existing.order_id) requireFresh(existing);
      return existing;
    }
    // Only discard abandoned, proof-free drafts for this device; retain payment evidence for reconciliation.
    await client.query(`DELETE FROM checkout_drafts WHERE owner=$1 AND order_id IS NULL
      AND proof_file IS NULL AND created_at < now() - interval '24 hours'`, [owner]);
    // ponytail: cap live sessions per device; use gateway-wide quotas when running publicly at scale.
    const live = await client.query('SELECT 1 FROM checkout_drafts WHERE owner=$1 AND order_id IS NULL AND created_at > now() - interval \'30 minutes\' LIMIT 8', [owner]);
    if (live.rowCount === 8) throw new AppError('FORBIDDEN', 429, 'Too many payment sessions. Wait or return to your existing checkout.');
    const catalog = await loadCatalog(client);
    const event = catalog.event;
    if (!event || !['Preorder_Open','Bazar_Open'].includes(event.period) || (event.period === 'Preorder_Open' && event.deadline && Date.parse(event.deadline) <= Date.now()))
      throw new AppError('CONFLICT', 409, 'Ordering is closed.');
    if (!event.qrisImage) throw new AppError('CONFLICT', 409, 'QRIS is not available yet. Do not make a payment.');
    const snapshot = quote(input.items, input.voucher, 'Pickup', catalog);
    if (snapshot.costs.total !== input.expectedTotal) throw new AppError('CONFLICT', 409, 'The total changed. Review the new price before paying.');
    const { rows: [draft] } = await client.query<Draft>(`INSERT INTO checkout_drafts(id,owner,quote,input,source,payment_code,merchant_name,finance_event_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [input.requestKey, owner, JSON.stringify(snapshot), JSON.stringify(input),
      event.period === 'Bazar_Open' ? 'App_Onsite' : 'Preorder', event.qrisImage, event.merchantName || 'Delisoy', await activeFinanceEvent(client)]);
    return draft;
  }, 'READ COMMITTED');
  res.status(201).json({ data: view(draft) });
});

r.use((_req, res, next) => res.locals.identity ? next() : next(new AppError('UNAUTHORIZED', 401, 'Checkout session is not available on this device.')));
r.get('/:id', async (req, res) => {
  const draft = await transaction(client => find(client, req.params.id, res.locals.identity!.subject));
  res.json({ data: view(draft) });
});
r.put('/:id/proof', raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '4mb' }), async (req, res) => {
  let file: string | undefined;
  try {
    const { updated, previous } = await transaction(async client => {
      const draft = await find(client, String(req.params.id), res.locals.identity!.subject);
      if (draft.order_id) throw new AppError('CONFLICT', 409, 'This order was already placed.');
      requireFresh(draft);
      file = await saveProof(draft.id.toUpperCase(), req.body);
      const { rows: [updated] } = await client.query<Draft>('UPDATE checkout_drafts SET proof_file=$2,proof_uploaded_at=now() WHERE id=$1 RETURNING *', [draft.id, file]);
      return { updated, previous: draft.proof_file };
    }, 'READ COMMITTED');
    if (previous !== file) await removeProof(previous);
    file = undefined;
    res.json({ data: view(updated) });
  } catch (error) {
    await removeProof(file);
    throw error;
  }
});
r.post('/:id/commit', async (req, res) => {
  const owner: string = res.locals.identity!.subject;
  const order = await transaction(async client => {
    const draft = await find(client, req.params.id, owner);
    if (draft.order_id) return getOrder(draft.order_id, owner, client);
    requireFresh(draft);
    if (!draft.proof_file || !draft.proof_uploaded_at) throw new AppError('VALIDATION_ERROR', 400, 'Upload QRIS payment proof first.');
    // Use the amount and item snapshot that was shown before payment, even if the menu changes.
    const placed = await insertOrder(client, draft.input, owner, draft.quote, draft.source, { proof: draft.proof_file, uploadedAt: draft.proof_uploaded_at, eventId: draft.finance_event_id });
    await client.query('UPDATE checkout_drafts SET order_id=$2 WHERE id=$1', [draft.id, placed.id]);
    return placed;
  }, 'READ COMMITTED');
  res.status(201).json({ data: order });
});
r.delete('/:id', async (req, res) => {
  await transaction(async client => {
    const draft = await find(client, req.params.id, res.locals.identity!.subject);
    if (draft.order_id || draft.proof_file) throw new AppError('CONFLICT', 409, 'This checkout has payment evidence. Contact Delisoy before starting again.');
    await client.query('DELETE FROM checkout_drafts WHERE id=$1', [draft.id]);
  }, 'READ COMMITTED');
  res.status(204).end();
});

export default r;
