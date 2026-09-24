import type { CartItem, OrderType, VoucherCode } from '../types/shop';
import { checkoutVouchers } from '../data/seed';

export const DELIVERY_FEE = 15000;
export const PACKAGING_FEE = 2000;
export const TAX_RATE = 0.1;

export const calculateSoyBeans = (total: number) => Math.floor(total / 3000);

export function cartTotals(
  items: CartItem[],
  voucher: VoucherCode | false,
  orderType: OrderType = 'Pickup',
) {
  const subtotal = items.reduce(
    (sum, item) => sum + item.unitPrice * item.quantity,
    0,
  );
  const selectedVoucher = voucher
    ? checkoutVouchers.find((e) => e.code === voucher)
    : undefined;
  const discount =
    selectedVoucher && subtotal >= selectedVoucher.minimum
      ? Math.min(subtotal, selectedVoucher.discount)
      : 0;
  const packaging = items.length ? PACKAGING_FEE : 0;
  const tax = Math.round((subtotal - discount + packaging) * TAX_RATE);
  const delivery = items.length && orderType === 'Delivery' ? DELIVERY_FEE : 0;
  return {
    subtotal,
    discount,
    packaging,
    tax,
    delivery,
    total: subtotal - discount + packaging + tax + delivery,
  };
}
