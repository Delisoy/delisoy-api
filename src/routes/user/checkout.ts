import express, { Router } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { loadCatalog } from '../../db/catalog';
import { getOrder, insertOrder } from '../../db/orders';
import { pool, transaction } from '../../db/pool';
import { quote } from '../../lib/checkout';
import { AppError } from '../../lib/errors';
import { requireUser } from '../../middleware/auth';
import { accountContactSchema } from '../../schemas/accountContact';
import { createOrderSchema } from '../../schemas/createOrder';

const startSchema = createOrderSchema
  .pick({ items: true, voucher: true, note: true })
  .extend({
    expectedTotal: z.number().int().positive(),
  })
  .strict();
const snapshotSelect =
  'id, snapshot, proof_version AS "proofVersion", order_id AS "orderId"';
type Snapshot = ReturnType<typeof quote> & {
  source: 'Preorder' | 'App_Onsite';
  qrisImage: string;
  merchantName: string;
  note: string;
};
type Draft = {
  id: string;
  snapshot: Snapshot;
  proofVersion: string | null;
  orderId: string | null;
};
const view = ({ id, snapshot, proofVersion, orderId }: Draft) => ({
  id,
  items: snapshot.items,
  costs: snapshot.costs,
  voucher: snapshot.activeVoucher?.code,
  note: snapshot.note,
  qrisImage: orderId ? '' : snapshot.qrisImage,
  merchantName: snapshot.merchantName,
  proofVersion,
  orderId,
});
const checkoutId = (id: unknown) => {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success)
    throw new AppError('NOT_FOUND', 404, 'Checkout not found.');
  return parsed.data;
};
const r = Router();
r.use(requireUser, (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

r.get('/', async (_req, res) => {
  const { rows } = await pool.query<Draft>(
    `SELECT ${snapshotSelect} FROM qris_checkouts WHERE account_id=$1 AND order_id IS NULL`,
    [res.locals.identity!.subject],
  );
  res.json({ data: rows[0] ? view(rows[0]) : null });
});

r.post('/', async (req, res) => {
  const parsed = startSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400);
  const { items, voucher, note, expectedTotal } = parsed.data;
  if (!items.length) throw new AppError('EMPTY_BAG', 422);
  const owner = res.locals.identity!.subject;
  const draft = await transaction(async (db) => {
    const account = await db.query(
      'SELECT name, phone, COALESCE(reminder_email, email) AS "reminderEmail" FROM accounts WHERE id=$1 FOR UPDATE',
      [owner],
    );
    if (!accountContactSchema.safeParse(account.rows[0]).success)
      throw new AppError(
        'VALIDATION_ERROR',
        422,
        'Complete your contact details before paying.',
      );
    const ongoing = await db.query<Draft>(
      `SELECT ${snapshotSelect} FROM qris_checkouts WHERE account_id=$1 AND order_id IS NULL`,
      [owner],
    );
    if (ongoing.rows[0]) return view(ongoing.rows[0]);
    const catalog = await loadCatalog(db);
    const event = catalog.event;
    if (
      !event ||
      !['Preorder_Open', 'Bazar_Open'].includes(event.period) ||
      (event.period === 'Preorder_Open' &&
        event.deadline &&
        Date.parse(event.deadline) <= Date.now())
    )
      throw new AppError(
        'CONFLICT',
        409,
        'Ordering is closed. Do not make a payment.',
      );
    if (!event.qrisImage)
      throw new AppError(
        'CONFLICT',
        409,
        'QRIS is not available. Do not make a payment.',
      );
    const priced = quote(items, voucher, 'Pickup', catalog);
    if (priced.costs.total !== expectedTotal)
      throw new AppError(
        'CONFLICT',
        409,
        'The total changed. Review it before paying.',
      );
    const snapshot: Snapshot = {
      ...priced,
      note,
      source: event.period === 'Bazar_Open' ? 'App_Onsite' : 'Preorder',
      qrisImage: event.qrisImage,
      merchantName: event.merchantName ?? 'Delisoy',
    };
    const { rows } = await db.query<Draft>(
      `INSERT INTO qris_checkouts(id, account_id, snapshot) VALUES ($1,$2,$3) RETURNING ${snapshotSelect}`,
      [randomUUID(), owner, snapshot],
    );
    return view(rows[0]);
  }, 'READ COMMITTED');
  res.status(201).json({ data: draft });
});

r.get('/:id', async (req, res) => {
  const { rows } = await pool.query<Draft>(
    `SELECT ${snapshotSelect} FROM qris_checkouts WHERE id=$1 AND account_id=$2`,
    [checkoutId(req.params.id), res.locals.identity!.subject],
  );
  if (!rows[0]) throw new AppError('NOT_FOUND', 404, 'Checkout not found.');
  res.json({ data: view(rows[0]) });
});

r.delete('/:id', async (req, res) => {
  const { rowCount } = await pool.query(
    'DELETE FROM qris_checkouts WHERE id=$1 AND account_id=$2 AND proof IS NULL AND order_id IS NULL',
    [checkoutId(req.params.id), res.locals.identity!.subject],
  );
  if (!rowCount)
    throw new AppError('CONFLICT', 409, 'This checkout cannot be discarded.');
  res.status(204).end();
});

const formats = new Set(['png', 'jpeg', 'webp']);
r.put(
  '/:id/proof',
  express.raw({ type: 'application/octet-stream', limit: '5mb' }),
  async (req, res) => {
    const id = checkoutId(req.params.id);
    const owner = res.locals.identity!.subject;
    const draft = await pool.query(
      'SELECT 1 FROM qris_checkouts WHERE id=$1 AND account_id=$2 AND order_id IS NULL',
      [id, owner],
    );
    if (!draft.rowCount)
      throw new AppError('NOT_FOUND', 404, 'Checkout not found.');
    if (!Buffer.isBuffer(req.body) || !req.body.length)
      throw new AppError(
        'VALIDATION_ERROR',
        400,
        'Choose a PNG, JPEG or WebP image.',
      );
    let proof: Buffer;
    try {
      const image = sharp(req.body, { limitInputPixels: 24_000_000 });
      const { format, pages = 1 } = await image.metadata();
      if (!format || !formats.has(format) || pages !== 1)
        throw new Error('Unsupported image');
      proof = await image
        .autoOrient()
        .resize({
          width: 2048,
          height: 3072,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 90 })
        .toBuffer();
    } catch {
      throw new AppError(
        'VALIDATION_ERROR',
        400,
        'Use a readable PNG, JPEG or WebP screenshot.',
      );
    }
    const proofVersion = randomUUID();
    const { rowCount } = await pool.query(
      'UPDATE qris_checkouts SET proof=$3, proof_version=$4 WHERE id=$1 AND account_id=$2 AND order_id IS NULL',
      [id, owner, proof, proofVersion],
    );
    if (!rowCount)
      throw new AppError('CONFLICT', 409, 'This checkout is no longer open.');
    res.json({ data: { proofVersion } });
  },
);

r.get('/:id/proof', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT proof FROM qris_checkouts WHERE id=$1 AND account_id=$2 AND proof IS NOT NULL',
    [checkoutId(req.params.id), res.locals.identity!.subject],
  );
  if (!rows[0])
    throw new AppError('NOT_FOUND', 404, 'Payment proof not found.');
  res.set('X-Content-Type-Options', 'nosniff').type('webp').send(rows[0].proof);
});

