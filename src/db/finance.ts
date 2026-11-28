import type { PoolClient } from 'pg';
import { transaction } from './pool';
import { applyCosts, businessDay, costKey, financialReport, legacyParts, menuStatement, usesOrderDate, type Adjustment, type Cost, type Expense, type FinanceQuery, type Part, type Sale } from '../lib/finance';

export async function activeFinanceEvent(client: PoolClient): Promise<string | null> {
  const { rows } = await client.query('SELECT id FROM finance_events WHERE active');
  return rows[0]?.id ?? null;
}

async function currentCosts(client: PoolClient, keys: string[]) {
  const { rows } = await client.query<Cost & { key: string; inactive: boolean }>(`SELECT DISTINCT ON (cost_key) cost_key AS key,id AS version,amount,included,inactive FROM finance_hpp WHERE cost_key=ANY($1::text[]) ORDER BY cost_key,created_at DESC,id DESC`, [keys]);
  return new Map(rows.filter(x => !x.inactive).map(({ key, ...cost }) => [key, cost]));
}

export async function snapshotOrderCosts(client: PoolClient, id: string) {
  const { rows: lines } = await client.query<{ id: string; finance_components: Part[] }>('SELECT id, finance_components FROM order_items WHERE order_id=$1 AND finance_components IS NOT NULL AND finance_costs IS NULL', [id]);
  if (!lines.length) return;
  const keys = [...new Set(lines.flatMap(line => line.finance_components.map(part => part.key)))];
  const versions = await currentCosts(client, keys);
  await client.query('UPDATE order_items i SET finance_costs=v.costs FROM jsonb_to_recordset($1::jsonb) AS v(id uuid, costs jsonb) WHERE i.id=v.id AND i.finance_costs IS NULL', [JSON.stringify(lines.map(line => ({ id: line.id, costs: applyCosts(line.finance_components, versions) })))]);
}

export const reviewScope = ({ from, to, event }: FinanceQuery) => JSON.stringify([from, to, event ?? null]);

type ReportSale = Omit<Sale, 'items'> & { items: (Sale['items'][number] & { components: Part[] | null; selection: unknown })[] };

async function applyCurrentCosts(client: PoolClient, sales: ReportSale[]) {
  const lines = sales.flatMap(sale => sale.items.map(item => ({ item, parts: item.components ?? item.parts ?? legacyParts(item, item.selection) })));
  const keys = [...new Set(lines.flatMap(({ item, parts }) => parts?.map(part => part.key) ?? [costKey('Product', item.productId)]))];
  if (!keys.length) return;
  const costs = await currentCosts(client, keys);
  for (const { item, parts } of lines) {
    if (parts) item.parts = applyCosts(parts, costs);
    else item.productCost = costs.get(costKey('Product', item.productId));
  }
}

