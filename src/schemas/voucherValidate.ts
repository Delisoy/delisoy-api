import { z } from 'zod';

export const voucherValidateSchema = z.object({
  code: z.string().min(1),
  subtotal: z.number().int().min(0),
});
