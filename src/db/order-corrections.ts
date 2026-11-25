import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { z } from 'zod';
import { transaction } from './pool';
import { getOrder } from './orders';
import { AppError } from '../lib/errors';
import { calculateSoyBeans } from '../lib/pricing';
import { editableLine, removeAddons, type correctionInput } from '../lib/order-correction';

async function load(client: PoolClient, id: string, lock = false) {
  const { rows: [order] } = await client.query(`SELECT id,status,payment,method,paid_at,paid_by,
    proof_file,proof_uploaded_at,proof_note,subtotal,discount,packaging,tax,delivery,total,
    reward_beans,rewards_granted,source,completed_at,finance_event_id
    FROM orders WHERE id=$1${lock ? ' FOR UPDATE' : ''}`, [id]);
  if (!order) throw new AppError('NOT_FOUND', 404, 'Order not found.');
  const { rows: items } = await client.query<Parameters<typeof editableLine>[0]>(`SELECT id,product_id,name,summary,quantity,unit_price,
    selection,finance_components,finance_costs FROM order_items WHERE order_id=$1 ORDER BY position`, [id]);
  const { rows: [flags] } = await client.query(`SELECT EXISTS (SELECT 1 FROM finance_adjustments WHERE order_id=$1) AS adjusted,
    EXISTS (SELECT 1 FROM order_corrections WHERE order_id=$1 AND qris_received IS NOT NULL) AS reconciled,
    (SELECT count(*)::int FROM order_corrections WHERE order_id=$1) AS edits`, [id]);
  const revision = createHash('sha256').update(JSON.stringify([order, items, flags])).digest('hex');
  const requiresPayment = order.payment === 'Paid' || Boolean(order.proof_file);
  const willVerifyPayment = requiresPayment && order.payment === 'Unpaid' && ['AwaitingVerification', 'Confirmed', 'Preparing'].includes(order.status);
  const eligible = items.flatMap(line => editableLine(line) ?? []);
  const blocked = order.method !== 'QRIS' ? 'This editor supports QRIS orders only.'
    : flags.adjusted || flags.reconciled ? 'This order already has a financial correction. Review it in the order history or Finance.'
    // ponytail: Edit untaxed, undiscounted orders until checkout stores its original pricing rules.
    : order.discount || order.tax ? 'This order has a discount or tax. Its original pricing rules cannot be recalculated here.'
    : order.subtotal !== items.reduce((sum, line) => sum + line.unit_price * line.quantity, 0)
      ? 'The stored item prices do not match the original subtotal.'
      : !eligible.length ? 'No add-ons with confirmed original prices can be removed from this order.' : null;
  return { order, eligible, revision, requiresPayment, willVerifyPayment, blocked };
}

export function orderCorrectionDetails(id: string) {
  return transaction(async client => {
    const { order, eligible, revision, requiresPayment, willVerifyPayment, blocked } = await load(client, id);
    const { rows: history } = await client.query(`SELECT c.revision, COALESCE(a.name, c.actor) AS actor, c.reason,
      c.created_at AS date, c.before_state->'total' AS "originalTotal", c.after_state->'total' AS "correctedTotal",
      c.removed, c.qris_received AS "qrisReceived"
      FROM order_corrections c LEFT JOIN accounts a ON a.id::text=c.actor
      WHERE c.order_id=$1 ORDER BY c.created_at DESC, c.revision LIMIT 50`, [id]);
    return { revision, total: order.total, requiresPayment, willVerifyPayment, blocked, history,
      lines: blocked ? [] : eligible.map(({ line, selection, parts, addons, baseSummary }) => ({
        id: line.id, name: line.name, quantity: line.quantity, baseSummary,
        includedCount: selection.unassignedFillings ?? parts.filter(part => part.kind === 'Filling').reduce((sum, part) => sum + part.units, 0),
        addons: addons.map(({ id, name, unitPrice }) => ({ id, name, unitPrice })),
      })),
    };
  });
}

export function correctOrder(id: string, input: z.infer<typeof correctionInput>, actor: string) {
  return transaction(async client => {
    const { order, eligible, revision, requiresPayment, willVerifyPayment, blocked } = await load(client, id, true);
    if (revision !== input.revision) {
      const { rows: [previous] } = await client.query(`SELECT after_state->'request' AS request, actor FROM order_corrections WHERE order_id=$1 AND revision=$2`, [id, input.revision]);
      const key = (request: typeof input) => JSON.stringify([request.itemId, [...request.addonIds].sort(), request.reason, request.qrisReceived]);
      if (previous?.actor === actor && key(previous.request) === key(input)) return getOrder(id, undefined, client);
      throw new AppError('CONFLICT', 409, 'This order changed. Reload it before saving a correction.');
    }
    if (blocked) throw new AppError('CONFLICT', 409, blocked);
    const editable = eligible.find(({ line }) => line.id === input.itemId);
    const update = editable && removeAddons(editable, input.addonIds);
    if (!editable || !update) throw new AppError('VALIDATION_ERROR', 400, 'Choose existing paid add-ons from one item.');
    const subtotal = order.subtotal - update.subtotalReduction;
    const total = order.total - update.subtotalReduction;
    if (requiresPayment ? input.qrisReceived !== total : input.qrisReceived !== null) {
      throw new AppError('VALIDATION_ERROR', 400, requiresPayment
        ? 'The QRIS amount received must match the corrected total. Do not save if a balance or refund is due.'
        : 'Verify that no payment was received before correcting this order without a payment record.');
    }
    const verify = willVerifyPayment;
    const status = verify && order.status === 'AwaitingVerification' ? 'Confirmed' : order.status;
    const payment = verify ? 'Paid' : order.payment;
    const rewardBeans = order.rewards_granted || order.status === 'Completed' ? order.reward_beans : order.source === 'Cashier' ? 0 : calculateSoyBeans(total);
    await client.query(`UPDATE order_items SET unit_price=$3, summary=$4, selection=$5, finance_components=$6, finance_costs=$7
      WHERE order_id=$1 AND id=$2`, [id, input.itemId, update.unitPrice, update.summary, JSON.stringify(update.selection), JSON.stringify(update.parts), update.costs && JSON.stringify(update.costs)]);
    await client.query(`UPDATE orders SET subtotal=$2,total=$3,reward_beans=$4,status=$5,payment=$6,
      paid_at=CASE WHEN $7 THEN now() ELSE paid_at END, paid_by=CASE WHEN $7 THEN $8 ELSE paid_by END WHERE id=$1`,
      [id, subtotal, total, rewardBeans, status, payment, verify, actor]);
    const before = { subtotal: order.subtotal, total: order.total, payment: order.payment, status: order.status,
      proofUploadedAt: order.proof_uploaded_at, item: editable.line };
    const after = { subtotal, total, payment, status, request: input,
      item: { ...editable.line, unit_price: update.unitPrice, summary: update.summary, selection: update.selection,
        finance_components: update.parts, finance_costs: update.costs } };
    await client.query(`INSERT INTO order_corrections(order_id,revision,actor,reason,before_state,after_state,removed,qris_received)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [id, revision, actor, input.reason, JSON.stringify(before), JSON.stringify(after), JSON.stringify(update.removed), input.qrisReceived]);
    await client.query('INSERT INTO audit_events(id,actor,text) VALUES($1,$2,$3)', [randomUUID(), actor,
      `${id}: order corrected from Rp${order.total} to Rp${total}${verify ? '; QRIS verified manually' : ''}.`]);
    return getOrder(id, undefined, client);
  }, 'READ COMMITTED');
}
