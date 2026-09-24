import type { Category, Choice, Product } from '../types/shop';

const image = (name: string) => `/images/products/${name}.png`;

export const categories: Category[] = [
  'Soy Milk',
  'Soy Tea',
  'Soy Pudding',
  'Tang Yuan',
  'Toppings',
];

const catalog: Omit<Product, 'customization'>[] = [
  {
    id: 'classic-soy-milk',
    name: 'Classic Soy Milk',
    shortName: 'Classic Soy Milk',
    description: 'Fresh, smooth & naturally comforting',
    category: 'Soy Milk',
    price: 18000,
    image: image('classic-soy-milk'),
    badge: 'Best Seller',
    tag: 'Plant-Based',
  },
  {
    id: 'jasmine-soy-tea',
    name: 'Jasmine Soy Milk Tea',
    shortName: 'Jasmine Soy Tea',
    description: 'Fragrant tea blended with silky soy',
    category: 'Soy Tea',
    price: 25000,
    image: image('jasmine-soy-tea'),
    badge: 'Staff Pick',
    tag: 'Floral Tea',
  },
  {
    id: 'brown-sugar-pudding',
    name: 'Brown Sugar Soy Pudding',
    shortName: 'Brown Sugar Pudding',
    description: 'Silky soy pudding with warm dark syrup',
    category: 'Soy Pudding',
    price: 25000,
    image: image('soy-pudding'),
    badge: 'Popular',
    tag: 'Silken Sweet',
  },
  {
    id: 'tang-yuan-soy-bowl',
    name: 'Tang Yuan Soy Bowl',
    shortName: 'Tang Yuan Soy Bowl',
    description: 'Handmade rice balls in fresh soy milk',
    category: 'Tang Yuan',
    price: 28000,
    image: image('mini-tang-yuan'),
    badge: 'Signature',
    tag: 'Warm Comfort',
  },
  {
    id: 'matcha-soy-milk',
    name: 'Matcha Soy Milk',
    shortName: 'Matcha Soy Milk',
    description: 'Ceremonial Uji matcha meets rich soy',
    category: 'Soy Milk',
    price: 28000,
    badge: 'New',
    tag: 'Uji Matcha',
  },
  {
    id: 'roasted-tea-soy',
    name: 'Roasted Tea Soy',
    shortName: 'Roasted Tea Soy',
    description: 'Toasted hojicha infusion with soy',
    category: 'Soy Tea',
    price: 26000,
    tag: 'Slow Roasted',
  },
  {
    id: 'classic-tang-yuan',
    name: 'Classic Tang Yuan',
    shortName: 'Classic Tang Yuan',
    description: 'Chewy dumplings in ginger soy broth',
    category: 'Tang Yuan',
    price: 28000,
    image: image('mini-tang-yuan'),
    tag: 'Handcrafted',
  },
  {
    id: 'black-sesame-tang-yuan',
    name: 'Black Sesame Tang Yuan',
    shortName: 'Black Sesame Tang Yuan',
    description: 'Rich black sesame filled dumplings',
    category: 'Tang Yuan',
    price: 32000,
    image: image('black-sesame-tang-yuan'),
    badge: 'Must Try',
    tag: 'Nutty & Warm',
  },
];

const pairingCatalog: Omit<Product, 'customization'>[] = [
  {
    id: 'sesame-mochi',
    name: 'Sesame Mochi Tang Yuan',
    shortName: 'Sesame Mochi Tang Yuan',
    description: 'Warm · Rich Black Sesame',
    category: 'Toppings',
    price: 12000,
    image: image('sesame-mochi-tang-yuan'),
    badge: 'Fresh Made',
  },
  {
    id: 'kinako-dust',
    name: 'Extra Kinako Dust',
    shortName: 'Extra Kinako Dust',
    description: 'Slow-roasted Hokkaido soybean',
    category: 'Toppings',
    price: 6000,
    image: image('kinako-dust'),
    badge: 'Side Topping',
  },
];

export const bowlBases: Choice[] = [
  {
    id: 'pudding',
    name: 'Silken Soy Pudding',
    description: 'Freshly set warm soy curd with a delicate finish',
    price: 25000,
    image: image('soy-pudding'),
    badge: 'Signature',
  },
  {
    id: 'tang-yuan',
    name: 'Handmade Tang Yuan',
    description: '3 glutinous dumplings filled with black sesame',
    price: 29000,
    image: image('black-sesame-tang-yuan'),
  },
  {
    id: 'duo',
    name: 'Duo Harmony',
    description: 'Silken curd topped with 2 sweet Tang Yuan',
    price: 31000,
    image: image('mini-tang-yuan'),
    badge: 'Popular',
  },
];

export const broths: Choice[] = [
  {
    id: 'classic',
    name: 'Classic Pure Soy Broth',
    description: 'Organic steamed soy milk, delicately sweet',
    price: 0,
  },
  {
    id: 'jasmine',
    name: 'Jasmine Floral Soy',
    description: 'Steeped with whole night-blooming jasmine',
    price: 3000,
    badge: 'Teahouse Blend',
  },
  {
    id: 'hojicha',
    name: 'Roasted Hojicha Soy',
    description: 'Smoky toasted Kyoto green tea infusion',
    price: 3000,
  },
  {
    id: 'ginger',
    name: 'Ginger Brown Sugar',
    description: 'Warming crushed bentong ginger',
    price: 2000,
  },
];

