import { z } from 'zod';
import { cartItemInputSchema } from './cartItem';

export const createOrderSchema = z.object({
  items: z.array(cartItemInputSchema).max(50),
  contact: z
    .object({
      name: z.string().trim().min(2, 'Please enter your name.').max(80),
      phone: z
        .string()
        .trim()
        .regex(/^\+?[\d\s()-]{8,20}$/, 'Please enter a valid phone number.')
        .refine(
          (v) => v.replace(/\D/g, '').length >= 8,
          'Please enter a valid phone number.',
        ),
      orderType: z.enum(['Pickup', 'Delivery']),
      address: z.string().trim().max(300),
    })
    .superRefine((val, ctx) => {
      if (val.orderType === 'Delivery' && val.address.length < 10)
        ctx.addIssue({
          code: 'custom',
          path: ['address'],
          message: 'Please enter your full delivery address.',
        });
    }),
  voucher: z
    .union([z.string(), z.literal(false)])
    .optional()
    .default(false),
  note: z.string().trim().max(200).optional().default(''),
});
