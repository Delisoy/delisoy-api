import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool, transaction } from '../../db/pool';
import { loadFinancialReport, reviewScope } from '../../db/finance';
import { businessDay, categories, costKey, expenseReviewQuery, financeQuery } from '../../lib/finance';
import { AppError } from '../../lib/errors';

const r = Router();
const uuid = z.uuid();
const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const amount = z.number().int().min(0).max(2147483647);
const date = z.iso.date();
const historicalDay = date.refine(day => day <= businessDay(), 'Enter a date no later than today (WIB).');
const ref = text(2, 300);
const expense = z.strictObject({ day: historicalDay, eventId: uuid.nullable(), category: z.enum(categories), description: text(2, 160), amount: amount.min(1), notes: text(0, 500) });
function parse<T>(schema: z.ZodType<T>, input: unknown) {
  const result = schema.safeParse(input);
  if (!result.success) throw new AppError('VALIDATION_ERROR', 400, result.error.issues[0]?.message);
  return result.data;
}
const conflict = (message: string) => new AppError('CONFLICT', 409, message);
const audit = (db: PoolClient, actor: string, detail: string) => db.query('INSERT INTO audit_events(id,actor,text) VALUES($1,$2,$3)', [randomUUID(), actor, detail]);
const eventExists = async (db: PoolClient, id: string | null) => {
  if (id && !(await db.query('SELECT 1 FROM finance_events WHERE id=$1', [id])).rowCount) throw new AppError('NOT_FOUND', 404, 'Bazaar event not found.');
};

async function targets(db: Pick<PoolClient, 'query'>) {
  const { rows } = await db.query<{ id: string; name: string; price: number; customization: { toppings?: { id: string; name: string; price: number; portion?: string }[]; bases?: { id: string; name: string }[]; broths?: { id: string; name: string }[]; includedFillings?: { choices?: { id: string; name: string }[] } } }>('SELECT id,name,price,customization FROM products WHERE active ORDER BY name,id');
  const entries = new Map<string, { key: string; name: string; kind: string; product: string | null; options?: string[]; price?: number | null; portion?: string; defaultIncluded?: string[] }>();
  for (const row of rows) {
    const options: string[] = [];
    const c = row.customization;
    for (const [kind, choices] of [['Base', c.bases], ['Broth', c.broths], ['Filling', c.includedFillings?.choices], ['Add-on', c.toppings]] as const) for (const option of choices ?? []) {
      const key = costKey(kind, option.id, kind === 'Add-on' ? undefined : row.id);
      const priced = option as { price?: number; portion?: string };
      const existing = entries.get(key);
      entries.set(key, { key, name: option.name, kind, product: kind === 'Add-on' ? null : row.name, price: kind === 'Add-on' && existing && existing.price !== priced.price ? null : priced.price, portion: priced.portion });
      options.push(key);
    }
    const key = costKey('Product', row.id);
    entries.set(key, { key, name: row.name, kind: 'Product', product: null, options, price: row.price, defaultIncluded: options.filter(key => ['Broth','Filling'].includes(JSON.parse(key)[0])) });
  }
  const snapshots = await db.query<{ key: string; name: string; kind: string; id: string }>(`SELECT DISTINCT ON (p->>'key') p->>'key' AS key,p->>'name' AS name,p->>'kind' AS kind,i.product_id AS id FROM order_items i CROSS JOIN LATERAL jsonb_array_elements(i.finance_components) p ORDER BY p->>'key',i.id`);
  for (const part of snapshots.rows) if (!entries.has(part.key)) entries.set(part.key, { key: part.key, name: part.name, kind: part.kind, product: part.kind === 'Product' || part.kind === 'Add-on' ? null : part.id });
  return entries;
}

