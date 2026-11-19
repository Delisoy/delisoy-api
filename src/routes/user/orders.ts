import express, { Router } from 'express';
import { requireCustomer } from '../../middleware/auth';
import { createOrderSchema } from '../../schemas/createOrder';
import {
  createOrder,
  getOrder,
  listOrders,
  orderQuerySchema,
  proofFile,
  setPaymentProof,
} from '../../db/orders';
import { AppError } from '../../lib/errors';
import { readProof, removeProof, saveProof } from '../../lib/proofs';
import { issueGuest } from '../auth';

const r = Router();
// No account needed: a first order gives the device a guest identity (cookie) to track it.
r.post('/', async (req, res) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success)
    throw new AppError('VALIDATION_ERROR', 400, undefined, parsed.error.issues);
  if (!res.locals.identity) issueGuest(res);
  res.status(201).json({
    data: await createOrder(parsed.data, res.locals.identity!.subject),
  });
});
// Everything else needs an identity: an account session or this device's guest cookie.
r.use(requireCustomer);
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
// Payment screenshot: raw image body (the web app compresses it to well under 1 MB first).
r.put(
  '/:id/payment-proof',
  express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '4mb' }),
  async (req, res) => {
    const id = String(req.params.id);
    await getOrder(id, res.locals.identity!.subject); // 404 before writing anything
    const file = await saveProof(id, req.body);
    try {
      const { order, previous } = await setPaymentProof(
        id,
        res.locals.identity!.subject,
        file,
      );
      await removeProof(previous);
      res.json({ data: order });
    } catch (error) {
      await removeProof(file);
      throw error;
    }
  },
);
r.get('/:id/payment-proof', async (req, res) => {
  const proof = await readProof(
    await proofFile(String(req.params.id), res.locals.identity!.subject),
  );
  res.set({ 'Content-Type': proof.type, 'Cache-Control': 'private, no-store' });
  res.send(proof.data);
});
export default r;