r.post('/:id/commit', async (req, res) => {
  const id = checkoutId(req.params.id);
  const owner = res.locals.identity!.subject;
  const version = z
    .object({ proofVersion: z.uuid() })
    .strict()
    .safeParse(req.body);
  if (!version.success)
    throw new AppError(
      'VALIDATION_ERROR',
      400,
      'Upload payment proof before placing the order.',
    );
  const order = await transaction(async (db) => {
    const {
      rows: [draft],
    } = await db.query<Draft>(
      `SELECT ${snapshotSelect} FROM qris_checkouts WHERE id=$1 AND account_id=$2 FOR UPDATE`,
      [id, owner],
    );
    if (!draft) throw new AppError('NOT_FOUND', 404, 'Checkout not found.');
    if (draft.orderId) return getOrder(draft.orderId, owner, db);
    if (draft.proofVersion !== version.data.proofVersion)
      throw new AppError(
        'CONFLICT',
        409,
        'Payment proof changed. Refresh the checkout and review the uploaded image.',
      );
    const account = await db.query(
      'SELECT name, phone, COALESCE(reminder_email, email) AS "reminderEmail" FROM accounts WHERE id=$1',
      [owner],
    );
    const contact = accountContactSchema.safeParse(account.rows[0]);
    if (!contact.success)
      throw new AppError(
        'VALIDATION_ERROR',
        422,
        'Complete your contact details before placing the order.',
      );
    const { name, phone } = contact.data;
    const created = await insertOrder(
      db,
      owner,
      {
        requestKey: id,
        contact: { name, phone, orderType: 'Pickup', address: '' },
        note: draft.snapshot.note,
      },
      {
        ...draft.snapshot,
        requestHash: createHash('sha256').update(id).digest('hex'),
      },
    );
    await db.query('UPDATE qris_checkouts SET order_id=$2 WHERE id=$1', [
      id,
      created.id,
    ]);
    return { ...created, hasPaymentProof: true };
  }, 'READ COMMITTED');
  res.status(201).json({ data: order });
});

export default r;
