import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { allocate, applyCosts, businessDay, costKey, financialReport, priceParts, type Sale } from '../lib/finance';

async function main() {
  const target = process.env.TEST_DATABASE_URL;
  assert(target && /(?:^|[_-])test(?:$|[_-])/i.test(new URL(target).pathname.slice(1)));
  const dbUrl = new URL(target);
  assert(['127.0.0.1', 'localhost'].includes(dbUrl.hostname), 'Use a disposable local database.');
  if (process.env.DATABASE_URL) {
    const appDb = new URL(process.env.DATABASE_URL);
    const loopback = ['127.0.0.1', 'localhost'].includes(appDb.hostname);
    assert(!(loopback && (dbUrl.port || '5432') === (appDb.port || '5432') && dbUrl.pathname === appDb.pathname));
  }
  process.env.DATABASE_URL = target;
  process.env.CORS_ORIGINS = 'http://localhost:3002';
  const { pool } = await import('./pool');
  const { loadCatalog } = await import('./catalog');
  const { createOrder, advanceOrder } = await import('./orders');
  const { defaultSelection } = await import('../lib/customization');
  const { default: app } = await import('../app');
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const url = `http://127.0.0.1:${address.port}/api/admin/finance`;
  const today = businessDay();
  const tomorrow = businessDay(new Date(Date.now() + 86400000));
  const yesterday = businessDay(new Date(Date.now() - 86400000));
  const admin = randomUUID();
  const member = randomUUID();
  const customer = `finance-test:${admin}`;
  const ids: { event?: string; unassigned?: string } = {};
  const session = async (id: string, role: string) => {
    const token = randomBytes(32).toString('hex');
    await pool.query('INSERT INTO accounts(id,email,name,password_hash,role) VALUES($1,$2,$3,$4,$5)', [id, `${id}@example.test`, 'Test account', 'unused', role]);
    await pool.query("INSERT INTO sessions(token_hash,account_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [createHash('sha256').update(token).digest('hex'), id]);
    return `delisoy_session=${token}`;
  };
  const request = async (cookie: string, path: string, expected: number, method = 'GET', data?: unknown) => {
    const response = await fetch(url + path, { method, headers: { cookie, origin: 'http://localhost:3002', 'content-type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    const body = response.status === 204 ? {} : await response.json();
    assert.equal(response.status, expected, `${path}: ${JSON.stringify(body)}`);
    return body.data;
  };
  try {
    const [staff, user] = await Promise.all([session(admin, 'admin'), session(member, 'user')]);
    await request('', '/settings', 401);
    await request(user, '/hpp', 403, 'POST', {});
    await request(user, `/expenses/${randomUUID()}`, 403, 'DELETE', { revision: 1 });
    const settings = await request(staff, '/settings', 200);
    assert(settings.references.some((x: { name: string; key: string | null }) => x.name === 'Complete Dessert Bowl' && x.key === null));
    ids.event = (await request(staff, '/events', 201, 'POST', { name: 'Finance test bazaar', day: today })).id;
    await request(staff, '/active-event', 200, 'PUT', { id: ids.event });
    const eventQuery = `?from=${today}&to=${today}&event=${ids.event}`;
    const hpp = (key: string, effectiveOn: string, amount: number, included: string[] = []) => ({ key, effectiveOn, amount, included, evidence: 'Fixture supplier invoice' });
    const bowlId = 'tang-yuan-soy-bowl';
    const bowlKey = costKey('Product', bowlId);
    const soyKey = costKey('Product', 'classic-soy-milk');
    const peanut = costKey('Add-on', 'extra-peanut');
    const fill = costKey('Filling', 'black-sesame', bowlId);
    const broth = costKey('Broth', 'soy-milk', bowlId);
    for (const item of [hpp(bowlKey, yesterday, 15300, [fill, broth]), hpp(soyKey, yesterday, 9100), hpp(peanut, yesterday, 3000), hpp(costKey('Add-on', 'qq-ball'), yesterday, 1350)]) await request(staff, '/hpp', 201, 'POST', item);
    await request(staff, '/hpp', 409, 'POST', hpp(soyKey, yesterday, 1));
    await request(staff, '/hpp', 400, 'POST', hpp(soyKey, today, -1));
    const catalog = await loadCatalog();
    const bowl = catalog.products.find(x => x.id === bowlId)!;
    const soy = catalog.products.find(x => x.id === 'classic-soy-milk')!;
    const input = { requestKey: randomUUID(), voucher: false as const, note: '', contact: { name: 'Finance Fixture', phone: '081234567890', orderType: 'Pickup' as const, address: '' }, items: [
      { productId: bowlId, quantity: 2, selection: { ...defaultSelection(bowl), brothId: 'soy-milk', fillings: [{ id: 'black-sesame', quantity: 3 }], toppings: ['extra-peanut', 'qq-ball'] } },
      { productId: soy.id, quantity: 1, selection: defaultSelection(soy) },
    ] };
    const order = await createOrder(input, customer);
    assert.equal(order.total, 83000);
    assert(!('financeParts' in order.items[0]));
    const pending = await createOrder({ ...input, requestKey: randomUUID() }, customer);
    const cancelled = await createOrder({ ...input, requestKey: randomUUID() }, customer);
    await pool.query("UPDATE orders SET payment='Paid',paid_at=now() WHERE id=ANY($1::text[])", [[order.id, cancelled.id]]);
    await advanceOrder(cancelled.id, { status: 'Cancelled', cancellationReason: 'Fixture cancellation' });
    await advanceOrder(order.id, { status: 'Preparing' });
    await advanceOrder(order.id, { status: 'Ready' });
    // Simulate an older order with a combined price but no component-price snapshot.
    await pool.query('UPDATE order_items SET finance_components=NULL WHERE order_id=$1', [pending.id]);
    let report = await request(staff, eventQuery, 200);
    assert.equal(report.summary.gross, 0);
    assert.equal(report.summary.margin, null);
    assert.equal(report.quality.awaitingPickup, 1);
    assert.equal(report.quality.paidCancellations, 1);
    const projection = await request(staff, `${eventQuery}&mode=all`, 200);
    assert.deepEqual(projection.orders, { total: 2, paid: 1, pending: 1, paidRevenue: 83000, pendingRevenue: 83000 });
    assert.deepEqual([projection.summary.netRevenue, projection.summary.hpp, projection.summary.netProfit, projection.quality.estimatedLines, projection.quality.legacyLines], [166000, 96800, 69200, 4, 1]);
    assert.equal(projection.rows.find((r: { kind: string }) => r.kind === 'Unallocated').netRevenue, 68000);
    const awaitingQuery = `${eventQuery}&mode=awaiting-verification`;
    const verifiedQuery = `${eventQuery}&mode=verified-awaiting-pickup`;
    await pool.query("UPDATE orders SET status='AwaitingVerification' WHERE id=$1", [pending.id]);
    const awaiting = await request(staff, awaitingQuery, 200);
    const verified = await request(staff, verifiedQuery, 200);
    assert.deepEqual(awaiting.orders, { total: 1, paid: 0, pending: 1, paidRevenue: 0, pendingRevenue: 83000 });
    assert.deepEqual(verified.orders, { total: 1, paid: 1, pending: 0, paidRevenue: 83000, pendingRevenue: 0 });
    assert.equal(awaiting.summary.hpp, 48400);
    assert.equal(verified.summary.hpp, 48400);
    assert.equal(awaiting.summary.gross + verified.summary.gross, projection.summary.gross);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM order_items WHERE order_id=ANY($1::text[]) AND finance_costs IS NOT NULL', [[order.id, pending.id]])).rows[0].n, 0);
    await advanceOrder(order.id, { status: 'Completed' });
    report = await request(staff, eventQuery, 200);
    assert.equal((await request(staff, verifiedQuery, 200)).orders.total, 0);
    assert.equal((await request(staff, `${eventQuery}&mode=picked-up`, 200)).orders.total, 1);
    assert.deepEqual([report.summary.gross, report.summary.netRevenue, report.summary.hpp, report.summary.grossProfit], [83000, 83000, 48400, 34600]);
    assert.deepEqual([report.rows.find((r: { name: string }) => r.name === 'QQ Ball').units, report.summary.margin], [2, 41.69]);
    await request(staff, '/hpp', 201, 'POST', hpp(bowlKey, today, 99000, [fill, broth]));
    assert.equal((await request(staff, eventQuery, 200)).summary.hpp, 48400);
    const refund = { orderId: order.id, day: today, kind: 'Refund', merchandise: 5000, packaging: 0, tax: 0, delivery: 0, evidence: 'Fixture refund receipt' };
    await request(staff, '/adjustments', 201, 'POST', refund);
    await request(staff, '/adjustments', 409, 'POST', refund);
    await request(staff, '/adjustments', 409, 'POST', { ...refund, merchandise: 100000, evidence: 'Too much' });
    await request(staff, '/adjustments', 201, 'POST', { ...refund, orderId: cancelled.id, merchandise: 83000 });
    const expense = { day: today, eventId: ids.event, category: 'Booth rental', description: 'Fixture booth', amount: 20000, notes: '' };
    const record = await request(staff, '/expenses', 201, 'POST', expense);
    await request(staff, `/expenses/${record.id}`, 200, 'PUT', { ...expense, amount: 40000, revision: 1 });
    await request(staff, `/expenses/${record.id}`, 409, 'DELETE', { revision: 1 });
    report = await request(staff, eventQuery, 200);
    assert.deepEqual([report.summary.netRevenue, report.summary.netProfit, report.summary.margin, report.quality.paidCancellations, report.postedAdjustments.length], [78000, -10400, -13.33, 0, 2]);
    assert.equal(report.rows.reduce((sum: number, r: { netRevenue: number }) => sum + r.netRevenue, 0), 78000);
    const adjustedProjection = await request(staff, `${eventQuery}&mode=all`, 200);
    assert.deepEqual(adjustedProjection.orders, { total: 2, paid: 1, pending: 1, paidRevenue: 78000, pendingRevenue: 83000 });
    const awaitingWithExpenses = await request(staff, awaitingQuery, 200);
    assert.deepEqual([awaitingWithExpenses.summary.netRevenue, awaitingWithExpenses.summary.hpp, awaitingWithExpenses.summary.expenses, awaitingWithExpenses.summary.netProfit], [83000, 215800, 40000, -172800]);
    assert.equal((await request(staff, `?from=${tomorrow}&to=${tomorrow}&event=${ids.event}&mode=awaiting-verification`, 200)).orders.total, 0);
    await pool.query("UPDATE orders SET status='Confirmed',payment='Paid',paid_at=now() WHERE id=$1", [pending.id]);
    assert.equal((await request(staff, awaitingQuery, 200)).orders.total, 0);
    for (const status of ['Confirmed', 'Preparing', 'Ready']) {
      if (status !== 'Confirmed') await advanceOrder(pending.id, { action: 'advance' });
      assert.equal((await request(staff, verifiedQuery, 200)).orders.total, 1);
    }
    await request(staff, `${eventQuery}&mode=invalid`, 400);
    await request(staff, `/expenses/${record.id}`, 204, 'DELETE', { revision: 2 });
    assert.equal((await request(staff, eventQuery, 200)).summary.expenses, 0);
    assert.equal((await request(staff, `?from=${tomorrow}&to=${tomorrow}&event=${ids.event}`, 200)).summary.gross, 0);
    assert.equal((await request(staff, `?from=${today}&to=${today}&event=unassigned`, 200)).summary.gross, 0);
    assert.equal((await pool.query('SELECT completed_at FROM orders WHERE id=$1', [pending.id])).rows[0].completed_at, null);

    assert.deepEqual(allocate(7, [60, 30, 10]), [4, 2, 1]);
    const parts = priceParts({ id: 'bowl', name: 'Custom bowl', price: 800 }, [{ id: 'jelly', name: 'Jelly', price: 200 }], [{ kind: 'Base', id: 'b1', name: 'Base', units: 1 }]);
    const versions = new Map([[parts[0].key, { version: 'recipe', amount: 0, included: [parts[1].key] }], [parts[2].key, { version: 'base', amount: 400, included: [] }]]);
    const sale: Sale = { id: 'past', day: yesterday, gross: 2000, discount: 200, packaging: 100, delivery: 0, tax: 190, items: [{ id: 'line', name: 'Bowl', productId: 'bowl', quantity: 2, unitPrice: 1000, parts: applyCosts(parts, versions) }] };
    const quality = { undated: 0, awaitingPickup: 0, paidCancellations: 0 };
    const fixture = financialReport({ from: yesterday, to: today }, [sale], [{ day: today, orderId: sale.id, merchandise: 900, packaging: 50, delivery: 0, tax: 50 }], [], quality);
    assert.deepEqual([fixture.summary.gross, fixture.summary.netRevenue, fixture.summary.hpp, fixture.summary.grossProfit, fixture.summary.tax, fixture.summary.packaging], [2000, 900, 800, 100, 140, 50]);
    assert.equal(fixture.rows.find(r => r.kind === 'Add-on')?.hpp, 0);
    assert.equal(financialReport({ from: today, to: today }, [sale], [{ day: today, orderId: sale.id, merchandise: 900, packaging: 0, delivery: 0, tax: 0 }], [], quality).summary.netRevenue, -900);
    sale.items[0].parts = null;
    assert.equal(financialReport({ from: yesterday, to: today }, [sale], [], [], quality).summary.netProfit, null);
    console.log('Finance passed: admin authorization, immutable pickup costs, multi-item sales, bundle costs, discounts, refunds, cancellation, filters, expense CRUD and negative profit.');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
