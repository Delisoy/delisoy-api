import { z } from 'zod';

export const selectionSchema = z.object({
  kind: z.enum(['product', 'bowl']),
  baseId: z.string().max(100).optional(),
  brothId: z.string().max(100).optional(),
  temperature: z.enum(['Cold', 'Warm']).optional(),
  sweetness: z.number().optional(),
  ice: z.enum(['No ice','Less ice','Regular ice','Extra ice']).optional(),
  toppings: z.array(z.string().max(100)).max(100),
  note: z.string().max(200),
});
