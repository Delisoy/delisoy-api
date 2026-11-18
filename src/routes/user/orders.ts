import { Router } from 'express';
import { requireUser } from '../../middleware/auth';
import {
  getOrder,
  listOrders,
  orderQuerySchema,
} from '../../db/orders';
import { AppError } from '../../lib/errors';

const r = Router();
r.use(requireUser);
r.get('/', async (req, res) => {
  const parsed = orderQuerySchema.safeParse(req.query);
  if (!parsed.success)
    throw new AppError('VALIDATION_ERROR', 400, undefined, parsed.error.issues);
  res.json(await listOrders(parsed.data, res.locals.identity!.subject));
});
r.get('/:id', async (req, res) =>
  res.json({
    data: await getOrder(req.params.id, res.locals.identity!.subject),
  }),
);
r.post('/', () => {
  throw new AppError('VALIDATION_ERROR', 422, 'Upload your QRIS payment proof in checkout before placing an order.');
});
export default r;
