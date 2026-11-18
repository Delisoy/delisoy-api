import type { CartItem, OrderType } from '../types/shop';
import type { Catalog } from '../db/catalog';

export const calculateSoyBeans = (total: number) => Math.floor(total / 3000);

export function cartTotals(
  items: CartItem[],
  voucher: string | false,
  catalog: Catalog,
  orderType: OrderType = 'Pickup',
) {
  const subtotal = items.reduce(
    (sum, item) => sum + item.unitPrice * item.quantity,
    0,
  );
  const selectedVoucher = voucher
    ? catalog.vouchers.find((e) => e.code === voucher)
    : undefined;
  const discount =
    selectedVoucher && subtotal >= selectedVoucher.minimum
      ? Math.min(subtotal, selectedVoucher.discount)
      : 0;
  const delivery =
    items.length && orderType === 'Delivery' ? catalog.cafe.deliveryFee : 0;
  return {
    subtotal,
    discount,
    packaging: 0,
    tax: 0,
    delivery,
    total: subtotal - discount + delivery,
  };
}
