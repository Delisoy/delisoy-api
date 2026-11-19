import type { Pool, PoolClient } from 'pg';
import { pool } from './pool';
import type { Choice, Product } from '../types/shop';
import type { cafe, promotions, rewards } from '../data/seed';

export interface Catalog {
  products: Product[];
  categories: string[];
  customization: {
    bowlBases: Choice[];
    broths: Choice[];
    toppings: Choice[];
    productToppings: Choice[];
    sweetnessOptions: number[];
  };
  cafe: typeof cafe;
  promotions: typeof promotions;
  rewards: typeof rewards;
  loyaltyRules: { target: number; stampTarget: number; tier: string };
  event?: { name: string; location: string; date: string; pickup: string; deadline: string; period: string; paymentDeadline?: string; qrisImage?: string; merchantName?: string; packagingFee?: number; taxPercent?: number };
  vouchers: {
    code: string;
    title: string;
    description: string;
    discount: number;
    minimum: number;
  }[];
}

export const productJson = `jsonb_strip_nulls(jsonb_build_object(
  'id', p.id, 'name', p.name, 'shortName', p.short_name,
  'description', p.description, 'category', p.category, 'price', p.price,
  'image', p.image, 'badge', p.badge, 'tag', p.tag, 'available', p.available, 'customization', p.customization)) || p.options`;

export async function loadCatalog(
  db: Pool | PoolClient = pool,
): Promise<Catalog> {
  // One statement gives every calculation the same database snapshot.
  const { rows } = await db.query(`SELECT
    COALESCE((SELECT jsonb_agg(${productJson} ORDER BY p.position, p.id) FROM products p WHERE active), '[]') AS products,
    COALESCE((SELECT jsonb_agg(name ORDER BY position, name) FROM categories), '[]') AS categories,
    (SELECT jsonb_object_agg(key, value) FROM settings) AS settings,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('code', code, 'title', title, 'description', description,
      'discount', discount, 'minimum', minimum) ORDER BY code) FROM vouchers WHERE active), '[]') AS vouchers`);
  const row = rows[0];
  const settings = row.settings ?? {};
  for (const key of [
    'customization',
    'cafe',
    'promotions',
    'rewards',
    'loyaltyRules',
  ]) {
    if (settings[key] === undefined)
      throw new Error('Database seed missing required configuration.');
  }
  return {
    products: row.products,
    categories: row.categories,
    vouchers: row.vouchers,
    customization: settings.customization,
    cafe: settings.cafe,
    promotions: settings.promotions,
    rewards: settings.rewards,
    loyaltyRules: settings.loyaltyRules,
    event: settings.event,
  };
}
