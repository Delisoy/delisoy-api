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
import { accountContactSchema } from './schemas/accountContact';

async function main() {
  const contact = { name: 'Test Customer', phone: '08123456789', reminderEmail: 'reminder@example.test' };
  assert(accountContactSchema.safeParse(contact).success);
  assert(!accountContactSchema.safeParse({ ...contact, phone: '' }).success);
  assert(!accountContactSchema.safeParse({ ...contact, reminderEmail: 'invalid' }).success);
  assert(!accountContactSchema.safeParse({ ...contact, email: 'login@example.test' }).success);
  process.env.CORS_ORIGINS='http://localhost:3000';
  const password=await hashPassword('test-password-123');
  assert(await verifyPassword('test-password-123',password));
  assert.equal(await verifyPassword('wrong-password-123',password),false);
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
  assert.deepEqual(quote([item], 'SOYDAY5', 'Pickup', catalog).costs, {
    subtotal: 31000,
    discount: 5000,
    packaging: 0,
    tax: 0,
    delivery: 0,
    total: 26000,
  });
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
    assert.equal((await fetch(`${base}/auth/me/contact`, {
      method: 'PATCH', headers: { Origin: 'http://localhost:3000', 'Content-Type': 'application/json' },
      body: JSON.stringify(contact),
    })).status, 401);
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
