import { z } from 'zod';
import { cartItemInputSchema } from './cartItem';

export const whatsappPhone = z.string().trim().max(32)
  .regex(/^\+?[\d\s()-]+$/, 'Enter a valid Indonesian WhatsApp number.')
  .transform(value => {
    const digits = value.replace(/\D/g, '');
    return digits.startsWith('62') ? `0${digits.slice(2)}` : digits.startsWith('8') ? `0${digits}` : digits;
  }).pipe(z.string().regex(/^08\d{7,12}$/, 'Enter a valid Indonesian WhatsApp number.'));

export const createOrderSchema = z.object({
  requestKey: z.uuid(),
  items: z.array(cartItemInputSchema).max(50),
  contact: z
    .object({
      name: z.string().trim().min(2, 'Please enter your name.').max(80),
      phone: whatsappPhone,
       orderType: z.literal('Pickup').default('Pickup'),
       address: z.string().trim().max(300).default(''),
    })
    .superRefine((val, ctx) => {
      if (val.address.length > 300)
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
  method: z.literal('QRIS').optional(),
}).strict();

export const draftSchema = createOrderSchema.extend({ expectedTotal: z.number().int().positive().max(2147483647) });
