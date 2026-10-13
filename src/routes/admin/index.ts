import { Router } from 'express';
import { requireAdmin } from '../../middleware/auth';
import {
  getOrder,
  listOrders,
  advanceOrder,
  orderQuerySchema,
  statusPatchSchema,
} from '../../db/orders';
import { AppError } from '../../lib/errors';
import products from './products';
import operations from './operations';

const r = Router();
r.use(requireAdmin);
r.use(operations);
r.use('/products', products);
r.get('/orders', async (req, res) => {
  const parsed = orderQuerySchema.safeParse(req.query);
  if (!parsed.success)
    throw new AppError('VALIDATION_ERROR', 400, undefined, parsed.error.issues);
  res.json(await listOrders(parsed.data));
});
r.get('/orders/:id', async (req, res) =>
  res.json({ data: await getOrder(req.params.id) }),
);
r.patch('/orders/:id/status', async (req, res) => {
  const parsed = statusPatchSchema.safeParse(req.body);
  if (!parsed.success)
    throw new AppError('VALIDATION_ERROR', 400, undefined, parsed.error.issues);
  res.json({ data: await advanceOrder(req.params.id, parsed.data) });
});
export default r;
