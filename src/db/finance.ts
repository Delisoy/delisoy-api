import type { PoolClient } from 'pg';
import { transaction } from './pool';
import { applyCosts, businessDay, financialReport, legacyParts, usesOrderDate, type Adjustment, type Cost, type Expense, type FinanceQuery, type Part, type Sale } from '../lib/finance';

export async function activeFinanceEvent(client: PoolClient): Promise<string | null> {
  const { rows } = await client.query('SELECT id FROM finance_events WHERE active');
  return rows[0]?.id ?? null;
}

export async function snapshotOrderCosts(client: PoolClient, id: string, day: string) {
  const { rows: lines } = await client.query<{ id: string; finance_components: Part[] }>('SELECT id, finance_components FROM order_items WHERE order_id=$1 AND finance_components IS NOT NULL AND finance_costs IS NULL', [id]);
  if (!lines.length) return;
  const keys = [...new Set(lines.flatMap(line => line.finance_components.map(part => part.key)))];
  const { rows } = await client.query<Cost & { key: string }>(`SELECT DISTINCT ON (cost_key) cost_key AS key, id AS version, amount, included FROM finance_hpp WHERE cost_key=ANY($1::text[]) AND effective_on <= $2::date ORDER BY cost_key, effective_on DESC`, [keys, day]);
  const versions = new Map(rows.map(({ key, ...cost }) => [key, cost]));
  await client.query('UPDATE order_items i SET finance_costs=v.costs FROM jsonb_to_recordset($1::jsonb) AS v(id uuid, costs jsonb) WHERE i.id=v.id AND i.finance_costs IS NULL', [JSON.stringify(lines.map(line => ({ id: line.id, costs: applyCosts(line.finance_components, versions) })))]);
}

export const reviewScope = ({ from, to, event }: FinanceQuery) => JSON.stringify([from, to, event ?? null]);

type ReportSale = Omit<Sale, 'items'> & { items: (Sale['items'][number] & { components: Part[] | null; selection: unknown })[] };

async function estimateOpenCosts(client: PoolClient, sales: ReportSale[]) {
  const pending = sales.flatMap(sale => sale.items.filter(item => !item.parts).map(item => ({ item, day: sale.day!, parts: item.components ?? legacyParts(item, item.selection) })));
  const keys = [...new Set(pending.flatMap(({ parts }) => parts?.map(part => part.key) ?? []))];
  if (!keys.length) return 0;
  const { rows } = await client.query<Cost & { key: string; day: string }>(`SELECT cost_key AS key, id AS version, effective_on::text AS day, amount, included FROM finance_hpp WHERE cost_key=ANY($1::text[]) AND effective_on <= $2::date ORDER BY effective_on DESC`, [keys, businessDay()]);
  const options = new Map<string, typeof rows>();
  for (const version of rows) {
    const versions = options.get(version.key) ?? [];
    versions.push(version);
    options.set(version.key, versions);
  }
  let estimated = 0;
  for (const { item, day, parts } of pending) {
    if (!parts) continue;
    const costs = new Map<string, Cost>();
    for (const part of parts) {
      const versions = options.get(part.key);
      const version = versions?.find(version => version.day <= day) ?? versions?.[0];
      if (version) costs.set(part.key, version);
    }
    item.parts = applyCosts(parts, costs);
    estimated++;
  }
  return estimated;
}

export function loadFinancialReport(query: FinanceQuery) {
  return transaction(async client => {
    const args = [query.from, query.to, query.event ?? null];
    const event = ($column: string) => `($3::text IS NULL OR COALESCE(${$column}::text,'unassigned')=$3)`;
    const projection = usesOrderDate(query.mode);
    const date = projection ? 'o.created_at' : 'o.completed_at';
    const orderFilter = query.mode === 'awaiting-verification' ? "o.payment='Unpaid' AND o.status IN ('AwaitingVerification','Confirmed','Preparing','Ready')"
      : query.mode === 'verified-awaiting-pickup' ? "o.payment='Paid' AND o.status IN ('Confirmed','Preparing','Ready')" : "o.status <> 'Cancelled'";
    const eligible = projection ? `${orderFilter} AND o.created_at >= $1::date::timestamp AT TIME ZONE 'Asia/Jakarta'` : `o.payment='Paid' AND o.status='Completed' AND (o.completed_at >= $1::date::timestamp AT TIME ZONE 'Asia/Jakarta' OR EXISTS (SELECT 1 FROM finance_adjustments a WHERE a.order_id=o.id AND a.posted_on BETWEEN $1::date AND $2::date))`;
    const { rows: sales } = await client.query<ReportSale>(`SELECT o.id, (${date} AT TIME ZONE 'Asia/Jakarta')::date::text AS day, o.payment, o.subtotal AS gross, o.discount, o.packaging, o.tax, o.delivery,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'productId',i.product_id,'quantity',i.quantity,'unitPrice',i.unit_price,'parts',i.finance_costs${projection ? ",'components',i.finance_components,'selection',i.selection" : ''}) ORDER BY i.position) FROM order_items i WHERE i.order_id=o.id),'[]'::jsonb) AS items
      FROM orders o WHERE ${eligible} AND ${event('o.finance_event_id')} AND ${date} < ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Jakarta' ORDER BY ${date},o.id`, args);
    const estimatedLines = projection ? await estimateOpenCosts(client, sales) : 0;
    const { rows: adjustments } = await client.query<Adjustment>(`SELECT order_id AS "orderId",posted_on::text AS day,merchandise,packaging,tax,delivery FROM finance_adjustments WHERE order_id=ANY($1::text[]) AND posted_on <= $2::date ORDER BY posted_on,id`, [sales.map(x => x.id), query.to]);
    const { rows: expenses } = await client.query<Expense>(`SELECT id,event_id AS "eventId",spent_on::text AS day,category,description,amount,notes,revision FROM finance_expenses WHERE deleted_at IS NULL AND spent_on BETWEEN $1::date AND $2::date AND ${event('event_id')} ORDER BY spent_on DESC,id`, args);
    const { rows: [quality] } = await client.query<{ undated: number; paidCancellations: number; awaitingPickup: number }>(`SELECT
      (count(*) FILTER (WHERE status='Completed' AND completed_at IS NULL))::int AS undated,
      (count(*) FILTER (WHERE status='Cancelled' AND COALESCE((SELECT sum(merchandise::bigint+packaging+tax+delivery) FROM finance_adjustments WHERE order_id=o.id AND kind='Refund' AND posted_on <= $2::date),0)<o.total))::int AS "paidCancellations",
      (count(*) FILTER (WHERE status IN ('Confirmed','Preparing','Ready')))::int AS "awaitingPickup"
      FROM orders o WHERE payment='Paid' AND ${event('o.finance_event_id')} AND COALESCE(paid_at,created_at) < ($2::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta' AND $1::date <= $2::date`, args);
    const report = financialReport(query, sales, adjustments, expenses, { ...quality, estimatedLines });
    const { rows: postedAdjustments } = await client.query(`SELECT a.id,a.order_id AS "orderId",a.posted_on::text AS day,a.kind,a.merchandise,a.packaging,a.tax,a.delivery,a.evidence,o.status
      FROM finance_adjustments a JOIN orders o ON o.id=a.order_id WHERE a.posted_on BETWEEN $1::date AND $2::date AND ${event('o.finance_event_id')} ORDER BY a.posted_on DESC,a.id`, args);
    const review = await client.query('SELECT 1 FROM finance_expense_reviews WHERE scope=$1', [reviewScope(query)]);
    report.quality.expensesConfirmed = !!review.rowCount;
    return { ...report, postedAdjustments };
  });
}
