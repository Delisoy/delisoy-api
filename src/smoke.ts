import assert from 'node:assert/strict';
import { once } from 'node:events';
import app from './app';
import { pool, validateDatabaseConfig } from './db/pool';
import { quote } from './lib/checkout';
import { createCartItem } from './lib/customization';
import { requireAdmin, requireUser } from './middleware/auth';
import * as seed from './data/seed';
import type { Catalog } from './db/catalog';
import type { Request, Response } from 'express';
import { hashPassword, verifyPassword } from './routes/auth';
import { draftSchema, whatsappPhone } from './schemas/createOrder';

async function main() {
  process.env.CORS_ORIGINS='http://localhost:3000';
  const password=await hashPassword('test-password-123');
  assert(await verifyPassword('test-password-123',password));
  assert.equal(await verifyPassword('wrong-password-123',password),false);
  for (const phone of ['0812 3456 7890', '+62 812-3456-7890', '6281234567890', '81234567890'])
    assert.equal(whatsappPhone.parse(phone), '081234567890');
  assert(!whatsappPhone.safeParse('abc081234567890').success);
  const catalog: Catalog = {
    products: seed.allProducts,
    categories: seed.categories,
    customization: seed,
    cafe: seed.cafe,
    promotions: seed.promotions,
    rewards: seed.rewards,
    loyaltyRules: seed.club,
    vouchers: seed.checkoutVouchers,
  };
  const item = {
    productId: 'jasmine-soy-tea',
    quantity: 1,
    selection: {
      kind: 'product' as const,
      baseId: 'jasmine',
      temperature: 'Cold' as const,
      sweetness: 50,
      toppings: ['mini'],
      note: '',
    },
  };
  const checkout = {
    requestKey: '80ea6d7e-fcd7-49dd-b93a-ab52f88f70b1', items: [item],
    contact: { name: 'Test buyer', phone: '+62 812-3456-7890' }, expectedTotal: 31000,
  };
  assert(draftSchema.safeParse({ ...checkout, method: 'QRIS' }).success);
  assert(!draftSchema.safeParse({ ...checkout, method: 'Cash' }).success);
  // Default: menu price is final (no packaging, no tax).
  assert.equal(quote([item], 'SOYDAY5', 'Pickup', catalog).costs.total, 26000);
  // Switched on in admin: Rp2.000 packaging + 10% tax.
  const withFees = { ...catalog, event: { ...catalog.event!, packagingFee: 2000, taxPercent: 10 } };
  assert.equal(quote([item], 'SOYDAY5', 'Pickup', withFees).costs.total, 30800);
  assert.throws(() => quote([item], 'FAKE', 'Pickup', catalog));
  assert.throws(() =>
    createCartItem(
      item.productId,
      { ...item.selection, toppings: ['mini', 'mini'] },
      catalog,
    ),
  );
  const changed = structuredClone(catalog);
  const soldOut=structuredClone(catalog);
  soldOut.products.find(p=>p.id===item.productId)!.available=false;
  assert.throws(()=>quote([item],false,'Pickup',soldOut));
  const restricted=structuredClone(catalog);
  restricted.products.find(p=>p.id===item.productId)!.sugarLevels=[0];
  assert.throws(()=>quote([item],false,'Pickup',restricted));
  restricted.products.find(p=>p.id===item.productId)!.sugarLevels=[50];
  restricted.products.find(p=>p.id===item.productId)!.maxToppings=0;
  assert.throws(()=>quote([item],false,'Pickup',restricted));
  changed.products.find((p) => p.id === item.productId)!.price += 1000;
  assert.equal(
    quote([item], false, 'Pickup', changed).items[0].unitPrice,
    32000,
  );
  const mix = ['black-sesame', 'peanut', 'red-bean'].map(id => ({ id, quantity: 1 }));
  const bowl = {
    ...catalog.products.find(product => product.id === item.productId)!,
    id: 'tang-yuan-soy-bowl', price: 25000, customization: {
      bases: [], toppings: [], includedFillings: {
        label: 'Choose Tangyuan Fillings', requiredTotal: 3, mode: 'fixed' as 'fixed' | 'custom',
        choices: mix.map(({ id }) => ({ id, name: id, description: '', price: 0 })),
      },
    },
  };
  const bowlCatalog = { ...catalog, products: [bowl] };
  const bowlLine = { productId: bowl.id, quantity: 2, selection: { kind: 'product' as const, toppings: [], note: '' } };
  const [random] = quote([bowlLine], false, 'Pickup', bowlCatalog).items;
  assert.equal(random.unitPrice * random.quantity, 50000);
  assert.equal(random.selection.fillings, undefined);
  assert.equal(random.selection.unassignedFillings, 3);
  assert.equal(random.financeParts.some(part => part.kind === 'Filling'), false);
  assert.match(random.summary, /at random based on availability/);
  for (const fillings of [[{ id: 'black-sesame', quantity: 3 }], mix]) {
    assert.throws(() => quote([{ ...bowlLine, selection: { ...bowlLine.selection, fillings } }], false, 'Pickup', bowlCatalog), /filling options have changed/);
  }
  assert.throws(() => quote([{ ...bowlLine, selection: { ...bowlLine.selection, unassignedFillings: 2 } }], false, 'Pickup', bowlCatalog), /have changed/);
  bowl.customization.includedFillings.mode = 'custom';
  assert.throws(() => quote([{ ...bowlLine, selection: { ...bowlLine.selection, unassignedFillings: 3 } }], false, 'Pickup', bowlCatalog), /have changed/);
  for (const fillings of [undefined, [{ id: 'black-sesame', quantity: 2 }], [{ id: 'black-sesame', quantity: 4 }]]) {
    assert.throws(() => quote([{ ...bowlLine, selection: { ...bowlLine.selection, fillings } }], false, 'Pickup', bowlCatalog), /exactly 3/);
  }
  assert.deepEqual(quote([{ ...bowlLine, selection: { ...bowlLine.selection, fillings: [{ id: 'black-sesame', quantity: 3 }] } }], false, 'Pickup', bowlCatalog).items[0].selection.fillings, [{ id: 'black-sesame', quantity: 3 }]);
  const previousUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  assert.throws(() => validateDatabaseConfig(), /DATABASE_URL/);
  if (previousUrl !== undefined) process.env.DATABASE_URL = previousUrl;

  for (const [identity, guard, status] of [
    [undefined, requireUser, 401],
    [{ subject: 'test', role: 'user' }, requireAdmin, 403],
    [{ subject: 'test', role: 'admin' }, requireAdmin, undefined],
  ] as const) {
    guard({} as Request, { locals: { identity } } as Response, (error) =>
      assert.equal(error?.http, status),
    );
  }
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api`;
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal((await fetch(`${base}/orders`, { method: 'POST', headers: { Origin: 'http://localhost:3000' } })).status, 400);
    for (const path of [
      '/orders',
      '/loyalty/summary',
      '/admin/products',
      '/admin/orders',
    ])
      assert.equal(
        (
          await fetch(base + path, {
            headers: { 'X-User-Id': 'admin', 'X-Role': 'admin' },
          })
        ).status,
        401,
      );
    assert.equal(
      (await fetch(`${base}/orders/fake/status`, { method: 'PATCH',headers:{Origin:'http://localhost:3000'} })).status,
      401,
    );
    assert.equal((await fetch(`${base}/auth/logout`,{method:'POST',headers:{Origin:'https://attacker.example'}})).status,403);
    const update = () => fetch(`${base}/auth/me`, {
      method: 'PATCH',
      headers: { Origin: 'http://localhost:3000', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test Customer', phone: '081234567890' }),
    });
    assert.equal((await update()).status, 401);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await pool.end();
  }
  console.log(
    'Checks passed: pricing, validation, auth guards, spoofed headers, health. No database accessed.',
  );
}
void main().catch(() => {
  console.error('Checks failed.');
  process.exitCode = 1;
});
