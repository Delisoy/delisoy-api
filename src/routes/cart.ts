import { Router } from 'express';
import { validateItemSchema } from '../schemas/validateItem';
import { quoteSchema } from '../schemas/quote';
import { createCartItem } from '../lib/customization';
import { cartTotals } from '../lib/pricing';
import { allProducts, checkoutVouchers } from '../data/seed';
import { AppError } from '../lib/errors';

const r = Router();

r.post('/validate-item', (req, res, next) => {
  const parsed = validateItemSchema.safeParse(req.body);
  if (!parsed.success)
    return next(
      new AppError(
        'VALIDATION_ERROR',
        400,
        'Please check your selection.',
        parsed.error.issues,
      ),
    );
  const { productId, quantity, selection } = parsed.data;
  try {
    const draft = createCartItem(productId, selection, quantity);
    res.json({
      data: {
        name: draft.name,
        image: draft.image,
        unitPrice: draft.unitPrice,
        summary: draft.summary,
        selection: draft.selection,
      },
    });
  } catch (e: unknown) {
    const msg =
      e instanceof Error ? e.message : 'Please check your topping choices.';
    return next(new AppError('VALIDATION_ERROR', 400, msg));
  }
});

r.post('/quote', (req, res, next) => {
  const parsed = quoteSchema.safeParse(req.body);
  if (!parsed.success)
    return next(
      new AppError(
        'VALIDATION_ERROR',
        400,
        'Please check your cart.',
        parsed.error.issues,
      ),
    );
  const { items, voucher, orderType } = parsed.data;
  const rawVoucher: string | false | undefined = voucher as
    string | false | undefined;
  const voucherCode: string | false =
    rawVoucher === false || rawVoucher === undefined ? false : rawVoucher;
  if (
    typeof voucherCode === 'string' &&
    !['WELCOME10', 'SOYDAY5'].includes(voucherCode)
  ) {
    return next(new AppError('VOUCHER_INVALID', 422, 'Voucher not found.'));
  }

  try {
    const enriched = items.map((it, idx) => {
      const draft = createCartItem(it.productId, it.selection, it.quantity);
      // verify product exists enrichment
      const product =
        allProducts.find((p) => p.id === it.productId) ||
        (it.productId === 'custom-bowl'
          ? ({ name: draft.name, image: draft.image } as never)
          : null);
      return {
        productId: it.productId,
        name: draft.name,
        image: draft.image,
        unitPrice: draft.unitPrice,
        quantity: it.quantity,
        summary: draft.summary,
        selection: draft.selection,
        _cartItem: {
          id: `tmp-${idx}`,
          productId: it.productId,
          name: draft.name,
          image: draft.image,
          summary: draft.summary,
          unitPrice: draft.unitPrice,
          quantity: it.quantity,
          selection: draft.selection,
        },
      };
    });

    const cartItems = enriched.map((e) => e._cartItem);
    const costs = cartTotals(
      cartItems as never,
      voucherCode as never,
      orderType,
    );
    const activeVoucher = voucherCode
      ? checkoutVouchers.find(
          (v) => v.code === voucherCode && costs.subtotal >= v.minimum,
        )
      : undefined;
    res.json({
      data: {
        items: enriched.map(({ _cartItem, ...rest }) => ({
          productId: rest.productId,
          name: rest.name,
          image: rest.image,
          unitPrice: rest.unitPrice,
          quantity: rest.quantity,
          summary: rest.summary,
          selection: rest.selection,
        })),
        costs,
        activeVoucher: activeVoucher
          ? { code: activeVoucher.code, discount: activeVoucher.discount }
          : undefined,
      },
    });
  } catch (e: unknown) {
    const msg =
      e instanceof Error ? e.message : 'Please check your topping choices.';
    return next(new AppError('VALIDATION_ERROR', 400, msg));
  }
});

export default r;