export const toppings: Choice[] = [
  {
    id: 'mini',
    name: 'Mini Tang Yuan',
    description: 'Glutinous mochi rice pearls in jasmine syrup',
    price: 5000,
    image: image('mini-tang-yuan'),
  },
  {
    id: 'azuki',
    name: 'Azuki Red Bean',
    description: 'Slow-simmered sweet red beans',
    price: 4000,
    image: image('azuki-red-bean'),
  },
  {
    id: 'grass',
    name: 'Slow Grass Jelly',
    description: 'Cooling herbal jelly with mild aroma',
    price: 4000,
    image: image('grass-jelly'),
  },
  {
    id: 'osmanthus',
    name: 'Osmanthus Syrup',
    description: 'A delicate golden floral sweetness',
    price: 3000,
  },
  {
    id: 'peanut',
    name: 'Peanut Crumble',
    description: 'Nutty aromatic crunch on top',
    price: 3000,
    image: image('peanut-crumble'),
  },
  {
    id: 'sesame',
    name: 'Sesame Pearls',
    description: 'Chewy black sesame pearls',
    price: 5000,
    image: image('sesame-pearls'),
  },
];

const productToppings: Choice[] = [
  {
    ...toppings[0],
    name: 'Silken Tang Yuan (3 pcs)',
    price: 6000,
    badge: 'Chef Pick',
  },
  {
    id: 'silky',
    name: 'Silky Soy Pudding',
    description: 'Velvety melt-in-mouth soy bean curd',
    price: 5000,
    image: image('soy-pudding'),
  },
  { ...toppings[1], name: 'Organic Red Bean' },
  { ...toppings[2], name: 'Handcrafted Grass Jelly' },
  { ...toppings[4], name: 'Toasted Sesame Crumble' },
];
export { productToppings };

export const sweetnessOptions = [0, 25, 50, 75, 100];

function configure(product: Omit<Product, 'customization'>): Product {
  const dessert =
    product.category === 'Soy Pudding' || product.category === 'Tang Yuan';
  const defaultBase =
    product.category === 'Soy Tea'
      ? product.id === 'roasted-tea-soy'
        ? 'hojicha'
        : 'jasmine'
      : dessert
        ? 'classic'
        : undefined;
  return {
    ...product,
    customization: {
      temperature:
        product.category === 'Toppings' ? undefined : dessert ? 'Warm' : 'Cold',
      defaultBase,
      bases:
        product.category === 'Soy Tea'
          ? broths
              .slice(0, 3)
              .map((c) => ({ ...c, price: c.id === defaultBase ? 0 : c.price }))
          : dessert
            ? broths
            : [],
      toppings:
        product.category === 'Toppings'
          ? []
          : productToppings.filter(
              (c) => product.category !== 'Soy Pudding' || c.id !== 'silky',
            ),
    },
  };
}

export const products = catalog.map(configure);
export const pairings = pairingCatalog.map(configure);
export const allProducts = [...products, ...pairings];

// cafe seed
export const cafe = {
  name: 'ION Orchard Teahouse',
  shortName: 'ION Orchard',
  address: '2 Orchard Turn, #B4-38, Singapore',
  hours: '10:00–22:00 daily',
  pickupTime: '10–15 mins',
  deliveryTime: '35–45 mins',
  deliveryFee: 15000,
};

export const club = {
  beans: 120,
  target: 150,
  stamps: 6,
  stampTarget: 10,
  tier: 'Silken Tier',
};

export const rewards = [
  {
    id: 'pudding',
    title: 'A little silken comfort',
    description: 'One complimentary Classic Soy Pudding',
    beans: 150,
    image: '/images/products/soy-pudding.png',
  },
  {
    id: 'soy',
    title: 'Your everyday ritual',
    description: 'One complimentary Classic Soy Milk',
    beans: 100,
    image: '/images/products/classic-soy-milk.png',
  },
];

export const checkoutVouchers = [
  {
    code: 'WELCOME10' as const,
    title: 'A warm welcome',
    description: 'Rp10.000 off your order. One voucher per order.',
    discount: 10000,
    minimum: 0,
  },
  {
    code: 'SOYDAY5' as const,
    title: 'A little weekday treat',
    description: 'Rp5.000 off orders from Rp30.000.',
    discount: 5000,
    minimum: 30000,
  },
];

export const vouchers = [
  ...checkoutVouchers,
  {
    code: 'SOYLOVE' as const,
    title: 'A little extra joy',
    description:
      'A complimentary topping on your next café visit. In-store only.',
    discount: 0,
    minimum: 0,
  },
];

export const promotions = {
  hero: {
    title: 'FRESH SOY, MADE DAILY',
    subtitle: 'Soft comfort, fresh soy, and warm little moments.',
    image: '/images/banners/soy-dessert-banner.png',
  },
  seasonal: {
    title: 'Jasmine Soy Series',
    subtitle: 'Tea meets freshly pressed soy, softly.',
  },
};
