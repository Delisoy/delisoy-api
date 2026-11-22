import { Router } from 'express';
import { loadCatalog } from '../../db/catalog';
import { validateItemSchema } from '../../schemas/validateItem';
import { quoteSchema } from '../../schemas/quote';
import { quote } from '../../lib/checkout';
import { AppError } from '../../lib/errors';

const r = Router();
r.post('/validate-item', async (req, res) => {
  const parsed = validateItemSchema.safeParse(req.body);
  if (!parsed.success)
    throw new AppError('VALIDATION_ERROR', 400, undefined, parsed.error.issues);
  const catalog = await loadCatalog();
  const {
    items: [item],
  } = quote([parsed.data], false, 'Pickup', catalog);
  res.json({
    data: {
      name: item.name,
      image: item.image,
      unitPrice: item.unitPrice,
      summary: item.summary,
      selection: item.selection,
    },
  });
});
r.post('/quote', async (req, res) => {
  const parsed = quoteSchema.safeParse(req.body);
  if (!parsed.success)
    throw new AppError('VALIDATION_ERROR', 400, undefined, parsed.error.issues);
  const { items, voucher, orderType } = parsed.data;
  const result = quote(items, voucher || false, orderType, await loadCatalog());
  res.json({
    data: { ...result, items: result.items.map(({ id, financeParts, ...item }) => item) },
  });
});
export default r;