const referenceRows = [
  ['Classic Soy Milk', 9100, 'Product', 'classic-soy-milk'], ['Jasmine Soy Milk Tea', 9500, 'Product', 'jasmine-soy-tea'], ['Chocolate Soy Milk', 11000, 'Product', 'chocolate-soy-milk'], ['Soy Pudding Bowl', 9000, 'Product', 'brown-sugar-pudding'], ['Tangyuan Bowl (3 pcs)', 15300, 'Product', 'tang-yuan-soy-bowl'], ['Complete Dessert Bowl', 14050, '', ''], ['Soy Pudding', 2750, 'Add-on', 'soy-pudding'], ['Jasmine Tea Jelly', 500, 'Add-on', 'jasmine-tea-jelly'], ['Chrysanthemum Tea Jelly', 1600, 'Add-on', 'chrysanthemum-tea-jelly'], ['QQ Ball (3 pcs)', 1350, 'Add-on', 'qq-ball'], ['Tangyuan (1 pc)', 3000, '', ''],
] as const;

r.get('/', async (req, res) => { res.set('Cache-Control', 'private, no-store').json({ data: await loadFinancialReport(parse(financeQuery, req.query)) }); });
r.get('/history', async (_req, res) => { res.set('Cache-Control', 'private, no-store').json({ data: await loadFinancialReport('history') }); });
r.get('/history/order-details', async (req, res) => {
  const { product } = parse(z.strictObject({ product: z.string().min(1).max(200).optional() }), req.query);
  const { orderDetails } = await loadFinancialReport('history', true);
  res.set('Cache-Control', 'private, no-store').json({ data: product ? orderDetails!.filter(line => line.productId === product) : orderDetails });
});
r.get('/order-details', async (req, res) => {
  const { orderDetails } = await loadFinancialReport(parse(financeQuery, req.query), true);
  res.set('Cache-Control', 'private, no-store').json({ data: orderDetails });
});
r.get('/settings', async (_req, res) => {
  const data = await transaction(async db => {
    const entries = await targets(db);
    const { rows: versions } = await db.query('SELECT id,cost_key AS key,amount,included,evidence,inactive,components FROM finance_hpp ORDER BY created_at DESC,id DESC');
    const { rows: events } = await db.query('SELECT id,name,event_date::text AS day,active FROM finance_events ORDER BY event_date DESC,id');
    const references = referenceRows.map(([name, amount, kind, id]) => ({ name, amount, key: entries.has(costKey(kind, id)) ? costKey(kind, id) : null }));
    return { targets: [...entries.values()].filter(x => ['Product','Add-on'].includes(x.kind) && x.price !== undefined), versions, events, references, revisions: Object.fromEntries([...versions].reverse().map(x => [x.key,x.id])) };
  });
  res.json({ data });
});
r.post('/hpp', async (req, res) => {
  const input = parse(z.strictObject({ key: text(1, 400), amount: amount.max(100000000), included: z.array(text(1, 400)).max(100), evidence: ref.optional(), expectedVersion: uuid.nullable().optional() }), req.body);
  const actor = res.locals.identity!.subject;
  const id = randomUUID();
  await transaction(async db => {
    const item = (await targets(db)).get(input.key);
    if (!item || input.included.some(key => !item.options?.includes(key))) throw new AppError('VALIDATION_ERROR', 400, 'Choose a valid catalog item and its bundled options.');
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`product-hpp:${input.key}`]);
    if (input.expectedVersion !== undefined) {
      const { rows: [latest] } = await db.query('SELECT id FROM finance_hpp WHERE cost_key=$1 ORDER BY created_at DESC,id DESC LIMIT 1', [input.key]);
      if ((latest?.id ?? null) !== input.expectedVersion) throw conflict('HPP changed. Refresh the costs and try again.');
    }
    await db.query('INSERT INTO finance_hpp(id,cost_key,effective_on,amount,included,evidence,actor,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,clock_timestamp())', [id, input.key, businessDay(), input.amount, [...new Set(input.included)], input.evidence ?? 'Saved through Finance Master HPP', actor]);
    await audit(db, actor, `Finance HPP version ${id} for ${item.name}`);
  }, 'READ COMMITTED');
  res.status(201).json({ data: { id } });
});
r.post('/events', async (req, res) => {
  const { name, day } = parse(z.strictObject({ name: text(2, 80), day: date }), req.body);
  const id = randomUUID();
  await transaction(async db => {
    await db.query('INSERT INTO finance_events(id,name,event_date) VALUES($1,$2,$3)', [id, name, day]);
    await audit(db, res.locals.identity!.subject, `Finance event created: ${id}`);
  });
  res.status(201).json({ data: { id } });
});
r.put('/active-event', async (req, res) => {
  const { id } = parse(z.strictObject({ id: uuid.nullable() }), req.body);
  await transaction(async db => {
    await db.query('SELECT pg_advisory_xact_lock(742019010)');
    await eventExists(db, id);
    await db.query('UPDATE finance_events SET active=false WHERE active');
    if (id) await db.query('UPDATE finance_events SET active=true WHERE id=$1', [id]);
    await audit(db, res.locals.identity!.subject, `Finance active event: ${id ?? 'none'}`);
  }, 'READ COMMITTED');
  res.json({ data: { id } });
});

