import { z } from 'zod';
import { selectionSchema } from '../schemas/selection';

export const businessDay = (value: string | Date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
export const categories = ['Booth rental', 'Transportation', 'Equipment and supplies', 'Payment processing fees', 'Marketing', 'Utilities', 'Packaging', 'Other operational expenses'] as const;
export const financeScope = z.strictObject({ from: z.iso.date(), to: z.iso.date(), event: z.union([z.uuid(), z.literal('unassigned')]).optional() });
const validRange = ({ from, to }: z.infer<typeof financeScope>) => from <= to && Date.parse(to) - Date.parse(from) <= 366 * 86400000;
const rangeError = 'Choose a range of at most 367 days.';
export const expenseReviewQuery = financeScope.refine(validRange, rangeError);
export const financeQuery = financeScope.extend({ mode: z.enum(['all', 'awaiting-verification', 'verified-awaiting-pickup', 'picked-up']).optional(), source: z.enum(['Preorder', 'App_Onsite', 'Cashier']).optional() }).refine(validRange, rangeError);
export type FinanceQuery = z.infer<typeof financeQuery>;
export const usesOrderDate = (mode: FinanceQuery['mode']) => mode !== undefined && mode !== 'picked-up';
export const costKey = (kind: string, id: string, product?: string) => JSON.stringify(product ? [kind, product, id] : [kind, id]);
export type Part = { key: string; id: string; name: string; kind: 'Product' | 'Add-on' | 'Base' | 'Broth' | 'Filling' | 'Unallocated'; unitPrice: number; units: number };
export type Cost = { version: string; amount: number; included: string[] };
type Costed = Part & { cost: Cost | null; bundled?: boolean };
export function priceParts(product: { id: string; name: string; price: number }, addons: { id: string; name: string; price: number }[], choices: { kind: 'Base' | 'Broth' | 'Filling'; id: string; name: string; units: number }[]): Part[] {
  return [
    { key: costKey('Product', product.id), id: product.id, name: product.name, kind: 'Product', units: 1, unitPrice: product.price },
    ...addons.map(({ id, name, price }) => ({ key: costKey('Add-on', id), id, name, kind: 'Add-on' as const, units: 1, unitPrice: price })),
    ...choices.map(({ kind, id, name, units }) => ({ key: costKey(kind, id, product.id), id, kind, name, units, unitPrice: 0 })),
  ];
}

export function applyCosts(parts: Part[], versions: Map<string, Cost>): Costed[] {
  const bundle = parts.find(p => p.kind === 'Product');
  const included = bundle ? versions.get(bundle.key)?.included ?? [] : [];
  return parts.map(part => ({ ...part, cost: versions.get(part.key) ?? null, bundled: part.kind !== 'Product' && included.includes(part.key) }));
}

type SaleItem = { id: string; name: string; productId: string; summary?: string; quantity: number; unitPrice: number; parts: Costed[] | null; productCost?: Cost };
export type Sale = { id: string; day: string | null; orderNumber?: string; orderDay?: string; customerName?: string; status?: string; payment?: 'Paid' | 'Unpaid'; awaitingVerification?: boolean; gross: number; discount: number; packaging: number; tax: number; delivery: number; items: SaleItem[] };

export function legacyParts(item: SaleItem, rawSelection: unknown): Part[] | null {
  const parsed = selectionSchema.safeParse(rawSelection);
  if (!parsed.success) return null;
  const { toppings, fillings = [], brothId, baseId } = parsed.data;
  if (new Set(toppings).size !== toppings.length || new Set(fillings.map(x => x.id)).size !== fillings.length) return null;
  const { productId, name, unitPrice } = item;
  const parts = priceParts({ id: productId, name, price: unitPrice }, [], [
    ...(baseId ? [{ kind: 'Base' as const, id: baseId, name: baseId, units: 1 }] : []),
    ...(brothId ? [{ kind: 'Broth' as const, id: brothId, name: brothId, units: 1 }] : []),
    ...fillings.map(({ id, quantity }) => ({ kind: 'Filling' as const, id, name: id, units: quantity })),
  ]);
  if (!toppings.length) return parts;
  // The line total is exact; historical selling prices per add-on are not stored.
  return [
    { ...parts[0], unitPrice: 0 }, ...parts.slice(1),
    ...toppings.map(id => ({ key: costKey('Add-on', id), id, name: id, kind: 'Add-on' as const, units: 1, unitPrice: 0 })),
    { key: costKey('Unallocated', productId), id: productId, name, kind: 'Unallocated', units: 1, unitPrice },
  ];
}
export type Adjustment = { orderId: string; day: string; kind?: 'Refund' | 'Sales adjustment'; merchandise: number; packaging: number; tax: number; delivery: number };
export type Expense = { id: string; day: string; eventId: string | null; category: string; description: string; amount: number; notes: string; revision: number };
type Total = { gross: number; discounts: number; adjustments: number; packaging: number; tax: number; delivery: number; netRevenue: number; knownHpp: number; missingCosts: number; expenses: number };
const totals = (): Total => ({ gross: 0, discounts: 0, adjustments: 0, packaging: 0, tax: 0, delivery: 0, netRevenue: 0, knownHpp: 0, missingCosts: 0, expenses: 0 });
const margin = (profit: number | null, revenue: number) => profit === null || revenue <= 0 ? null : Math.round(profit / revenue * 10000) / 100;
const results = (total: Total) => {
  const grossProfit = total.missingCosts ? null : total.netRevenue - total.knownHpp;
  const netProfit = grossProfit === null ? null : grossProfit - total.expenses;
  return { ...total, hpp: total.missingCosts ? null : total.knownHpp, grossProfit, netProfit, margin: margin(netProfit, total.netRevenue) };
};

// Largest remainders keep integer rupiah allocations equal to the source discount or adjustment.
export function allocate(amount: number, weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0);
  if (!total) return weights.map(() => 0);
  const shares = weights.map((weight, i) => ({ i, share: Number(BigInt(amount) * BigInt(weight) / BigInt(total)), remainder: BigInt(amount) * BigInt(weight) % BigInt(total) }));
  const remaining = amount - shares.reduce((sum, p) => sum + p.share, 0);
  shares.slice().sort((a, b) => a.remainder === b.remainder ? a.i - b.i : a.remainder > b.remainder ? -1 : 1).slice(0, remaining).forEach(row => row.share++);
  return shares.map(row => row.share);
}

