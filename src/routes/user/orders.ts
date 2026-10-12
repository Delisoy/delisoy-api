import { Router } from 'express';
import { requireUser } from '../../middleware/auth';
import { createOrderSchema } from '../../schemas/createOrder';
import {
  createOrder,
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
r.post('/', async (req, res) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success)
    throw new AppError('VALIDATION_ERROR', 400, undefined, parsed.error.issues);
  res
    .status(201)
    .json({
      data: await createOrder(parsed.data, res.locals.identity!.subject),
    });
});
export default r;
