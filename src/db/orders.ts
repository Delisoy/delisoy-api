import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { pool, transaction } from './pool';
import { loadCatalog } from './catalog';
import { createOrderSchema } from '../schemas/createOrder';
import { quote } from '../lib/checkout';
import { calculateSoyBeans } from '../lib/pricing';
import { AppError } from '../lib/errors';
import type { Order } from '../types/shop';
import { createHash, randomUUID } from 'node:crypto';
import { activeFinanceEvent, snapshotOrderCosts } from './finance';

const statusSchema = z.enum(['AwaitingVerification', 'Confirmed', 'Preparing', 'Ready', 'Completed','Cancelled']);
export const orderQuerySchema = z.object({
  status: statusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});
export const statusPatchSchema = z.union([
  z.object({ action: z.literal('advance') }).strict(),
  z.object({ status: z.enum(['Confirmed','Preparing','Ready','Completed']) }).strict(),
  z.object({ status: z.literal('Cancelled'), cancellationReason: z.string().trim().min(2).max(200), expectedStatus: statusSchema.optional() }).strict(),
  z.object({ action: z.literal('restore'), paymentNotRefunded: z.boolean().optional() }).strict(),
]);

export async function getOrder(
  id: string,
  owner?: string,
  db: Pool | PoolClient = pool,
): Promise<Order> {
  const { rows } = await db.query(
    `SELECT o.*, COALESCE((SELECT jsonb_agg(
    jsonb_strip_nulls(jsonb_build_object('id', i.id, 'productId', i.product_id, 'name', i.name,
    'image', i.image, 'summary', i.summary, 'unitPrice', i.unit_price, 'quantity', i.quantity,
    'selection', i.selection)) ORDER BY i.position) FROM order_items i WHERE i.order_id = o.id), '[]') AS items
    FROM orders o WHERE o.id = $1 AND ($2::text IS NULL OR o.customer_id = $2)`,
    [id, owner ?? null],
  );
  const o = rows[0];
  if (!o) throw new AppError('NOT_FOUND', 404, 'Order not found.');
  const separator = o.contact.lastIndexOf(' · ');
  return {
    id: o.id,
    queue: `A${String(o.queue_number).padStart(3, '0')}`,
    date: o.created_at.toISOString(),
    status: o.status,
    type: o.type,
    source: o.source,
    payment: o.payment,
    method: o.method,
    paymentProof: o.proof_uploaded_at
      ? { uploadedAt: o.proof_uploaded_at.toISOString() }
      : undefined,
    paymentNote: o.proof_note ?? undefined,
    cancellationReason: o.cancellation_reason ?? undefined,
    statusBeforeCancellation: owner === undefined && o.status === 'Cancelled' ? o.status_before_cancellation ?? undefined : undefined,
    purchasedAt: o.created_at.toISOString(),
    items: o.items,
    total: o.total,
    contact: o.contact,
    customer: separator >= 0 ? { name: o.contact.slice(0, separator), phone: o.contact.slice(separator + 3) } : { name: o.contact, phone: '' },
    address: o.address ?? undefined,
    note: o.note ?? undefined,
    costs: {
      subtotal: o.subtotal,
      discount: o.discount,
      packaging: o.packaging,
      tax: o.tax,
      delivery: o.delivery,
      total: o.total,
    },
    rewardBeans: o.reward_beans,
    rewardsGranted: o.rewards_granted,
  };
}

/** Customer attaches a payment screenshot; replaces any earlier one. Returns the old file to delete. */
export async function setPaymentProof(id: string, owner: string, file: string) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      'SELECT status, payment, method, proof_file FROM orders WHERE id=$1 AND customer_id=$2 FOR UPDATE',
      [id, owner],
    );
    if (!rows[0]) throw new AppError('NOT_FOUND', 404, 'Order not found.');
    if (rows[0].status === 'Cancelled')
      throw new AppError('CONFLICT', 409, 'This order was cancelled.');
    if (rows[0].payment === 'Paid')
      throw new AppError('CONFLICT', 409, 'This order is already paid.');
    if (rows[0].method !== 'QRIS') throw new AppError('CONFLICT', 409, 'This order is not a QRIS order.');
    await client.query(
      'UPDATE orders SET proof_file=$2, proof_uploaded_at=now(), proof_note=NULL WHERE id=$1',
      [id, file],
    );
    return {
      order: await getOrder(id, owner, client),
      previous: rows[0].proof_file as string | null,
    };
  });
}

