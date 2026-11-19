import { Router } from 'express';
import { loadCatalog as loadFreshCatalog } from '../../db/catalog';

// Read-only catalog endpoints are hit by every open phone on a timer; share one
// database read per few seconds. Admin changes show up within CATALOG_TTL_MS.
// Pricing for orders still reads the database inside its own transaction.
const CATALOG_TTL_MS = 3000;
let cached: { at: number; value: ReturnType<typeof loadFreshCatalog> } | null = null;
export function invalidateCatalog() { cached = null; }
function loadCatalog() {
  if (!cached || Date.now() - cached.at > CATALOG_TTL_MS) {
    const value = loadFreshCatalog();
    cached = { at: Date.now(), value };
    value.catch(() => {
      if (cached?.value === value) cached = null;
    });
  }
  return cached.value;
}
import { AppError } from '../../lib/errors';
import { MAX_BOWL_TOPPINGS } from '../../lib/customization';
import { voucherValidateSchema } from '../../schemas/voucherValidate';

const r = Router();
r.get('/event', async (_req,res) => res.json({ data: (await loadCatalog()).event }));
r.get('/categories', async (_req, res) =>
  res.json({ data: (await loadCatalog()).categories }),
);
r.get('/products', async (req, res) => {
  const catalog = await loadCatalog();
  const q =
    typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const category =
    typeof req.query.category === 'string' ? req.query.category : 'All';
  const data = catalog.products.filter(
    (p) =>
      (!category || category === 'All' || p.category === category) &&
      (!q || `${p.name} ${p.description}`.toLowerCase().includes(q)),
  );
  res.json({ data, meta: { total: data.length } });
});
r.get('/products/:id', async (req, res) => {
  const product = (await loadCatalog()).products.find(
    (p) => p.id === req.params.id,
  );
  if (!product) throw new AppError('NOT_FOUND', 404, 'Product not found.');
  res.json({ data: product });
});
r.get('/customization/options', async (_req, res) => {
  res.json({
    data: {
      ...(await loadCatalog()).customization,
      maxBowlToppings: MAX_BOWL_TOPPINGS,
    },
  });
});
for (const key of ['cafe', 'promotions', 'rewards', 'vouchers'] as const)
  r.get(`/${key}`, async (_req, res) =>
    res.json({ data: (await loadCatalog())[key] }),
  );
r.post('/vouchers/validate', async (req, res) => {
  const parsed = voucherValidateSchema.safeParse(req.body);
  if (!parsed.success)
    throw new AppError('VALIDATION_ERROR', 400, undefined, parsed.error.issues);
  const { code, subtotal } = parsed.data;
  const voucher = (await loadCatalog()).vouchers.find((v) => v.code === code);
  if (!voucher) throw new AppError('VOUCHER_INVALID', 422);
  res.json({
    data:
      subtotal < voucher.minimum
        ? {
            valid: false,
            discount: 0,
            reason: `Minimum Rp${voucher.minimum.toLocaleString('id-ID')}.`,
          }
        : { valid: true, discount: voucher.discount, minimum: voucher.minimum },
  });
});
export default r;