// Global lock keeps expense reviews from racing an insert or edit. Reviews are intentionally conservative.
const expenseLock = (db: PoolClient) => db.query('SELECT pg_advisory_xact_lock(742019011)');
r.put('/expense-review', async (req, res) => {
  const query = parse(expenseReviewQuery, req.body);
  if (query.to >= businessDay()) throw new AppError('VALIDATION_ERROR', 400, 'Confirm coverage only after the reporting period ends.');
  await transaction(async db => {
    await expenseLock(db);
    await db.query(`INSERT INTO finance_expense_reviews(scope,reviewed_by) VALUES($1,$2) ON CONFLICT(scope) DO UPDATE SET reviewed_by=EXCLUDED.reviewed_by,reviewed_at=now()`, [reviewScope(query), res.locals.identity!.subject]);
  }, 'READ COMMITTED');
  res.json({ data: {} });
});
r.post('/expenses', async (req, res) => {
  const x = parse(expense, req.body);
  const id = randomUUID();
  await transaction(async db => {
    await expenseLock(db); await eventExists(db, x.eventId);
    await db.query('INSERT INTO finance_expenses(id,event_id,spent_on,category,description,amount,notes) VALUES($1,$2,$3,$4,$5,$6,$7)', [id, x.eventId, x.day, x.category, x.description, x.amount, x.notes]);
    await db.query('DELETE FROM finance_expense_reviews');
    await audit(db, res.locals.identity!.subject, `Finance expense added: ${id}, Rp${x.amount}`);
  }, 'READ COMMITTED');
  res.status(201).json({ data: { id } });
});
r.put('/expenses/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const x = parse(expense.extend({ revision: z.number().int().positive() }), req.body);
  await transaction(async db => {
    await expenseLock(db); await eventExists(db, x.eventId);
    const result = await db.query('UPDATE finance_expenses SET event_id=$2,spent_on=$3,category=$4,description=$5,amount=$6,notes=$7,revision=revision+1 WHERE id=$1 AND deleted_at IS NULL AND revision=$8', [id, x.eventId, x.day, x.category, x.description, x.amount, x.notes, x.revision]);
    if (!result.rowCount) throw conflict('Expense changed. Refresh and try again.');
    await db.query('DELETE FROM finance_expense_reviews');
    await audit(db, res.locals.identity!.subject, `Finance expense updated: ${id}, Rp${x.amount}`);
  }, 'READ COMMITTED');
  res.json({ data: { id } });
});
r.delete('/expenses/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const { revision } = parse(z.strictObject({ revision: z.number().int().positive() }), req.body);
  await transaction(async db => {
    await expenseLock(db);
    const result = await db.query('UPDATE finance_expenses SET deleted_at=now(),revision=revision+1 WHERE id=$1 AND deleted_at IS NULL AND revision=$2', [id, revision]);
    if (!result.rowCount) throw conflict('Expense changed. Refresh and try again.');
    await db.query('DELETE FROM finance_expense_reviews');
    await audit(db, res.locals.identity!.subject, `Finance expense removed: ${id}`);
  }, 'READ COMMITTED');
  res.status(204).end();
});

