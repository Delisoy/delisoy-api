import { z } from 'zod';
import { selectionSchema } from './selection';

export const cartItemInputSchema = z.object({
  productId: z.string().min(1).max(100),
  quantity: z.number().int().min(1).max(99),
  selection: selectionSchema,
});
export type CartItemInput = z.infer<typeof cartItemInputSchema>;
