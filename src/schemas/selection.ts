import { z } from 'zod';

export const selectionSchema = z.object({
  kind: z.enum(['product', 'bowl']),
  baseId: z.string().optional(),
  brothId: z.string().optional(),
  temperature: z.enum(['Cold', 'Warm']).optional(),
  sweetness: z.number().optional(),
  toppings: z.array(z.string()),
  note: z.string(),
});