r.post('/adjustments', async (req, res) => {
  const x = parse(z.strictObject({ orderId: text(1, 40), day: historicalDay, kind: z.enum(['Refund', 'Sales adjustment']), merchandise: amount, packaging: amount, tax: amount, delivery: amount, evidence: ref }).refine(x => x.merchandise + x.packaging + x.tax + x.delivery > 0, 'Enter an amount to record.'), req.body);
  const id = randomUUID();
  await transaction(async db => {
    const { rows: [order] } = await db.query(`SELECT *, (COALESCE(paid_at,created_at) AT TIME ZONE 'Asia/Jakarta')::date::text AS paid_day FROM orders WHERE id=$1 FOR UPDATE`, [x.orderId]);
    if (!order || order.payment !== 'Paid') throw conflict('Choose an order with verified payment.');
    if (x.day < order.paid_day) throw conflict('Adjustment date cannot precede verified payment.');
    const { rows: [adjusted] } = await db.query('SELECT COALESCE(sum(merchandise),0)::int AS merchandise,COALESCE(sum(packaging),0)::int AS packaging,COALESCE(sum(tax),0)::int AS tax,COALESCE(sum(delivery),0)::int AS delivery FROM finance_adjustments WHERE order_id=$1', [x.orderId]);
    const max = { merchandise: order.subtotal - order.discount, packaging: order.packaging, tax: order.tax, delivery: order.delivery };
    if ((Object.keys(max) as (keyof typeof max)[]).some(key => x[key] + adjusted[key] > max[key])) throw conflict('Adjustment exceeds what remains of the original charge.');
    const saved = await db.query('INSERT INTO finance_adjustments(id,order_id,posted_on,kind,merchandise,packaging,tax,delivery,evidence,actor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(order_id,evidence) DO NOTHING', [id, x.orderId, x.day, x.kind, x.merchandise, x.packaging, x.tax, x.delivery, x.evidence, res.locals.identity!.subject]);
    if (!saved.rowCount) throw conflict('This evidence has already been recorded for the order.');
    await audit(db, res.locals.identity!.subject, `Finance ${x.kind.toLowerCase()} ${id} recorded for ${x.orderId}`);
  }, 'READ COMMITTED');
  res.status(201).json({ data: { id } });
});
r.put('/reconcile-order', async (req, res) => {
  const x = parse(z.strictObject({ orderId: text(1, 40), day: historicalDay.optional(), eventId: uuid.optional(), evidence: ref }).refine(x => x.day || x.eventId, 'Enter pickup date or verified event.'), req.body);
  await transaction(async db => {
    const { rows: [order] } = await db.query(`SELECT *, (COALESCE(paid_at,created_at) AT TIME ZONE 'Asia/Jakarta')::date::text AS paid_day FROM orders WHERE id=$1 FOR UPDATE`, [x.orderId]);
    if (!order || order.payment !== 'Paid' || order.status !== 'Completed') throw conflict('Choose a paid, picked-up order.');
    if (x.day && (order.completed_at || x.day < order.paid_day)) throw conflict('The pickup date is already recorded or precedes verified payment.');
    if (x.eventId && order.finance_event_id) throw conflict('This order already has an event.');
    await eventExists(db, x.eventId ?? null);
    await db.query("UPDATE orders SET completed_at=COALESCE(completed_at,$2::date::timestamp AT TIME ZONE 'Asia/Jakarta'),finance_event_id=COALESCE(finance_event_id,$3),finance_verified_by=$4,finance_evidence=$5 WHERE id=$1", [x.orderId, x.day ?? null, x.eventId ?? null, res.locals.identity!.subject, x.evidence]);
    await audit(db, res.locals.identity!.subject, `Finance order ${x.orderId} reconciled: ${x.evidence}`);
  }, 'READ COMMITTED');
  res.json({ data: {} });
});
export default r;
