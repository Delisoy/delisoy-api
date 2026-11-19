import type { CartItem, OrderType } from '../types/shop';
import type { Catalog } from '../db/catalog';

// By default the menu price is the final price. Staff can switch on packaging and tax in
// admin (Event & sales); the values are stored in the event settings.
export const DEFAULT_PACKAGING_FEE = 0;
export const DEFAULT_TAX_PERCENT = 0;

export function orderFees(catalog: Catalog) {
  return {
    packaging: catalog.event?.packagingFee ?? DEFAULT_PACKAGING_FEE,
    taxPercent: catalog.event?.taxPercent ?? DEFAULT_TAX_PERCENT,
  };
}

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
  const fees = orderFees(catalog);
  const packaging = items.length ? fees.packaging : 0;
  const tax = Math.round(((subtotal - discount + packaging) * fees.taxPercent) / 100);
  const delivery =
    items.length && orderType === 'Delivery' ? catalog.cafe.deliveryFee : 0;
  return {
    subtotal,
    discount,
    packaging,
    tax,
    delivery,
    total: subtotal - discount + packaging + tax + delivery,
  };
}