export function loadFinancialReport(input: FinanceQuery | 'history', includeOrderDetails = false) {
  return transaction(async client => {
    const history = input === 'history';
    const query: FinanceQuery = history ? { mode: 'all', to: businessDay(), from: (await client.query<{ day: string }>(`SELECT LEAST(
      (SELECT (min(created_at) AT TIME ZONE 'Asia/Jakarta')::date FROM orders),
      (SELECT min(spent_on) FROM finance_expenses WHERE deleted_at IS NULL),
      (now() AT TIME ZONE 'Asia/Jakarta')::date)::text AS day`)).rows[0].day } : input;
    const args = [query.from, query.to, query.event ?? null];
    const event = ($column: string) => `($3::text IS NULL OR COALESCE(${$column}::text,'unassigned')=$3)`;
    const orderArgs = [...args, query.source ?? null];
    const source = '($4::text IS NULL OR o.source=$4)';
    const projection = usesOrderDate(query.mode);
    const date = projection ? 'o.created_at' : 'o.completed_at';
    const orderFilter = query.mode === 'awaiting-verification' ? "(o.status='AwaitingVerification' OR (o.payment='Unpaid' AND o.status IN ('Confirmed','Preparing','Ready')))"
      : query.mode === 'verified-awaiting-pickup' ? "o.payment='Paid' AND o.status IN ('Confirmed','Preparing','Ready')" : "o.status <> 'Cancelled'";
    const eligible = projection ? `${orderFilter} AND o.created_at >= $1::date::timestamp AT TIME ZONE 'Asia/Jakarta'` : `o.payment='Paid' AND o.status='Completed' AND (o.completed_at >= $1::date::timestamp AT TIME ZONE 'Asia/Jakarta' OR EXISTS (SELECT 1 FROM finance_adjustments a WHERE a.order_id=o.id AND a.posted_on BETWEEN $1::date AND $2::date))`;
    const details = includeOrderDetails ? `, o.queue_number AS "queueNumber", o.status, (o.created_at AT TIME ZONE 'Asia/Jakarta')::date::text AS "orderDay", regexp_replace(o.contact, ' · [^·]*$', '') AS "customerName"` : '';
    const { rows: sales } = await client.query<ReportSale & { queueNumber?: string }>(`SELECT o.id, (${date} AT TIME ZONE 'Asia/Jakarta')::date::text AS day, o.payment, o.status='AwaitingVerification' AS "awaitingVerification", o.subtotal AS gross, o.discount, o.packaging, o.tax, o.delivery${details},
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'productId',i.product_id,'quantity',i.quantity,'unitPrice',i.unit_price,'parts',CASE WHEN i.finance_components IS NULL THEN i.finance_costs END,'components',i.finance_components,'selection',i.selection${includeOrderDetails ? ",'summary',i.summary" : ''}) ORDER BY i.position) FROM order_items i WHERE i.order_id=o.id),'[]'::jsonb) AS items
      FROM orders o WHERE ${eligible} AND ${event('o.finance_event_id')} AND ${source} AND ${date} < ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Jakarta' ORDER BY ${date},o.id`, orderArgs);
    if (includeOrderDetails) for (const sale of sales) sale.orderNumber = `A${String(sale.queueNumber).padStart(3, '0')}`;
    await applyCurrentCosts(client, sales);
    const { rows: adjustments } = await client.query<Adjustment>(`SELECT order_id AS "orderId",posted_on::text AS day,kind,merchandise,packaging,tax,delivery FROM finance_adjustments WHERE order_id=ANY($1::text[]) AND posted_on <= $2::date ORDER BY posted_on,id`, [sales.map(x => x.id), query.to]);
    const { rows: expenses } = await client.query<Expense>(`SELECT id,event_id AS "eventId",spent_on::text AS day,category,description,amount,notes,revision FROM finance_expenses WHERE deleted_at IS NULL AND spent_on BETWEEN $1::date AND $2::date AND ${event('event_id')} ORDER BY spent_on DESC,id`, args);
    const { rows: [quality] } = await client.query<{ undated: number; paidCancellations: number; awaitingPickup: number }>(`SELECT
      (count(*) FILTER (WHERE status='Completed' AND completed_at IS NULL))::int AS undated,
      (count(*) FILTER (WHERE status='Cancelled' AND COALESCE((SELECT sum(merchandise::bigint+packaging+tax+delivery) FROM finance_adjustments WHERE order_id=o.id AND kind='Refund' AND posted_on <= $2::date),0)<o.total))::int AS "paidCancellations",
      (count(*) FILTER (WHERE status IN ('Confirmed','Preparing','Ready')))::int AS "awaitingPickup"
      FROM orders o WHERE payment='Paid' AND ${event('o.finance_event_id')} AND ${source} AND COALESCE(paid_at,created_at) < ($2::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta' AND $1::date <= $2::date`, orderArgs);
    const report = financialReport(query, sales, adjustments, expenses, quality, includeOrderDetails || history);
    const { rows: postedAdjustments } = await client.query(`SELECT a.id,a.order_id AS "orderId",a.posted_on::text AS day,a.kind,a.merchandise,a.packaging,a.tax,a.delivery,a.evidence,o.status
      FROM finance_adjustments a JOIN orders o ON o.id=a.order_id WHERE a.posted_on BETWEEN $1::date AND $2::date AND ${event('o.finance_event_id')} AND ${source} ORDER BY a.posted_on DESC,a.id`, orderArgs);
    const review = await client.query('SELECT 1 FROM finance_expense_reviews WHERE scope=$1', [reviewScope(query)]);
    report.quality.expensesConfirmed = !!review.rowCount;
    return { ...report, postedAdjustments, statement: history && !includeOrderDetails ? menuStatement(report.orderDetails!, report.summary.expenses) : undefined,
      orderDetails: includeOrderDetails ? report.orderDetails : undefined };
  });
}
