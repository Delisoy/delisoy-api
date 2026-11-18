import { z } from 'zod';

export const contactName = z.string().trim().min(2).max(80);
export const contactPhone = z.string().trim()
  .regex(/^\+?[\d\s()-]{8,20}$/)
  .refine((value) => value.replace(/\D/g, '').length >= 8);
export const contactEmail = z.string().trim().pipe(z.email().max(254));

export const accountContactSchema = z.object({
  name: contactName,
  phone: contactPhone,
  reminderEmail: contactEmail,
}).strict();