export async function proofFile(id: string, owner?: string) {
  const { rows } = await pool.query(
    'SELECT proof_file FROM orders WHERE id=$1 AND ($2::text IS NULL OR customer_id=$2)',
    [id, owner ?? null],
  );
  if (!rows[0]) throw new AppError('NOT_FOUND', 404, 'Order not found.');
  return rows[0].proof_file as string | null;
}

/** Staff could not match the screenshot to a payment; the customer is asked to upload again. */
export async function rejectPaymentProof(id: string, reason: string, actor: string, uploadedAt?: string) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      'SELECT status, payment, proof_file, proof_uploaded_at FROM orders WHERE id=$1 FOR UPDATE',
      [id],
    );
    if (!rows[0]) throw new AppError('NOT_FOUND', 404, 'Order not found.');
    if (rows[0].payment === 'Paid' || rows[0].status === 'Cancelled' || !rows[0].proof_file)
      throw new AppError('CONFLICT', 409, 'There is no pending proof to reject.');
    if (uploadedAt && rows[0].proof_uploaded_at?.toISOString() !== uploadedAt)
      throw new AppError('CONFLICT', 409, 'The QRIS proof changed. Review the latest screenshot first.');
    await client.query(
      'UPDATE orders SET proof_file=NULL, proof_uploaded_at=NULL, proof_note=$2 WHERE id=$1',
      [id, reason],
    );
    await client.query(
      'INSERT INTO audit_events(id,actor,text) VALUES ($1,$2,$3)',
      [randomUUID(), actor, `${id}: payment screenshot rejected (${reason}).`],
    );
    return {
      order: await getOrder(id, undefined, client),
      previous: rows[0].proof_file as string | null,
    };
  });
}

export async function listOrders(
  query: z.infer<typeof orderQuerySchema>,
  owner?: string,
) {
  return transaction(async (client) => {
    const args = [owner ?? null, query.status ?? null];
    const count = await client.query(
      `SELECT count(*)::integer AS total FROM orders
      WHERE ($1::text IS NULL OR customer_id = $1) AND ($2::text IS NULL OR status = $2)`,
      args,
    );
    const { rows } = await client.query(
      `SELECT id FROM orders
      WHERE ($1::text IS NULL OR customer_id = $1) AND ($2::text IS NULL OR status = $2)
      ORDER BY created_at DESC, id DESC LIMIT $3 OFFSET $4`,
      [...args, query.limit, query.offset],
    );
    const data = [];
    for (const row of rows) data.push(await getOrder(row.id, owner, client));
    return {
      data,
      meta: {
        total: count.rows[0].total,
        limit: query.limit,
        offset: query.offset,
      },
    };
  });
}

