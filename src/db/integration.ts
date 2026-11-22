import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

async function main() {
  const target = process.env.TEST_DATABASE_URL;
  assert(
    target,
    'TEST_DATABASE_URL required; run migrations and seed on separate test database first.',
  );
  const url = new URL(target);
  assert(
    /(?:^|[_-])test(?:$|[_-])/i.test(url.pathname.slice(1)),
    'Test database name must contain separate test segment.',
  );
  if (process.env.DATABASE_URL) {
    const production = new URL(process.env.DATABASE_URL);
    assert(
      !(
        url.hostname === production.hostname &&
        (url.port || '5432') === (production.port || '5432') &&
        url.pathname === production.pathname
      ),
      'Test database must differ from application database.',
    );
  }
  process.env.DATABASE_URL = target;
  const { pool, transaction, validateDatabaseConfig } = await import('./pool');
  const { createOrder, getOrder, listOrders, advanceOrder } =
    await import('./orders');
  const { loadCatalog } = await import('./catalog');
  const { quote } = await import('../lib/checkout');
  const { defaultSelection } = await import('../lib/customization');
  const { createOrderSchema } = await import('../schemas/createOrder');
  const customer = `test-${randomUUID()}`;
  const other = `test-${randomUUID()}`;
  const rolledBack = `test-${randomUUID()}`;
  const bowlCustomer = `test-${randomUUID()}`;
  try {
    validateDatabaseConfig();
    const catalog = await loadCatalog();
    const product = catalog.products.find((p) => p.id === 'jasmine-soy-tea');
    assert(product, 'Seed test database first.');
    const input = createOrderSchema.parse({
      requestKey:randomUUID(),
      items: [
        {
          productId: product.id,
          quantity: 1,
          selection: {
            ...defaultSelection(product),
          },
        },
      ],
      contact: {
        name: 'Integration Test',
        phone: '081234567890',
        orderType: 'Pickup',
        address: '',
      },
    });
    const created = await Promise.all([
      createOrder(input, customer),
      createOrder(input, other),
    ]);
    assert.equal(new Set(created.map((o) => o.id)).size, 2);
    assert.equal(new Set(created.map((o) => o.queue)).size, 2);
    const order = created[0];
    const bowl = catalog.products.find((p) => p.id === 'tang-yuan-soy-bowl');
    assert(bowl?.customization.includedFillings);
    const bowlSelection = { ...defaultSelection(bowl), brothId: 'soy-milk', toppings: ['extra-black-sesame', 'extra-red-bean', 'extra-peanut'] };
    const line = (counts: number[]) => ({ productId: bowl.id, quantity: 1, selection: {
      ...bowlSelection, fillings: ['black-sesame', 'red-bean', 'peanut'].flatMap((id, i) => counts[i] ? [{ id, quantity: counts[i] }] : []),
    } });
    assert.equal(bowl.customization.includedFillings.mode, 'fixed');
    assert.throws(() => quote([line([3, 0, 0])], false, 'Pickup', catalog), /fillings have changed/);
    assert.throws(() => quote([{ ...line([1, 1, 1]), selection: { ...line([1, 1, 1]).selection, toppings: ['extra-peanut', 'extra-peanut'] } }], false, 'Pickup', catalog), /one portion per choice/);
    const fixedOrder = await createOrder({ ...input, requestKey: randomUUID(), items: [{ ...line([]), quantity: 2 }] }, bowlCustomer);
    const [savedBowl] = (await getOrder(fixedOrder.id, bowlCustomer)).items;
    assert.equal(savedBowl.unitPrice, 40000);
    assert.equal(savedBowl.quantity, 2);
    assert.deepEqual(savedBowl.selection.fillings?.map(({ id, quantity }) => [id, quantity * savedBowl.quantity]), [['black-sesame', 2], ['peanut', 2], ['red-bean', 2]]);
    assert.equal(savedBowl.selection.toppings.length, 3);
    assert.equal((await createOrder(input,customer)).id,order.id);
    await assert.rejects(createOrder({...input,note:'Changed request'},customer));
    await assert.rejects(
      createOrder(
        {
          ...input,
          items: [{ ...input.items[0], productId: 'missing-test-product' }],
        },
        customer,
      ),
    );
    assert.equal(
      (await listOrders({ limit: 20, offset: 0 }, customer)).data.length,
      1,
    );
    assert.equal((await getOrder(order.id, customer)).total, order.total);
    assert.equal(
      (await listOrders({ limit: 20, offset: 0 }, customer)).data.length,
      1,
    );
    await assert.rejects(
      getOrder(order.id, other),
      (error: any) => error.http === 404,
    );
    await assert.rejects(
      transaction(async (client) => {
        await client.query('INSERT INTO customers(id) VALUES ($1)', [
          rolledBack,
        ]);
        await client.query(
          `INSERT INTO orders(id,customer_id,type,contact,subtotal,discount,packaging,tax,delivery,total,reward_beans)
        VALUES ($1,$2,'Pickup','Rollback test',0,0,0,0,0,0,0)`,
          [rolledBack, rolledBack],
        );
        await client.query(
          `INSERT INTO order_items(id,order_id,position,product_id,name,summary,unit_price,quantity,selection)
        VALUES ($1,$2,0,'test','Test','Test',0,0,'{}')`,
          [randomUUID(), rolledBack],
        );
        throw new Error('Forced rollback');
      }),
    );
    assert.equal(
      (await pool.query('SELECT 1 FROM customers WHERE id=$1', [rolledBack]))
        .rowCount,
      0,
    );
    assert.equal(
      (await pool.query('SELECT 1 FROM orders WHERE id=$1', [rolledBack]))
        .rowCount,
      0,
    );

    await transaction(async (client) => {
      await client.query('UPDATE products SET price=price+1000 WHERE id=$1', [
        product.id,
      ]);
      assert.equal(
        (await getOrder(order.id, customer, client)).items[0].unitPrice,
        order.items[0].unitPrice,
      );
      const updated = await loadCatalog(client);
      assert.equal(
        quote(input.items, false, 'Pickup', updated).items[0].unitPrice,
        order.items[0].unitPrice + 1000,
      );
      await client.query('UPDATE products SET price=price-1000 WHERE id=$1', [
        product.id,
      ]);
    });
    await assert.rejects(advanceOrder(order.id, { status: 'Preparing' }));
    await advanceOrder(order.id, { status: 'Cancelled', cancellationReason: 'Test cancellation', expectedStatus: 'Confirmed' }, customer);
    const unpaidRestored = await advanceOrder(order.id, { action: 'restore' }, customer);
    assert.equal(unpaidRestored.status, 'AwaitingVerification');
    assert.equal(unpaidRestored.cancellationReason, undefined);
    assert.deepEqual(unpaidRestored.items, order.items);
    await assert.rejects(advanceOrder(order.id, { action: 'restore' }));
    await pool.query("UPDATE orders SET payment='Paid', status='Confirmed' WHERE id=$1",[order.id]);
    await advanceOrder(order.id, { status: 'Preparing' });
    await advanceOrder(order.id, { status: 'Ready' });
    await assert.rejects(advanceOrder(order.id, { status: 'Cancelled', cancellationReason: 'Stale state', expectedStatus: 'Preparing' }));
    const cancelled = await advanceOrder(order.id, { status: 'Cancelled', cancellationReason: 'Test paid cancellation', expectedStatus: 'Ready' }, customer);
    assert.equal(cancelled.statusBeforeCancellation, 'Ready');
    await assert.rejects(advanceOrder(order.id, { action: 'restore' }));
    const restored = await advanceOrder(order.id, { action: 'restore', paymentNotRefunded: true }, customer);
    assert.equal(restored.status, 'Ready');
    assert.equal(restored.payment, 'Paid');
    assert.equal(restored.total, order.total);
    const results = await Promise.allSettled([
      advanceOrder(order.id, { status: 'Completed' }),
      advanceOrder(order.id, { status: 'Completed' }),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const complete = await getOrder(order.id, customer);
    assert.equal(complete.status, 'Completed');
    assert.equal(complete.rewardsGranted, true);
    const loyalty = await pool.query(
      'SELECT beans,stamps FROM loyalty WHERE customer_id=$1',
      [customer],
    );
    assert.deepEqual(loyalty.rows[0], { beans: order.rewardBeans, stamps: 1 });
    await assert.rejects(advanceOrder(order.id, { action: 'advance' }));
    await assert.rejects(advanceOrder(order.id, { status: 'Cancelled', cancellationReason: 'Already collected' }));
    console.log(
      'Database checks passed: persistence, ownership, unique queues, rollback, snapshots, catalog changes, reward concurrency.',
    );
  } finally {
    // Cleanup only rows owned by unique identities created by this test; never truncate tables.
    try {
      await transaction(async (client) => {
        const ids = [customer, other, rolledBack, bowlCustomer];
        await client.query('DELETE FROM audit_events WHERE actor=ANY($1::text[])', [ids]);
        await client.query(
          'DELETE FROM reward_grants WHERE customer_id = ANY($1::text[])',
          [ids],
        );
        await client.query(
          'DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE customer_id = ANY($1::text[]))',
          [ids],
        );
        await client.query(
          'DELETE FROM orders WHERE customer_id = ANY($1::text[])',
          [ids],
        );
        await client.query(
          'DELETE FROM loyalty WHERE customer_id = ANY($1::text[])',
          [ids],
        );
        await client.query('DELETE FROM customers WHERE id = ANY($1::text[])', [
          ids,
        ]);
      });
    } finally {
      await pool.end();
    }
  }
}
void main().catch(() => {
  console.error(
    'Database integration checks failed. Check separate test database setup; database error details withheld.',
  );
  process.exitCode = 1;
});
