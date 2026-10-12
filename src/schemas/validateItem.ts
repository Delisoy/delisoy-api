import { z } from 'zod';
import { selectionSchema } from './selection';

export const validateItemSchema = z.object({
  productId: z.string().min(1).max(100),
  quantity: z.number().int().min(1).max(99).optional().default(1),
  selection: selectionSchema,
});
