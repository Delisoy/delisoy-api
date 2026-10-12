import { randomUUID } from 'node:crypto';
import type { Catalog } from '../db/catalog';
import type { CartItemInput } from '../schemas/cartItem';
import type { OrderType } from '../types/shop';
import { createCartItem } from './customization';
import { cartTotals } from './pricing';
import { AppError } from './errors';

export function quote(
  items: CartItemInput[],
  voucher: string | false,
  orderType: OrderType,
  catalog: Catalog,
) {
  if (voucher && !catalog.vouchers.some((v) => v.code === voucher))
    throw new AppError('VOUCHER_INVALID', 422);
  const enriched = items.map((item) => {
    try {
      return {
        id: randomUUID(),
        ...createCartItem(
          item.productId,
          item.selection,
          catalog,
          item.quantity,
        ),
      };
    } catch (error) {
      throw new AppError(
        'VALIDATION_ERROR',
        400,
        error instanceof Error ? error.message : undefined,
      );
    }
  });
  const costs = cartTotals(enriched, voucher, catalog, orderType);
  if (
    Object.values(costs).some(
      (value) =>
        !Number.isSafeInteger(value) || value < 0 || value > 2147483647,
    )
  )
    throw new AppError(
      'VALIDATION_ERROR',
      400,
      'Order amount exceeds supported limit.',
    );
  const active = catalog.vouchers.find(
    (v) => v.code === voucher && costs.subtotal >= v.minimum,
  );
  return {
    items: enriched,
    costs,
    activeVoucher: active
      ? { code: active.code, discount: active.discount }
      : undefined,
  };
}
