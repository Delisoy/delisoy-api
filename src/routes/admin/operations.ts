import { Router } from 'express';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { pool, transaction } from '../../db/pool';
import { AppError } from '../../lib/errors';
import { createOrderSchema } from '../../schemas/createOrder';
import { createOrder, getOrder } from '../../db/orders';

const eventSchema = z.object({
  name:z.string().trim().min(2).max(80),location:z.string().trim().min(2).max(160),
  date:z.string().refine(v=>!v || /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v))),
  pickup:z.string().trim().max(160),
  deadline:z.string().refine(v=>!v || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v)),'Deadline must include timezone.'),
  period:z.enum(['Preorder_Open','Preorder_Closed','Bazar_Open','Closed']),
  paymentDeadline:z.string().max(300).optional(),qrisImage:z.string().max(850000).refine(v=>!v || /^\/images\/[\w/.-]+$/.test(v) || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v)).optional(),merchantName:z.string().max(80).optional(),
  packagingFee:z.number().int().min(0).max(1000000).optional(),taxPercent:z.number().min(0).max(100).optional(),
}).strict().refine(e=>!e.date || !e.deadline || e.deadline.slice(0,10)<=e.date,'Deadline must be on or before event date.');
const r = Router();
r.put('/event',async(req,res)=>{
  const parsed=eventSchema.safeParse(req.body);
  if(!parsed.success) throw new AppError('VALIDATION_ERROR',400,undefined,parsed.error.issues);
  await pool.query("INSERT INTO settings(key,value) VALUES ('event',$1) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",[JSON.stringify(parsed.data)]);
  res.json({data:parsed.data});
});
r.post('/orders',async(req,res)=>{
  const parsed=createOrderSchema.extend({ method: z.literal('QRIS'), verifiedTotal: z.number().int().positive().max(2147483647) }).safeParse(req.body);
  if(!parsed.success) throw new AppError('VALIDATION_ERROR',400,parsed.error.issues[0]?.message,parsed.error.issues);
  // Walk-ins use a distinct owner, never the cashier identity; no customer account means no usable loyalty balance.
  const { verifiedTotal, ...input } = parsed.data;
  const order=await createOrder(input,`walkin:${res.locals.identity!.subject}`,true,verifiedTotal);
  res.status(201).json({data:order});
});
r.patch('/orders/:id/payment',async(req,res)=>{
  const parsed=z.object({method:z.enum(['QRIS','Cash']), proofUploadedAt:z.iso.datetime().optional()}).strict().safeParse(req.body);
  if(!parsed.success) throw new AppError('VALIDATION_ERROR',400,undefined,parsed.error.issues);
  const order=await transaction(async client=>{
    const {rows}=await client.query('SELECT status,payment,method,proof_file,proof_uploaded_at FROM orders WHERE id=$1 FOR UPDATE',[req.params.id]);
    if(!rows[0]) throw new AppError('NOT_FOUND',404);
    if(rows[0].status==='Cancelled') throw new AppError('CONFLICT',409,'Cancelled orders cannot be paid.');
    if(rows[0].payment!=='Paid') {
      if (rows[0].method !== parsed.data.method) throw new AppError('CONFLICT',409,'Payment method cannot be changed.');
      if (rows[0].method === 'QRIS' && !rows[0].proof_file) throw new AppError('CONFLICT',409,'QRIS payment proof is required.');
      if (rows[0].method === 'QRIS' && parsed.data.proofUploadedAt !== rows[0].proof_uploaded_at?.toISOString())
        throw new AppError('CONFLICT',409,'The QRIS proof changed. Review the latest screenshot before confirming.');
      await client.query("UPDATE orders SET payment='Paid',paid_at=now(),paid_by=$2,status=CASE WHEN status='AwaitingVerification' THEN 'Confirmed' ELSE status END WHERE id=$1",[req.params.id,res.locals.identity!.subject]);
      await client.query('INSERT INTO audit_events(id,actor,text) VALUES ($1,$2,$3)',[randomUUID(),res.locals.identity!.subject,`${req.params.id}: payment recorded manually (${parsed.data.method}).`]);
    }
    return getOrder(req.params.id as string,undefined,client);
  });
  res.json({data:order});
});
r.get('/audit',async(_req,res)=>{
  const {rows}=await pool.query('SELECT id,text,date FROM audit_events ORDER BY date DESC LIMIT 60');
  res.json({data:rows.map(v=>({...v,date:v.date.toISOString()}))});
});
export default r;
