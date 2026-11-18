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
import { pool } from '../../db/pool';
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
r.get('/orders/:id/proof', async (req, res) => {
  const { rows } = await pool.query('SELECT proof FROM qris_checkouts WHERE order_id=$1', [req.params.id]);
  if (!rows[0]) throw new AppError('NOT_FOUND', 404, 'Payment proof not found.');
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }).type('webp').send(rows[0].proof);
});
r.patch('/orders/:id/status', async (req, res) => {
  const parsed = statusPatchSchema.safeParse(req.body);
  if (!parsed.success)
    throw new AppError('VALIDATION_ERROR', 400, undefined, parsed.error.issues);
  res.json({ data: await advanceOrder(req.params.id, parsed.data) });
});
export default r;