export async function createOrder(
  input: z.infer<typeof createOrderSchema>,
  owner: string,
  cashier = false,
  cashierTotal?: number,
): Promise<Order> {
  if (!input.items.length) throw new AppError('EMPTY_BAG', 422);
  return transaction(async (client) => {
    const requestHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${owner}:${input.requestKey}`]);
    const existing = await client.query('SELECT id,request_hash FROM orders WHERE customer_id=$1 AND request_key=$2',[owner,input.requestKey]);
    if (existing.rows[0]) {
      if (existing.rows[0].request_hash !== requestHash) throw new AppError('CONFLICT',409,'Request key already used for another order.');
      return getOrder(existing.rows[0].id,owner,client);
    }
    const catalog = await loadCatalog(client);
    const event = catalog.event;
    if (!event || !(cashier ? event.period === 'Bazar_Open' : ['Preorder_Open','Bazar_Open'].includes(event.period))) throw new AppError('CONFLICT',409,'Ordering is closed.');
    if (event.period === 'Preorder_Open' && event.deadline && Date.parse(event.deadline) <= Date.now()) throw new AppError('CONFLICT',409,'Preorder deadline has passed.');
    const { items, costs } = quote(
      input.items,
      input.voucher,
      input.contact.orderType,
      catalog,
    );
    if (cashier && (cashierTotal !== costs.total || !event.qrisImage)) throw new AppError('CONFLICT', 409, 'QRIS or the order total changed. Review the total before recording payment.');
    return insertOrder(client, input, owner, { items, costs }, cashier ? 'Cashier' : event.period === 'Bazar_Open' ? 'App_Onsite' : 'Preorder', { paid: cashier, requestHash });
  }, 'READ COMMITTED');
}

export async function insertOrder(
  client: PoolClient,
  input: z.infer<typeof createOrderSchema>,
  owner: string,
  { items, costs }: Pick<ReturnType<typeof quote>, 'items' | 'costs'>,
  source: Order['source'],
  options: { proof?: string; uploadedAt?: Date; paid?: boolean; requestHash?: string; eventId?: string | null },
) {
    await client.query(
      'INSERT INTO customers(id) VALUES ($1) ON CONFLICT DO NOTHING',
      [owner],
    );
    const number = await client.query(
      "SELECT nextval('order_number_seq') AS number",
    );
    const id = `DL-${Number(number.rows[0].number).toString(36).toUpperCase().padStart(8, '0')}`;
    const { contact } = input;
    await client.query(
      `INSERT INTO orders(id, customer_id, type, contact, address, note,
      subtotal, discount, packaging, tax, delivery, total, reward_beans)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        id,
        owner,
        contact.orderType,
        `${contact.name} · ${contact.phone}`,
        null,
        input.note || null,
        costs.subtotal,
        costs.discount,
        costs.packaging,
        costs.tax,
        costs.delivery,
        costs.total,
        source === 'Cashier' ? 0 : calculateSoyBeans(costs.total),
      ],
    );
    await client.query(`UPDATE orders SET source=$2,request_key=$3,request_hash=$4,
      proof_file=$5,proof_uploaded_at=$6,status=$7,payment=$8,
      paid_at=CASE WHEN $8='Paid' THEN now() END, paid_by=$9, finance_event_id=$10 WHERE id=$1`,
      [id, source, input.requestKey, options.requestHash ?? null, options.proof ?? null, options.uploadedAt ?? null,
        options.proof ? 'AwaitingVerification' : 'Confirmed', options.paid ? 'Paid' : 'Unpaid', options.paid ? owner.replace(/^walkin:/, '') : null,
        options.eventId === undefined ? await activeFinanceEvent(client) : options.eventId]);
    if (options.paid) await client.query('INSERT INTO audit_events(id,actor,text) VALUES ($1,$2,$3)', [randomUUID(), owner.replace(/^walkin:/, ''), `${id}: QRIS payment verified at the booth.`]);
    for (const [position, item] of items.entries())
      await client.query(
        `INSERT INTO order_items(id,order_id,position,product_id,name,image,summary,unit_price,quantity,selection,finance_components)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          item.id,
          id,
          position,
          item.productId,
          item.name,
          item.image,
          item.summary,
          item.unitPrice,
          item.quantity,
          JSON.stringify(item.selection),
          item.financeParts ? JSON.stringify(item.financeParts) : null,
        ],
      );
    return getOrder(id, owner, client);
}

export async function advanceOrder(
  id: string,
  patch: z.infer<typeof statusPatchSchema>,
  actor?: string,
) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM orders WHERE id = $1 FOR UPDATE',
      [id],
    );
    const order = rows[0];
    if (!order) throw new AppError('NOT_FOUND', 404, 'Order not found.');
    if ('action' in patch && patch.action === 'restore') {
      if (order.status !== 'Cancelled') throw new AppError('CONFLICT', 409, 'Only cancelled orders can be restored.');
      const paid = order.payment === 'Paid';
      if (paid && !patch.paymentNotRefunded) throw new AppError('VALIDATION_ERROR', 400, 'Confirm that the payment has not been refunded.');
      const target = paid && ['Preparing', 'Ready'].includes(order.status_before_cancellation)
        ? order.status_before_cancellation : paid || order.method === 'Cash' ? 'Confirmed' : 'AwaitingVerification';
      await client.query('UPDATE orders SET status=$2, cancellation_reason=NULL, status_before_cancellation=NULL WHERE id=$1', [id, target]);
      if (actor) await client.query('INSERT INTO audit_events(id,actor,text) VALUES ($1,$2,$3)',
        [randomUUID(), actor, `${id}: restored to ${target}. Previous cancellation: ${order.cancellation_reason ?? 'no reason recorded'}.`]);
      return getOrder(id, undefined, client);
    }
    const flow: Record<string, string> = {
      Confirmed: 'Preparing',
      Preparing: 'Ready',
      Ready: 'Completed',
    };
    const target = 'action' in patch ? flow[order.status] : patch.status;
    const cancel = target === 'Cancelled' && !['Completed','Cancelled'].includes(order.status);
    if (cancel && 'expectedStatus' in patch && patch.expectedStatus && patch.expectedStatus !== order.status)
      throw new AppError('CONFLICT', 409, 'Order status changed. Review it before cancelling.');
    if (cancel && (!('cancellationReason' in patch) || !patch.cancellationReason)) throw new AppError('VALIDATION_ERROR',400,'Cancellation reason required.');
    if (target === 'Completed' && order.payment !== 'Paid') throw new AppError('CONFLICT',409,'Record payment before completing this order.');
    if (!cancel && order.method === 'QRIS' && order.payment !== 'Paid')
      throw new AppError('CONFLICT', 409, 'Verify QRIS payment before moving this order forward.');
    if (!target || (!cancel && target !== flow[order.status]))
      throw new AppError('CONFLICT', 409, 'Invalid order status transition.');
    const { rows: [updated] } = await client.query("UPDATE orders SET status = $2, completed_at = CASE WHEN $2 = 'Completed' THEN clock_timestamp() ELSE completed_at END WHERE id = $1 RETURNING (completed_at AT TIME ZONE 'Asia/Jakarta')::date::text AS day", [
      id,
      target,
    ]);
    if (target === 'Completed') await snapshotOrderCosts(client, id, updated.day);
    if (cancel && 'cancellationReason' in patch) {
      await client.query('UPDATE orders SET cancellation_reason=$2, status_before_cancellation=$3 WHERE id=$1', [id, patch.cancellationReason, order.status]);
      if (actor) await client.query('INSERT INTO audit_events(id,actor,text) VALUES ($1,$2,$3)',
        [randomUUID(), actor, `${id}: cancelled (${patch.cancellationReason}).`]);
    }
    if (target === 'Completed' && order.source !== 'Cashier') {
      const grant = await client.query(
        `INSERT INTO reward_grants(order_id,customer_id,beans)
        VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING order_id`,
        [id, order.customer_id, order.reward_beans],
      );
      if (grant.rowCount)
        await client.query(
          `INSERT INTO loyalty(customer_id,beans,stamps) VALUES ($1,$2,1)
          ON CONFLICT (customer_id) DO UPDATE SET beans = loyalty.beans + EXCLUDED.beans, stamps = loyalty.stamps + 1`,
          [order.customer_id, order.reward_beans],
        );
      await client.query(
        'UPDATE orders SET rewards_granted = true WHERE id = $1',
        [id],
      );
    }
    return getOrder(id, undefined, client);
  }, 'READ COMMITTED');
}
