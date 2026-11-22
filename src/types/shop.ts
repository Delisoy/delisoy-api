export type Category =
  'Soy Drinks' | 'Soy Desserts' | 'Soy Milk' | 'Soy Tea' | 'Soy Pudding' | 'Tang Yuan' | 'Toppings';

export interface Choice {
  id: string;
  name: string;
  description: string;
  price: number;
  image?: string;
  badge?: string;
  portion?: string;
}

export type FillingGroup = { label: string; requiredTotal: number; choices: Choice[]; mode?: 'custom' | 'fixed' };
export type FillingSelection = { id: string; quantity: number }[];
export type IceLevel = 'No ice' | 'Less ice' | 'Regular ice' | 'Extra ice';

export interface Product {
  id: string;
  name: string;
  shortName: string;
  description: string;
  category: Category;
  price: number;
  image?: string;
  badge?: string;
  tag?: string;
  available?: boolean;
  imageAlt?: string;
  sugarLevels?: number[];
  defaultSugar?: number | null;
  temperatures?: ('Cold' | 'Warm')[];
  iceLevels?: IceLevel[];
  defaultIce?: IceLevel | null;
  maxToppings?: number;
  customization: {
    temperature?: 'Cold' | 'Warm';
    defaultBase?: string;
    bases: Choice[];
    broths?: Choice[];
    defaultBrothId?: string;
    includedFillings?: FillingGroup;
    toppings: Choice[];
  };
}

export interface Selection {
  kind: 'product' | 'bowl';
  baseId?: string;
  brothId?: string;
  fillings?: FillingSelection;
  unassignedFillings?: number;
  temperature?: 'Cold' | 'Warm';
  sweetness?: number;
  ice?: IceLevel;
  toppings: string[];
  note: string;
}

export type CartDraft = Omit<CartItem, 'id'>;

export interface CartItem {
  id: string;
  productId: string;
  name: string;
  image?: string;
  summary: string;
  unitPrice: number;
  quantity: number;
  selection: Selection;
}

export interface CostBreakdown {
  subtotal: number;
  discount: number;
  packaging: number;
  tax: number;
  delivery: number;
  total: number;
}

export type OrderType = 'Pickup' | 'Delivery';
export type VoucherCode = 'WELCOME10' | 'SOYDAY5';
export type OrderStatus = 'AwaitingVerification' | 'Confirmed' | 'Preparing' | 'Ready' | 'Completed' | 'Cancelled';

export interface Order {
  id: string;
  queue: string;
  date: string;
  status: OrderStatus;
  type: OrderType;
  source: 'Preorder' | 'App_Onsite' | 'Cashier';
  payment: 'Unpaid' | 'Paid';
  method: 'QRIS' | 'Cash';
  /** Set while a customer's payment screenshot waits for staff. */
  paymentProof?: { uploadedAt: string };
  /** Why staff rejected the last screenshot. */
  paymentNote?: string;
  cancellationReason?: string;
  statusBeforeCancellation?: 'AwaitingVerification' | 'Confirmed' | 'Preparing' | 'Ready';
  purchasedAt: string;
  items: CartItem[];
  total: number;
  contact: string;
  customer?: { name: string; phone: string };
  address?: string;
  note?: string;
  costs: CostBreakdown;
  rewardBeans: number;
  rewardsGranted: boolean;
}
