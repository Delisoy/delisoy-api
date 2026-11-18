import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { pool, transaction } from './pool';
import { loadCatalog } from './catalog';
import { createOrderSchema } from '../schemas/createOrder';
import { quote } from '../lib/checkout';
import { calculateSoyBeans } from '../lib/pricing';
import { AppError } from '../lib/errors';
import type { Order } from '../types/shop';
import { createHash } from 'node:crypto';

const statusSchema = z.enum(['Confirmed', 'Preparing', 'Ready', 'Completed','Cancelled']);
export const orderQuerySchema = z.object({
  status: statusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});
export const statusPatchSchema = z.union([
  z.object({ action: z.literal('advance') }).strict(),
  z.object({ status: z.enum(['Confirmed','Preparing','Ready','Completed']) }).strict(),
  z.object({ status: z.literal('Cancelled'), cancellationReason: z.string().trim().min(2).max(200) }).strict(),
]);

export async function getOrder(
  id: string,
  owner?: string,
  db: Pool | PoolClient = pool,
): Promise<Order> {
  const { rows } = await db.query(
    `SELECT o.*, EXISTS(SELECT 1 FROM qris_checkouts q WHERE q.order_id = o.id) AS has_payment_proof, COALESCE((SELECT jsonb_agg(
    jsonb_strip_nulls(jsonb_build_object('id', i.id, 'productId', i.product_id, 'name', i.name,
    'image', i.image, 'summary', i.summary, 'unitPrice', i.unit_price, 'quantity', i.quantity,
    'selection', i.selection)) ORDER BY i.position) FROM order_items i WHERE i.order_id = o.id), '[]') AS items
    FROM orders o WHERE o.id = $1 AND ($2::text IS NULL OR o.customer_id = $2)`,
    [id, owner ?? null],
  );
  const o = rows[0];
  if (!o) throw new AppError('NOT_FOUND', 404, 'Order not found.');
  return {
    id: o.id,
    queue: `A${String(o.queue_number).padStart(3, '0')}`,
    date: o.created_at.toISOString(),
    status: o.status,
    type: o.type,
    source: o.source,
    payment: o.payment,
    method: o.method,
    hasPaymentProof: o.has_payment_proof,
    cancellationReason: o.cancellation_reason ?? undefined,
    purchasedAt: o.created_at.toISOString(),
    items: o.items,
    total: o.total,
    contact: o.contact,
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
    return insertOrder(client, owner, input, { items, costs, source: cashier ? 'Cashier' : event.period === 'Bazar_Open' ? 'App_Onsite' : 'Preorder', requestHash });
  }, 'READ COMMITTED');
}

export async function insertOrder(
  client: PoolClient,
  owner: string,
  input: Pick<z.infer<typeof createOrderSchema>, 'requestKey' | 'contact' | 'note'>,
  snapshot: Pick<ReturnType<typeof quote>, 'items' | 'costs'> & { source: Order['source']; requestHash: string },
): Promise<Order> {
    const { items, costs, source, requestHash } = snapshot;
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
    await client.query('UPDATE orders SET source=$2,request_key=$3,request_hash=$4 WHERE id=$1',[id,source,input.requestKey,requestHash]);
    for (const [position, item] of items.entries())
      await client.query(
        `INSERT INTO order_items(id,order_id,position,product_id,name,image,summary,unit_price,quantity,selection)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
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
        ],
      );
    return getOrder(id, owner, client);
}

export async function advanceOrder(
  id: string,
  patch: z.infer<typeof statusPatchSchema>,
) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM orders WHERE id = $1 FOR UPDATE',
      [id],
    );
    const order = rows[0];
    if (!order) throw new AppError('NOT_FOUND', 404, 'Order not found.');
    const flow: Record<string, string> = {
      Confirmed: 'Preparing',
      Preparing: 'Ready',
      Ready: 'Completed',
    };
    const target = 'action' in patch ? flow[order.status] : patch.status;
    const cancel = target === 'Cancelled' && !['Completed','Cancelled'].includes(order.status);
    if (cancel && (!('cancellationReason' in patch) || !patch.cancellationReason)) throw new AppError('VALIDATION_ERROR',400,'Cancellation reason required.');
    if (target === 'Completed' && order.payment !== 'Paid') throw new AppError('CONFLICT',409,'Record payment before completing this order.');
    if (!target || (!cancel && target !== flow[order.status]))
      throw new AppError('CONFLICT', 409, 'Invalid order status transition.');
    await client.query('UPDATE orders SET status = $2 WHERE id = $1', [
      id,
      target,
    ]);
    if (cancel) await client.query('UPDATE orders SET cancellation_reason=$2 WHERE id=$1',[id,'cancellationReason' in patch ? patch.cancellationReason : '']);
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
  });
}
