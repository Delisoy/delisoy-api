import { Router } from 'express';
import { checkoutVouchers } from '../data/seed';
import { voucherValidateSchema } from '../schemas/voucherValidate';
import { AppError } from '../lib/errors';

const r = Router();

r.get('/', (_req, res) => {
  res.json({ data: checkoutVouchers });
});

r.post('/validate', (req, res, next) => {
  const parsed = voucherValidateSchema.safeParse(req.body);
  if (!parsed.success)
    return next(
      new AppError(
        'VALIDATION_ERROR',
        400,
        'Please check voucher input.',
        parsed.error.issues,
      ),
    );
  const { code, subtotal } = parsed.data;
  const voucher = checkoutVouchers.find((v) => v.code === code);
  if (!voucher)
    return next(new AppError('VOUCHER_INVALID', 422, 'Voucher not found.'));
  if (subtotal < voucher.minimum) {
    return res.json({
      data: {
        valid: false,
        discount: 0,
        reason: `Minimum Rp${voucher.minimum.toLocaleString('id-ID')}.`,
      },
    });
  }
  res.json({
    data: { valid: true, discount: voucher.discount, minimum: voucher.minimum },
  });
});

export default r;
