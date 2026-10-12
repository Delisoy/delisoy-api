import { z } from 'zod';
import { cartItemInputSchema } from './cartItem';

export const quoteSchema = z.object({
  items: z.array(cartItemInputSchema).max(50),
  voucher: z.union([z.string(), z.literal(false)]).optional(),
  orderType: z.enum(['Pickup', 'Delivery']).optional().default('Pickup'),
});