function detailLine(item: SaleItem, recognized: boolean) {
  const addons = item.parts?.filter(part => part.kind === 'Add-on');
  const menu = item.parts?.find(part => part.kind === 'Product');
  const priceSplit = !!menu && !item.parts?.some(part => part.kind === 'Unallocated');
  return {
    productId: item.productId, menu: item.name, variant: item.summary ?? '', quantity: recognized ? item.quantity : 0,
    addons: addons?.map(part => ({ name: part.name, unitsPerMenu: part.units, unitPrice: priceSplit ? part.unitPrice : null })) ?? null,
    menuUnitPrice: priceSplit ? menu.unitPrice : null, menuSales: priceSplit ? 0 : null, addonSales: priceSplit ? 0 : null,
    gross: 0, discount: 0, refund: 0, salesReduction: 0, knownHpp: 0, missingHpp: false,
  };
}

type OrderDetail = Omit<ReturnType<typeof detailLine>, 'knownHpp' | 'missingHpp'> & {
  orderId: string; orderNumber: string; orderDay: string; saleDay: string; customerName: string; payment: string; verified: boolean; status: string;
  activity: 'Sale' | 'Adjustment only'; netRevenue: number; hpp: number | null; grossProfit: number | null;
};

export function financialReport(query: FinanceQuery, sales: Sale[], adjustments: Adjustment[], expenses: Expense[], unresolved: { undated: number; paidCancellations: number; awaitingPickup: number }, includeOrderDetails = false) {
  const projection = usesOrderDate(query.mode);
  const total = totals();
  const trend = new Map<string, Total>();
  const profit = new Map<string, { key: string; name: string; kind: string; units: number; netRevenue: number; knownHpp: number; missingCosts: number; revenueIncomplete: boolean }>();
  const unresolvedComponents = new Map<string, string>();
  const inRange = (day: string) => day >= query.from && day <= query.to;
  const onDay = (day: string, fn: (v: Total) => void) => { const current = trend.get(day) ?? totals(); fn(current); fn(total); trend.set(day, current); };
  const orderDetails: OrderDetail[] | undefined = includeOrderDetails ? [] : undefined;
  const byOrder = new Map<string, Adjustment[]>();
  for (const adjustment of adjustments) {
    const entries = byOrder.get(adjustment.orderId) ?? [];
    entries.push(adjustment); byOrder.set(adjustment.orderId, entries);
  }
  let legacyLines = 0;
  const orders = { total: 0, paid: 0, pending: 0, paidRevenue: 0, pendingRevenue: 0 };
  for (const sale of sales) {
    if (!sale.day) continue;
    const recognized = inRange(sale.day);
    const pendingPayment = sale.payment === 'Unpaid' || sale.awaitingVerification;
    const items: SaleItem[] = sale.items.length ? sale.items : [{ id: sale.id, name: 'Missing order lines', productId: 'missing-lines', quantity: 0, unitPrice: sale.gross, parts: null }];
    const grouped = orderDetails && new Map<string, ReturnType<typeof detailLine>>();
    const detail = grouped && items.map(item => {
      const line = detailLine(item, recognized);
      const key = item.parts ? JSON.stringify([item.productId, item.name, item.summary, item.unitPrice, item.parts.map(p => [p.key, p.name, p.units, p.unitPrice]).sort()]) : item.id;
      const existing = grouped.get(key);
      if (!existing) { grouped.set(key, line); return line; }
      existing.quantity += line.quantity;
      return existing;
    });
    const parts = items.flatMap((item, itemIndex) => {
      // ponytail: without readable selections, report the known product cost and leave total HPP incomplete until the selections are verified.
      const snapshot: Costed[] = item.parts ?? [
        ...(sale.items.length ? [{ key: costKey('Product', item.productId), id: item.productId, name: item.name, kind: 'Product' as const, unitPrice: 0, units: 1, cost: item.productCost ?? null }] : []),
        { key: costKey('Unallocated', item.productId), id: item.productId, name: item.name, kind: 'Unallocated', unitPrice: item.unitPrice, units: 1, cost: null },
      ];
      const product = snapshot.find(p => p.kind === 'Product');
      const combined = snapshot.some(p => p.kind === 'Unallocated');
      if (recognized && combined) legacyLines++;
      return snapshot.filter(p => p.kind === 'Product' || p.kind === 'Add-on' || p.kind === 'Unallocated').map(p => {
        const related = p === product ? [p, ...snapshot.filter(p => ['Base', 'Broth', 'Filling'].includes(p.kind) && !p.bundled)] : p.bundled || p.kind === 'Unallocated' ? [] : [p];
        const missing = related.filter(p => p.cost === null);
        if (recognized) for (const part of missing) unresolvedComponents.set(part.key, part.name);
        return {
          ...p, itemIndex, units: p.kind === 'Product' ? item.quantity : p.kind === 'Add-on' ? p.units * item.quantity : 0,
          gross: p.unitPrice * p.units * (sale.items.length ? item.quantity : 1),
          hpp: related.reduce((acc, part) => acc + (part.cost?.amount ?? 0) * part.units * item.quantity, 0),
          missing: missing.length > 0 || (p.kind === 'Unallocated' && !item.parts),
          revenueIncomplete: combined && p.kind !== 'Unallocated',
        };
      });
    });
    const discounts = allocate(sale.discount, parts.map(p => p.gross));
    const balances = parts.map((part, i) => part.gross - discounts[i]);
    const rowFor = (part: typeof parts[number]) => {
      const row = profit.get(part.key) ?? { key: part.key, name: part.name, kind: part.kind, units: 0, netRevenue: 0, knownHpp: 0, missingCosts: 0, revenueIncomplete: false };
      profit.set(part.key, row);
      return row;
    };
    if (recognized) {
      orders.total++;
      if (pendingPayment) { orders.pending++; orders.pendingRevenue += sale.gross - sale.discount; }
      else { orders.paid++; orders.paidRevenue += sale.gross - sale.discount; }
      onDay(sale.day, t => { t.gross += sale.gross; t.discounts += sale.discount; t.netRevenue += sale.gross - sale.discount; t.packaging += sale.packaging; t.tax += sale.tax; t.delivery += sale.delivery; });
      for (const [i, part] of parts.entries()) {
        const row = rowFor(part);
        row.netRevenue += balances[i]; row.units += part.units; row.knownHpp += part.hpp;
        row.revenueIncomplete ||= part.revenueIncomplete;
        if (part.missing) row.missingCosts++;
        onDay(sale.day, t => { t.knownHpp += part.hpp; if (part.missing) t.missingCosts++; });
        const line = detail?.[part.itemIndex];
        if (line) {
          line.gross += part.gross;
          line.discount += discounts[i];
          line.knownHpp += part.hpp;
          line.missingHpp ||= part.missing;
          if (part.kind === 'Product' && line.menuSales !== null) line.menuSales += part.gross;
          if (part.kind === 'Add-on' && line.addonSales !== null) line.addonSales += part.gross;
        }
      }
    }
    for (const adjustment of byOrder.get(sale.id) ?? []) {
      const day = projection ? sale.day : adjustment.day > sale.day ? adjustment.day : sale.day;
      const reductions = allocate(adjustment.merchandise, balances);
      balances.forEach((_, i) => { balances[i] -= reductions[i]; });
      if (!inRange(day)) continue;
      if (pendingPayment) orders.pendingRevenue -= adjustment.merchandise;
      else orders.paidRevenue -= adjustment.merchandise;
      onDay(day, t => { t.adjustments += adjustment.merchandise; t.netRevenue -= adjustment.merchandise; t.packaging -= adjustment.packaging; t.tax -= adjustment.tax; t.delivery -= adjustment.delivery; });
      parts.forEach((part, i) => {
        if (!reductions[i]) return;
        rowFor(part).netRevenue -= reductions[i];
        const line = detail?.[part.itemIndex];
        if (line) line[adjustment.kind === 'Refund' ? 'refund' : 'salesReduction'] += reductions[i];
      });
    }
    if (orderDetails && grouped) for (const { knownHpp, missingHpp, ...line } of grouped.values()) {
      if (!recognized && !line.refund && !line.salesReduction) continue;
      const netRevenue = line.gross - line.discount - line.refund - line.salesReduction;
      const hpp = missingHpp ? null : knownHpp;
      orderDetails.push({ ...line, orderId: sale.id, orderNumber: sale.orderNumber ?? sale.id, orderDay: sale.orderDay ?? sale.day, saleDay: sale.day, customerName: sale.customerName ?? '', payment: sale.payment ?? '', verified: !pendingPayment, status: sale.status ?? '', activity: recognized ? 'Sale' : 'Adjustment only', netRevenue, hpp, grossProfit: hpp === null ? null : netRevenue - hpp });
    }
  }
  const byCategory = new Map<string, number>();
  for (const expense of expenses) { onDay(expense.day, t => { t.expenses += expense.amount; }); byCategory.set(expense.category, (byCategory.get(expense.category) ?? 0) + expense.amount); }
  const blocked = !projection && unresolved.undated > 0;
  const headline = results(total);
  return {
    query, orders, summary: blocked ? { ...headline, grossProfit: null, netProfit: null, margin: null, hpp: null } : headline,
    rows: [...profit.values()].map(row => {
      const hpp = row.missingCosts ? null : row.knownHpp;
      const grossProfit = hpp === null || row.revenueIncomplete || row.kind === 'Unallocated' ? null : row.netRevenue - hpp;
      return { ...row, hpp, grossProfit, margin: margin(grossProfit, row.netRevenue) };
    }),
    trend: [...trend].sort(([a], [b]) => a.localeCompare(b)).map(([day, value]) => ({ day, ...results(value) })),
    expenseBreakdown: [...byCategory].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name)),
    expenses, orderDetails, quality: { ...unresolved, legacyLines, unresolvedComponents: [...unresolvedComponents].map(([key, name]) => ({ key, name })), expensesConfirmed: false },
  };
}

