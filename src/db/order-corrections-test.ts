import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { applyCosts, priceParts, businessDay, costKey } from '../lib/finance';

async function main() {
  const target = new URL(process.env.TEST_DATABASE_URL ?? '');
  assert(['127.0.0.1', 'localhost'].includes(target.hostname) && /(?:^|[_-])test(?:$|[_-])/i.test(target.pathname.slice(1)), 'Use a disposable local test database.');
  if (process.env.DATABASE_URL) {
    const appDb = new URL(process.env.DATABASE_URL);
    assert(!(appDb.pathname === target.pathname && (appDb.port || '5432') === (target.port || '5432')), 'Do not run this against the application database.');
  }
  process.env.DATABASE_URL = target.href;
  process.env.CORS_ORIGINS = 'http://localhost:3002';
  const { pool } = await import('./pool');
  const { default: app } = await import('../app');
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}/api/admin`;
  const ids: string[] = [];
  const accounts: string[] = [];
  const event = randomUUID();
  const guestOwner = randomUUID();
  const session = async (role: string) => {
    const token = randomBytes(32).toString('hex');
    const id = randomUUID();
    await pool.query('INSERT INTO accounts(id,email,name,password_hash,role) VALUES($1,$2,$3,$4,$5)', [id, `${id}@example.test`, `Test ${role}`, 'unused', role]);
    accounts.push(id);
    await pool.query("INSERT INTO sessions(token_hash,account_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [createHash('sha256').update(token).digest('hex'), id]);
    return `delisoy_session=${token}`;
  };
  async function request(cookie: string, path: string, expected: number, method = 'GET', data?: unknown) {
    const response = await fetch(`${base}${path}`, {
      method, headers: { cookie, origin: 'http://localhost:3002', 'content-type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data),
    });
    const body = await response.json();
    assert.equal(response.status, expected, `${path}: ${JSON.stringify(body)}`);
    return body.data;
  }
  const productId = 'tang-yuan-soy-bowl';
  const addons = [{ id: 'extra-peanut', name: 'Tangyuan Peanut', price: 5000 }, { id: 'extra-red-bean', name: 'Tangyuan Red Bean', price: 5000 }];
  async function fixture(state: { status?: string; paid?: boolean; proof?: boolean; legacy?: boolean; tax?: number; scope?: boolean } = {}) {
    const id = `DL-TEST-${randomUUID()}`, itemId = randomUUID();
    await pool.query(`INSERT INTO orders(id,customer_id,type,contact,subtotal,discount,packaging,tax,delivery,total,reward_beans,status,payment,paid_at,paid_by,proof_file,proof_uploaded_at,finance_event_id)
      VALUES($1,$2,'Pickup','Fixture',35000,0,0,$3,0,35000+$3,11,$4,$5,CASE WHEN $6 THEN '2026-11-22T07:00:00Z'::timestamptz END,
      CASE WHEN $6 THEN 'original staff' END,CASE WHEN $7 THEN 'example-proof.jpg' END,CASE WHEN $7 THEN now() END,$8)`,
    [id, guestOwner, state.tax ?? 0, state.status ?? 'AwaitingVerification', state.paid ? 'Paid' : 'Unpaid', !!state.paid, state.proof ?? true, state.scope ? event : null]);
    ids.push(id);
    await pool.query(`INSERT INTO order_items(id,order_id,position,product_id,name,summary,unit_price,quantity,selection,finance_components)
      VALUES($1,$2,0,$3,'Tangyuan Bowl (3 pcs)','Warm · Included: 3 pieces · Add-ons: Tangyuan Peanut (1 pc), Tangyuan Red Bean (1 pc) · No spoon',35000,1,$4,$5)`,
    [itemId, id, productId, JSON.stringify({ kind: 'product', temperature: 'Warm', unassignedFillings: 3, toppings: addons.map(a => a.id), note: 'No spoon' }),
      state.legacy ? null : JSON.stringify(priceParts({ id: productId, name: 'Tangyuan Bowl (3 pcs)', price: 25000 }, addons, []))]);
    return { id, itemId, url: `/orders/${id}/correction` };
  }
  try {
    const [staff, secondStaff, user] = await Promise.all([session('admin'), session('admin'), session('user')]);
    await pool.query('INSERT INTO customers(id) VALUES($1)', [guestOwner]);
    const day = businessDay();
    await pool.query('INSERT INTO finance_events(id,name,event_date) VALUES($1,$2,$3)', [event, 'Order correction fixture', day]);
    const order = await fixture({ scope: true });
    const unrelated = await fixture();
    const original = await request(staff, `/orders/${order.id}`, 200);
    const details = await request(staff, order.url, 200);
    assert.equal(details.lines[0].includedCount, 3);
    const payload = { revision: details.revision, itemId: order.itemId, addonIds: addons.map(a => a.id), reason: 'Customer did not order the add-ons.', qrisReceived: 25000 };
    await request('', order.url, 401);
    await request(user, order.url, 403, 'PATCH', payload);
    await request(staff, order.url, 400, 'PATCH', { ...payload, qrisReceived: 35000 });
    await request(staff, order.url, 400, 'PATCH', { ...payload, itemId: unrelated.itemId });
    await request(staff, order.url, 400, 'PATCH', { ...payload, addonIds: ['peanut'] });
    const fixed = await request(staff, order.url, 200, 'PATCH', payload);
    assert.deepEqual([fixed.id, fixed.queue, fixed.items[0].id, fixed.total, fixed.status, fixed.payment, fixed.rewardBeans], [order.id, original.queue, order.itemId, 25000, 'Confirmed', 'Paid', 8]);
    assert.deepEqual(fixed.paymentProof, original.paymentProof);
    assert.deepEqual(fixed.items[0].selection.toppings, []);
    assert.equal(fixed.items[0].selection.unassignedFillings, 3);
    assert.equal(fixed.items[0].summary, 'Warm · Included: 3 pieces · No spoon');
    await request(staff, order.url, 200, 'PATCH', payload);
    await request(secondStaff, order.url, 409, 'PATCH', payload);
    const edited = await request(staff, order.url, 200);
    assert.equal(edited.history.length, 1);
    assert.deepEqual([edited.history[0].actor, edited.history[0].originalTotal, edited.history[0].correctedTotal, edited.history[0].qrisReceived], ['Test admin', 35000, 25000, 25000]);
    const report = await request(staff, `/finance?from=${day}&to=${day}&event=${event}&mode=all`, 200);
    assert.deepEqual([report.summary.netRevenue, report.summary.adjustments, report.orders.paidRevenue], [25000, 0, 25000]);
    assert.equal(report.rows.some((row: { kind: string }) => row.kind === 'Add-on'), false);
    assert.equal((await request(staff, `/orders/${unrelated.id}`, 200)).total, 35000);

    const paid = await fixture({ paid: true, status: 'Preparing' });
    const paidDetails = await request(staff, paid.url, 200);
    const paidResult = await request(staff, paid.url, 200, 'PATCH', { ...payload, revision: paidDetails.revision, itemId: paid.itemId });
    const paidRecord = (await pool.query('SELECT paid_at, paid_by FROM orders WHERE id=$1', [paid.id])).rows[0];
    assert.deepEqual([paidResult.status, paidResult.payment, paidRecord.paid_at.toISOString(), paidRecord.paid_by], ['Preparing', 'Paid', '2026-11-22T07:00:00.000Z', 'original staff']);

    const unpaid = await fixture({ proof: false });
    const unpaidDetails = await request(staff, unpaid.url, 200);
    assert.equal(unpaidDetails.requiresPayment, false);
    const partial = { ...payload, revision: unpaidDetails.revision, itemId: unpaid.itemId, addonIds: [addons[0].id], qrisReceived: null };
    const concurrent = await Promise.all([request(staff, unpaid.url, 200, 'PATCH', partial), request(staff, unpaid.url, 200, 'PATCH', partial)]);
    assert(concurrent.every(result => result.payment === 'Unpaid' && result.total === 30000));
    assert.deepEqual(concurrent[0].items[0].selection.toppings, ['extra-red-bean']);
    assert.match(concurrent[0].items[0].summary, /Add-ons: Tangyuan Red Bean \(1 pc\)/);
    assert.equal((await request(staff, unpaid.url, 200)).history.length, 1);
    const pickedUp = await fixture({ paid: true, status: 'Ready', scope: true });
    const pickedUpBefore = await request(staff, `/orders/${pickedUp.id}/status`, 200, 'PATCH', { action: 'advance' });
    const parts = priceParts({ id: productId, name: 'Tangyuan Bowl (3 pcs)', price: 25000 }, addons, []);
    const bowlKey = costKey('Product', productId);
    const lockedCosts = applyCosts(parts, new Map(parts.map(part => [part.key, { version: randomUUID(), amount: part.key === bowlKey ? 15300 : 3000, included: [] }])));
    await pool.query('UPDATE order_items SET finance_costs=$2 WHERE id=$1', [pickedUp.itemId, JSON.stringify(lockedCosts)]);
    const pickupRecord = async () => (await pool.query(`SELECT completed_at,paid_at,paid_by,rewards_granted,reward_beans,
      (SELECT beans FROM reward_grants WHERE order_id=$1) AS granted, (SELECT beans FROM loyalty WHERE customer_id=orders.customer_id) AS balance
      FROM orders WHERE id=$1`, [pickedUp.id])).rows[0];
    const pickedUpRecord = await pickupRecord();
    const pickedUpDetails = await request(staff, pickedUp.url, 200);
    assert.equal(pickedUpDetails.blocked, null);
    assert.equal(pickedUpDetails.willVerifyPayment, false);
    const correctedPickup = await request(staff, pickedUp.url, 200, 'PATCH', { ...payload, itemId: pickedUp.itemId, revision: pickedUpDetails.revision });
    assert.deepEqual([correctedPickup.status, correctedPickup.payment, correctedPickup.queue, correctedPickup.total, correctedPickup.items[0].selection.toppings], ['Completed', 'Paid', pickedUpBefore.queue, 25000, []]);
    assert.equal(correctedPickup.items[0].selection.unassignedFillings, 3);
    assert.deepEqual(await pickupRecord(), pickedUpRecord);
    const pickupHistory = (await pool.query('SELECT before_state,after_state FROM order_corrections WHERE order_id=$1', [pickedUp.id])).rows[0];
    assert.deepEqual(pickupHistory.before_state.item.finance_costs, lockedCosts);
    assert.deepEqual(pickupHistory.after_state.item.finance_costs, lockedCosts.filter(part => part.key === bowlKey));
    await request(staff, '/finance/hpp', 201, 'POST', { key: bowlKey, amount: 16000, included: [] });
    const pickupReport = await request(staff, `/finance?from=${day}&to=${day}&event=${event}&mode=picked-up`, 200);
    assert.deepEqual([pickupReport.summary.netRevenue, pickupReport.summary.hpp, pickupReport.summary.adjustments], [25000, 16000, 0]);
    assert.equal(pickupReport.rows.some((row: { kind: string }) => row.kind === 'Add-on'), false);

    for (const state of [{ status: 'Ready', paid: true }, { status: 'Cancelled', paid: true }, { status: 'Cancelled', paid: false }]) {
      const candidate = await fixture(state);
      const details = await request(staff, candidate.url, 200);
      assert.equal(details.blocked, null);
      assert.equal(details.willVerifyPayment, false);
      const saved = await request(staff, candidate.url, 200, 'PATCH', { ...payload, revision: details.revision, itemId: candidate.itemId });
      assert.deepEqual([saved.status, saved.payment, saved.total], [state.status, state.paid ? 'Paid' : 'Unpaid', 25000]);
    }
    for (const state of [{ legacy: true }, { tax: 1000 }]) {
      const blocked = await fixture(state);
      const bd = await request(staff, blocked.url, 200);
      assert(bd.blocked && !bd.lines.length);
      await request(staff, blocked.url, 409, 'PATCH', { ...payload, revision: bd.revision, itemId: blocked.itemId });
    }
    const stale = await fixture();
    const old = await request(staff, stale.url, 200);
    await pool.query('UPDATE orders SET proof_uploaded_at = proof_uploaded_at + interval \'1 minute\' WHERE id=$1', [stale.id]);
    await request(staff, stale.url, 409, 'PATCH', { ...payload, revision: old.revision, itemId: stale.itemId });
    console.log('Order correction passed: Rp35.000 to Rp25.000, picked-up and cancelled orders, locked costs, rewards, Finance, authorization and retries.');
  } finally {
    server.close();
    await pool.query('DELETE FROM order_corrections WHERE order_id=ANY($1::text[])', [ids]);
    await pool.query('DELETE FROM audit_events WHERE actor=ANY($1::text[])', [accounts]);
    await pool.query('DELETE FROM finance_hpp WHERE actor=ANY($1::text[])', [accounts]);
    await pool.query('DELETE FROM reward_grants WHERE order_id=ANY($1::text[])', [ids]);
    await pool.query('DELETE FROM order_items WHERE order_id=ANY($1::text[])', [ids]);
    await pool.query('DELETE FROM orders WHERE id=ANY($1::text[])', [ids]);
    await pool.query('DELETE FROM loyalty WHERE customer_id=$1', [guestOwner]);
    await pool.query('DELETE FROM customers WHERE id=$1', [guestOwner]);
    await pool.query('DELETE FROM finance_events WHERE id=$1', [event]);
    await pool.query('DELETE FROM sessions WHERE account_id=ANY($1::uuid[])', [accounts]);
    await pool.query('DELETE FROM accounts WHERE id=ANY($1::uuid[])', [accounts]);
    await pool.end();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
