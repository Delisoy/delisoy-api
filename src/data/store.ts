import type { Order } from '../types/shop';
import { allProducts } from './seed';
import { createCartItem, defaultSelection } from '../lib/customization';
import { cartTotals } from '../lib/pricing';

function buildDemoOrders(): Order[] {
  const jasmine = allProducts.find((p) => p.id === 'jasmine-soy-tea')!;
  const pudding = allProducts.find((p) => p.id === 'brown-sugar-pudding')!;
  const demoCart = [
    { ...createCartItem(jasmine.id, { ...defaultSelection(jasmine), toppings: ['mini'] }), id: 'demo-jasmine' },
    { ...createCartItem('custom-bowl', { ...defaultSelection(), brothId: 'jasmine', toppings: ['mini', 'azuki'] }), id: 'demo-bowl' },
    { ...createCartItem(pudding.id, { ...defaultSelection(pudding), sweetness: 25 }), id: 'demo-pudding' },
  ];
  const preparing = [demoCart[0], demoCart[2]];
  const completed = [demoCart[2]];
  return [
    { id: 'DL-1042', queue: 'A012', date: new Date(Date.now() - 3600_000).toISOString(), status: 'Preparing', type: 'Pickup', items: preparing, costs: cartTotals(preparing, false), total: cartTotals(preparing, false).total, contact: 'Lin Tan · 081234567890', rewardBeans: 0, rewardsGranted: true },
    { id: 'DL-1036', queue: 'A006', date: new Date(Date.now() - 86400_000).toISOString(), status: 'Completed', type: 'Pickup', items: completed, costs: cartTotals(completed, false), total: cartTotals(completed, false).total, contact: 'Lin Tan · 081234567890', rewardBeans: 0, rewardsGranted: true },
  ];
}

export const orders: Order[] = buildDemoOrders();

// queue increments from max existing
let queueCounter = Math.max(...orders.map((o) => parseInt(o.queue.slice(1), 10)), 12);

export function nextQueue(): string {
  queueCounter += 1;
  return `A${String(queueCounter).padStart(3, '0')}`;
}

let orderSeq = 1042;
export function nextOrderId(): string {
  orderSeq += 1;
  // DL- + 4 digits? spec says DL-XXXX (8 char upper alnum) but demo uses DL-1042. Use DL- + 4 digits padded, unique.
  // To satisfy spec "8 char upper alnum" we generate DL- + 8 alnum, but keep queue separate. Use simple increment with prefix.
  // Generate 8-char alnum from seq to keep deterministic in tests.
  const raw = orderSeq.toString(36).toUpperCase().padStart(8, '0');
  return `DL-${raw}`;
}

// loyalty mutable
export const loyalty = { beans: 120, target: 150, stamps: 6, stampTarget: 10, tier: 'Silken Tier' };
