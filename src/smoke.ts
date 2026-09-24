import app from './app';

const PORT = 3456;
const base = `http://localhost:${PORT}/api`;

async function run() {
  const server = app.listen(PORT, async () => {
    console.log(`Smoke on ${base}`);
    const assert = (cond: boolean, msg: string) => {
      if (!cond) throw new Error(msg);
    };
    try {
      // GET categories
      let r = await fetch(`${base}/categories`);
      let j: any = await r.json();
      assert(r.ok && j.data.length === 5, 'categories');

      // GET products
      r = await fetch(`${base}/products?q=jasmine&category=Soy%20Tea`);
      j = await r.json();
      assert(
        j.data.length === 1 && j.data[0].id === 'jasmine-soy-tea',
        'products search',
      );

      // POST cart/validate-item product
      r = await fetch(`${base}/cart/validate-item`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: 'jasmine-soy-tea',
          quantity: 1,
          selection: {
            kind: 'product',
            baseId: 'jasmine',
            temperature: 'Cold',
            sweetness: 50,
            toppings: ['mini'],
            note: '',
          },
        }),
      });
      j = await r.json();
      assert(
        r.ok && j.data.unitPrice === 31000,
        `validate-item product unitPrice ${j.data?.unitPrice}`,
      );
      assert(j.data.summary.includes('Jasmine Floral Soy'), 'summary');

      // POST cart/validate-item bowl
      r = await fetch(`${base}/cart/validate-item`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: 'custom-bowl',
          quantity: 1,
          selection: {
            kind: 'bowl',
            baseId: 'pudding',
            brothId: 'jasmine',
            temperature: 'Warm',
            sweetness: 50,
            toppings: ['mini', 'azuki'],
            note: ' extra  ',
          },
        }),
      });
      j = await r.json();
      assert(
        r.ok && j.data.unitPrice === 25000 + 3000 + 5000 + 4000,
        'bowl unitPrice',
      );
      assert(
        j.data.selection.toppings[0] === 'azuki' &&
          j.data.selection.note === 'extra',
        'bowl normalized',
      );

      // POST cart/quote with SOYDAY5
      r = await fetch(`${base}/cart/quote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            {
              productId: 'jasmine-soy-tea',
              quantity: 1,
              selection: {
                kind: 'product',
                baseId: 'jasmine',
                temperature: 'Cold',
                sweetness: 50,
                toppings: ['mini'],
                note: '',
              },
            },
          ],
          voucher: 'SOYDAY5',
          orderType: 'Pickup',
        }),
      });
      j = await r.json();
      // subtotal 31000, discount 5000, packaging 2000, tax round((31000-5000+2000)*0.1)=2800, total 30800
      assert(j.data.costs.subtotal === 31000, 'quote subtotal');
      assert(j.data.costs.discount === 5000, 'quote discount');
      assert(
        j.data.costs.total ===
          31000 - 5000 + 2000 + Math.round((31000 - 5000 + 2000) * 0.1),
        'quote total',
      );
      console.log('quote costs', j.data.costs);

      r = await fetch(`${base}/cart/quote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            {
              productId: 'jasmine-soy-tea',
              quantity: 1,
              selection: {
                kind: 'product',
                baseId: 'jasmine',
                temperature: 'Cold',
                sweetness: 50,
                toppings: [],
                note: '',
              },
            },
          ],
          voucher: 'SOYDAY5',
        }),
      });
      j = await r.json();
      assert(
        r.ok && j.data.costs.discount === 0 && !j.data.activeVoucher,
        'voucher minimum not met',
      );

      // POST orders
      r = await fetch(`${base}/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            {
              productId: 'jasmine-soy-tea',
              quantity: 1,
              selection: {
                kind: 'product',
                baseId: 'jasmine',
                temperature: 'Cold',
                sweetness: 50,
                toppings: ['mini'],
                note: '',
              },
            },
          ],
          contact: {
            name: 'Lin Tan',
            phone: '081234567890',
            orderType: 'Pickup',
            address: '',
          },
          voucher: false,
          note: '',
        }),
      });
      j = await r.json();
      assert(r.status === 201, 'create order 201');
      assert(/^DL-[A-Z0-9]{8}$/.test(j.data.id), 'order id format');
      assert(
        j.data.rewardBeans === Math.floor(j.data.total / 3000),
        'rewardBeans',
      );
      const orderId = j.data.id;
      console.log('created order', orderId, j.data.total);

      // GET orders/:id
      r = await fetch(`${base}/orders/${orderId}`);
      j = await r.json();
      assert(r.ok && j.data.id === orderId, 'get order');

      // PATCH advance 3 times
      for (const expected of ['Preparing', 'Ready', 'Completed']) {
        r = await fetch(`${base}/orders/${orderId}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'advance' }),
        });
        j = await r.json();
        assert(r.ok && j.data.status === expected, `advance to ${expected}`);
      }
      assert(j.data.rewardsGranted === true, 'rewardsGranted');

      r = await fetch(`${base}/orders/${orderId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'advance' }),
      });
      j = await r.json();
      assert(
        r.status === 409 &&
          j.error.code === 'CONFLICT' &&
          typeof j.error.message === 'string',
        'completed order conflict error',
      );

      // loyalty should have increased
      r = await fetch(`${base}/loyalty/summary`);
      j = await r.json();
      assert(j.data.beans > 120, 'loyalty beans increased');
      console.log('loyalty', j.data);

      // voucher validate invalid code
      r = await fetch(`${base}/vouchers/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 'FAKE', subtotal: 50000 }),
      });
      assert(r.status === 422, 'voucher invalid 422');

      console.log('✅ Smoke passed');
    } catch (e) {
      console.error('❌ Smoke failed', e);
      process.exitCode = 1;
    } finally {
      server.close();
    }
  });
}
run();