export function menuStatement(lines: OrderDetail[], expenses: number) {
  type Menu = { id: string; name: string; ordered: number; paid: number; revenue: number; hpp: number | null; pendingRevenue: number };
  const menus = new Map<string, Menu>();
  let netRevenue = 0, discounts = 0, refunds = 0, reductions = 0;
  for (const line of lines) {
    const row = menus.get(line.productId) ?? { id: line.productId, name: line.menu, ordered: 0, paid: 0, revenue: 0, hpp: 0, pendingRevenue: 0 };
    menus.set(row.id, row);
    row.ordered += line.quantity;
    if (!line.verified) { row.pendingRevenue += line.netRevenue; continue; }
    row.paid += line.quantity;
    row.revenue += line.netRevenue;
    row.hpp = row.hpp === null || line.hpp === null ? null : row.hpp + line.hpp;
    netRevenue += line.netRevenue;
    discounts += line.discount; refunds += line.refund; reductions += line.salesReduction;
  }
  const rows = [...menus.values()].map(row => ({ ...row, grossProfit: row.hpp === null ? null : row.revenue - row.hpp }));
  const hpp = rows.some(row => row.hpp === null) ? null : rows.reduce((sum, row) => sum + (row.hpp ?? 0), 0);
  const grossProfit = hpp === null ? null : netRevenue - hpp;
  return { rows, netRevenue, discounts, refunds, reductions, hpp, grossProfit, expenses, netProfit: grossProfit === null ? null : grossProfit - expenses };
}
