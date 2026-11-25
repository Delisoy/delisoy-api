import { Router } from 'express';
import { requireAdmin } from '../../middleware/auth';
import { z } from 'zod';
import {
  getOrder,
  listOrders,
  proofFile,
  rejectPaymentProof,
  advanceOrder,
  orderQuerySchema,
  statusPatchSchema,
} from '../../db/orders';
import { AppError } from '../../lib/errors';
import { readProof, removeProof } from '../../lib/proofs';
import products from './products';
import operations from './operations';
import finance from './finance';
import { adminCatalogImages } from '../catalog-images';
import { correctOrder, orderCorrectionDetails } from '../../db/order-corrections';
import { correctionInput } from '../../lib/order-correction';

const r = Router();
r.use(requireAdmin);
r.use('/catalog-images', adminCatalogImages);
r.use(operations);
r.use('/finance', finance);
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
r.get('/orders/:id/correction', async (req, res) => {
  res.json({ data: await orderCorrectionDetails(req.params.id) });
});
r.patch('/orders/:id/correction', async (req, res) => {
  const parsed = correctionInput.safeParse(req.body);
  if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Choose add-ons and enter a reason of 3 to 200 characters.', parsed.error.issues);
  res.json({ data: await correctOrder(req.params.id, parsed.data, res.locals.identity!.subject) });
});
r.get('/orders/:id/payment-proof', async (req, res) => {
  const proof = await readProof(await proofFile(String(req.params.id)));
  res.set({ 'Content-Type': proof.type, 'Cache-Control': 'private, no-store' });
  res.send(proof.data);
});
r.post('/orders/:id/payment-proof/reject', async (req, res) => {
  const parsed = z
    .object({ reason: z.string().trim().min(2).max(200), proofUploadedAt: z.iso.datetime().optional() })
    .strict()
    .safeParse(req.body);
  if (!parsed.success)
    throw new AppError('VALIDATION_ERROR', 400, 'Tell the customer why (2–200 characters).', parsed.error.issues);
  const { order, previous } = await rejectPaymentProof(
    String(req.params.id),
    parsed.data.reason,
    res.locals.identity!.subject,
    parsed.data.proofUploadedAt,
  );
  await removeProof(previous);
  res.json({ data: order });
});
r.patch('/orders/:id/status', async (req, res) => {
  const parsed = statusPatchSchema.safeParse(req.body);
  if (!parsed.success)
    throw new AppError('VALIDATION_ERROR', 400, undefined, parsed.error.issues);
  res.json({ data: await advanceOrder(req.params.id, parsed.data, res.locals.identity!.subject) });
});
export default r;
