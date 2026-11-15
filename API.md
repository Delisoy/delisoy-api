# Delisoy API — Backend Spec (Express)

> Integrasi bazar terbaru: lihat `../INTEGRATION.md`. Login wajib melalui `/api/auth/register`, `/api/auth/login`, `/api/auth/me`, `/api/auth/logout`. Checkout memerlukan UUID `requestKey`, contact Pickup, dan Origin allowlist. Route baru: `GET /api/event`, `PUT /api/admin/event`, `POST /api/admin/orders` (POS), `PATCH /api/admin/orders/:id/payment` dengan `{method:"QRIS"|"Cash"}`, `GET /api/admin/audit`. Status Cancelled memerlukan cancellationReason. Contoh delivery dan scope tanpa auth di bawah merupakan spesifikasi historis, bukan kontrak checkout terbaru.

Backend pengganti mock frontend. Frontend saat ini memakai
`src/data/mock/*` + `src/lib/cart.ts` + `src/lib/customization.ts`.
Backend Express harus menjadi source of truth untuk katalog, harga,
voucher, order, dan loyalty.

> Scope: tanpa auth, tanpa payment, tanpa Firebase.
> Semua harga Rupiah integer (contoh `18000` = Rp18.000).

## 1. Konvensi

```
Base URL (dev): http://localhost:3001/api
Content-Type: application/json
```

Error format tunggal:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Please check your request and try again.",
    "details": []
  }
}
```

`code` yang dipakai:

| Code               | HTTP | Kapan                                                            |
| ------------------ | ---- | ---------------------------------------------------------------- |
| `VALIDATION_ERROR` | 400  | Zod/body tidak valid, seleksi item invalid                       |
| `NOT_FOUND`        | 404  | Produk/order/reward tidak ada                                    |
| `VOUCHER_INVALID`  | 422  | Voucher tidak dikenal / minimum tidak terpenuhi                  |
| `EMPTY_BAG`        | 422  | `POST /orders` dengan items kosong                               |
| `CONFLICT`         | 409  | Transisi status order ilegal                                     |
| `INTERNAL_ERROR`   | 500  | Kesalahan server tak terduga; detail teknis hanya dicatat di log |

Enum — harus sama persis dengan `src/types/shop.ts`:

```ts
Category = 'Soy Milk' | 'Soy Tea' | 'Soy Pudding' | 'Tang Yuan' | 'Toppings';
OrderType = 'Pickup' | 'Delivery';
OrderStatus = 'Confirmed' | 'Preparing' | 'Ready' | 'Completed';
VoucherCode = 'WELCOME10' | 'SOYDAY5';
Temperature = 'Cold' | 'Warm';
SelectionKind = 'product' | 'bowl';
```

## 2. Model

```ts
Choice { id: string; name: string; description: string; price: number; image?: string; badge?: string }
Product {
  id: string; name: string; shortName: string; description: string;
  category: Category; price: number; image?: string; badge?: string; tag?: string;
  customization: { temperature?: Temperature; defaultBase?: string; bases: Choice[]; toppings: Choice[] }
}
Selection {
  kind: SelectionKind;
  baseId?: string; brothId?: string;
  temperature?: Temperature; sweetness?: number;
  toppings: string[]; note: string
}
CartItem {
  id: string; productId: string; name: string; image?: string;
  summary: string; unitPrice: number; quantity: number; selection: Selection
}
CostBreakdown { subtotal: number; discount: number; packaging: number; tax: number; delivery: number; total: number }
Order {
  id: string;            // "DL-XXXX"
  queue: string;         // "A012"
  date: string;          // ISO 8601, server-generated
  status: OrderStatus; type: OrderType;
  items: CartItem[]; total: number;
  contact: string; address?: string; note?: string;
  costs: CostBreakdown; rewardBeans: number; rewardsGranted: boolean
}
```

## 3. Aturan bisnis (wajib diimplementasi ulang di server)

Disalin dari implementasi frontend agar harga otoritatif di server.

### 3.1 Soy Beans — `src/lib/cart.ts:4`

```ts
rewardBeans = Math.floor(total / 3000);
```

### 3.2 Cart totals — `src/lib/cart.ts:10-37`

```ts
subtotal = sum(item.unitPrice * item.quantity);
voucher = checkoutVouchers.find(code); // jika voucher === false → tidak ada
discount =
  voucher && subtotal >= voucher.minimum
    ? Math.min(subtotal, voucher.discount)
    : 0;
packaging = items.length ? 2000 : 0;
tax = Math.round((subtotal - discount + packaging) * 0.1);
delivery = items.length && orderType === 'Delivery' ? 15000 : 0;
total = subtotal - discount + packaging + tax + delivery;
```

Voucher seed (`src/data/mock/cafe.ts`):

| code        | discount | minimum |
| ----------- | -------- | ------- |
| `WELCOME10` | 10000    | 0       |
| `SOYDAY5`   | 5000     | 30000   |

`SOYLOVE` hanya in-store, tidak valid untuk cart/quote/orders.

### 3.3 Validasi item — `src/lib/customization.ts`

- `quantity` integer 1–99.
- `kind === 'bowl'` hanya untuk `productId === 'custom-bowl'`; selain itu `productId` harus ada di katalog.
- Bowl wajib `baseId` (dari `bowlBases`) + `brothId` (dari `broths`) valid. Maks 4 toppings (`MAX_BOWL_TOPPINGS`), tanpa duplikat, semua harus ada di `toppings`.
- Produk wajib `baseId` valid jika `customization.bases` tidak kosong; jika kosong maka `baseId` harus `undefined`. `brothId` untuk produk harus `undefined`.
- Topping produk harus subset `product.customization.toppings`, tanpa duplikat.
- Jika customizable (bowl atau `customization.temperature` ada): `temperature` wajib `Cold|Warm` dan `sweetness` wajib salah satu `[0,25,50,75,100]`. Jika tidak customizable: keduanya harus `undefined`.
- `note` maks 200 char, di-trim server.
- Server menghitung `unitPrice` dan `summary`, frontend tidak dipercaya:
  - bowl: `base.price + broth.price + sum(topping.price)`
  - produk: `product.price + (base?.price ?? 0) + sum(topping.price)`
  - `summary = [base?.name, broth?.name, temperature, "{sweetness}% sweetness", ...toppingNames, note].filter(Boolean).join(" · ") || product.description`
  - `toppings` dinormalisasi terurut (`sort()`).

### 3.4 Validasi checkout — `src/schemas/checkout.ts`

```ts
name: trim, min 2, max 80
phone: trim, regex /^\+?[\d\s()-]{8,20}$/ dan min 8 digit numerik
orderType: 'Pickup' | 'Delivery'
address: trim, max 300; jika Delivery wajib min 10 char
```

### 3.5 Order baru — `src/stores/order-demo-store.ts:37-58`

- Tolak jika items kosong (`EMPTY_BAG`).
- `id = "DL-" + 8 char upper alnum`, `queue` berurutan (`A011`, `A012`, …).
- `date` = waktu server (ISO).
- `status = 'Confirmed'`, `total = costs.total`, `rewardBeans = floor(total/3000)`, `rewardsGranted = false`.
- `contact = "{name} · {phone}"`, `address` hanya untuk Delivery, `note` maks 200 char.

### 3.6 Advance status (demo)

`Confirmed → Preparing → Ready → Completed`. Saat mencapai `Completed` dan `rewardsGranted === false`: set `rewardsGranted = true`, tambahkan `rewardBeans` ke beans user dan +1 stamp.

## 4. Endpoint

### P0 — MVP (pengganti mock Menu/Product/Build/Cart/Checkout/Orders)

#### `GET /categories`

Dipakai Menu chips. Seed dari `src/data/mock/products.ts:5-11`.

Response:

```json
{ "data": ["Soy Milk", "Soy Tea", "Soy Pudding", "Tang Yuan", "Toppings"] }
```

#### `GET /products?q=&category=`

Dipakai Menu grid + Home signature. Query: `q` (search `name + description`, case-insensitive), `category` (default `All`).

Response:

```json
{
  "data": [
    {
      "id": "jasmine-soy-tea",
      "name": "Jasmine Soy Milk Tea",
      "shortName": "Jasmine Soy Tea",
      "description": "Fragrant tea blended with silky soy",
      "category": "Soy Tea",
      "price": 25000,
      "image": "/images/products/jasmine-soy-tea.png",
      "badge": "Staff Pick",
      "tag": "Floral Tea",
      "customization": {
        "temperature": "Cold",
        "defaultBase": "jasmine",
        "bases": [],
        "toppings": []
      }
    }
  ],
  "meta": { "total": 1 }
}
```

#### `GET /products/:id`

Dipakai `/product/[id]`. Return 1 `Product` penuh termasuk `customization`. `custom-bowl` → 404 (bowl hanya lewat `/customization/options` + `/build`).

Error: `{ "error": { "code": "NOT_FOUND", "message": "The requested resource could not be found.", "details": [] } }`

#### `GET /customization/options`

Dipakai Build Your Bowl. Seed dari `products.ts:122-235`.

```json
{
  "data": {
    "bowlBases": [],
    "broths": [],
    "toppings": [],
    "productToppings": [],
    "sweetnessOptions": [0, 25, 50, 75, 100],
    "maxBowlToppings": 4
  }
}
```

#### `POST /cart/validate-item`

Menggantikan `createCartItem` di client. Dipakai product card + customization sheet.

Request:

```json
{
  "productId": "jasmine-soy-tea",
  "quantity": 1,
  "selection": {
    "kind": "product",
    "baseId": "jasmine",
    "temperature": "Cold",
    "sweetness": 50,
    "toppings": ["mini"],
    "note": ""
  }
}
```

Response 200:

```json
{
  "data": {
    "name": "Jasmine Soy Milk Tea",
    "image": "/images/products/jasmine-soy-tea.png",
    "unitPrice": 30000,
    "summary": "Jasmine Floral Soy · Cold · 50% sweetness · Mini Tang Yuan",
    "selection": {
      "kind": "product",
      "baseId": "jasmine",
      "temperature": "Cold",
      "sweetness": 50,
      "toppings": ["mini"],
      "note": ""
    }
  }
}
```

Response 400: `{ "error": { "code": "VALIDATION_ERROR", "message": "Please check your request and try again.", "details": [] } }`

#### `POST /cart/quote`

Menggantikan `cartTotals` di client. Dipakai Cart + Checkout summary. Server harus re-validasi tiap item dan re-hitung `unitPrice`.

Request:

```json
{
  "items": [
    {
      "productId": "jasmine-soy-tea",
      "quantity": 1,
      "selection": {
        "kind": "product",
        "baseId": "jasmine",
        "temperature": "Cold",
        "sweetness": 50,
        "toppings": ["mini"],
        "note": ""
      }
    }
  ],
  "voucher": "SOYDAY5",
  "orderType": "Pickup"
}
```

`voucher` boleh `false` atau tidak dikirim (= tanpa voucher).

Response:

```json
{
  "data": {
    "items": [
      {
        "productId": "jasmine-soy-tea",
        "name": "Jasmine Soy Milk Tea",
        "unitPrice": 30000,
        "quantity": 1,
        "summary": "...",
        "selection": {}
      }
    ],
    "costs": {
      "subtotal": 30000,
      "discount": 5000,
      "packaging": 2000,
      "tax": 2700,
      "delivery": 0,
      "total": 29700
    },
    "activeVoucher": { "code": "SOYDAY5", "discount": 5000 }
  }
}
```

#### `POST /orders`

Menggantikan `placeOrder`. Dipakai Checkout Place Order.

Request:

```json
{
  "items": [{ "productId": "jasmine-soy-tea", "quantity": 1, "selection": {} }],
  "contact": {
    "name": "Lin Tan",
    "phone": "081234567890",
    "address": "",
    "orderType": "Pickup"
  },
  "voucher": false,
  "note": ""
}
```

Response 201: `{ "data": { "id": "DL-1043", "queue": "A013", "date": "2026-09-19T10:00:00.000Z", "status": "Confirmed", "type": "Pickup", "items": [], "costs": {}, "total": 29700, "contact": "Lin Tan · 081234567890", "rewardBeans": 9, "rewardsGranted": false } }`

#### `GET /orders?status=`

Dipakai `/orders`. Urutan terbaru dulu. `status` opsional, salah satu `OrderStatus`.

```json
{
  "data": [
    {
      "id": "DL-1042",
      "queue": "A012",
      "status": "Preparing",
      "type": "Pickup",
      "total": 0,
      "date": ""
    }
  ],
  "meta": { "total": 1 }
}
```

#### `GET /orders/:id`

Dipakai `/orders/[id]` + tracking. Return 1 `Order` penuh. 404 jika tidak ada.

#### `GET /cafe`

Dipakai Checkout + Profile Help. Seed `src/data/mock/cafe.ts:1-8`.

```json
{
  "data": {
    "name": "ION Orchard Teahouse",
    "shortName": "ION Orchard",
    "address": "2 Orchard Turn, #B4-38, Singapore",
    "hours": "10:00–22:00 daily",
    "pickupTime": "10–15 mins",
    "deliveryTime": "35–45 mins",
    "deliveryFee": 15000
  }
}
```

#### `GET /promotions`

Dipakai Home hero + seasonal. Seed `cafe.ts:66-76`.

```json
{
  "data": {
    "hero": {
      "title": "FRESH SOY, MADE DAILY",
      "subtitle": "Soft comfort, fresh soy, and warm little moments.",
      "image": "/images/banners/soy-dessert-banner.png"
    },
    "seasonal": {
      "title": "Jasmine Soy Series",
      "subtitle": "Tea meets freshly pressed soy, softly."
    }
  }
}
```

### P1 — Loyalty & voucher (Rewards/Club + VoucherPicker)

#### `GET /loyalty/summary`

```json
{
  "data": {
    "beans": 120,
    "target": 150,
    "stamps": 6,
    "stampTarget": 10,
    "tier": "Silken Tier"
  }
}
```

Nanti `beans`/`stamps` dihitung dari order `Completed`.

#### `GET /rewards`

Seed `cafe.ts:17-32`.

```json
{
  "data": [
    {
      "id": "pudding",
      "title": "A little silken comfort",
      "description": "One complimentary Classic Soy Pudding",
      "beans": 150,
      "image": "/images/products/soy-pudding.png"
    }
  ]
}
```

#### `GET /vouchers`

```json
{
  "data": [
    {
      "code": "WELCOME10",
      "title": "A warm welcome",
      "description": "Rp10.000 off your order. One voucher per order.",
      "discount": 10000,
      "minimum": 0
    }
  ]
}
```

#### `POST /vouchers/validate`

Request `{ "code": "SOYDAY5", "subtotal": 30000 }` → Response `{ "data": { "valid": true, "discount": 5000, "minimum": 30000 } }`. Jika minimum tidak terpenuhi → `{ "data": { "valid": false, "discount": 0, "reason": "Minimum Rp30.000." } }` atau 422 `VOUCHER_INVALID` untuk code asing.

#### `PATCH /orders/:id/status`

Khusus demo/admin. Request `{ "action": "advance" }` (atau `{ "status": "Preparing" }` — pilih satu, jangan dua-duanya). Response 1 `Order` terbaru + efek beans/stamps sesuai §3.6.

### P2 — Nanti (jangan implementasi sekarang kecuali diminta)

- `GET /me`, `PATCH /me` — profil statis `Lin Tan`.
- `GET/POST /favorites` — sekarang Zustand local.
- `POST /rewards/:id/redeem` — sekarang hanya dialog in-store.
- `GET /health` — `{ "data": { "ok": true } }`.

## 5. Seed data acuan

- `src/data/mock/products.ts` — `categories`, `products` (8), `pairings` (2), `bowlBases` (3), `broths` (4), `toppings` (6), `productToppings` (5), `sweetnessOptions`.
- `src/data/mock/cafe.ts` — `cafe`, `profile`, `club {beans:120, target:150, stamps:6, stampTarget:10}`, `rewards` (2), `checkoutVouchers` (2), `vouchers` (+`SOYLOVE`), `promotions`.
- `src/data/mock/orders.ts` — 2 order contoh (`DL-1042 Preparing`, `DL-1036 Completed`).
- Gambar tetap diserve frontend dari `public/images/` — backend hanya mengembalikan path string seperti `/images/products/classic-soy-milk.png`.

## 6. Struktur Express yang diminta

```
src/
  app.ts            # express(), json(), /api router, error middleware
  routes/           # categories, products, customization, cart, orders, cafe, promotions, loyalty, rewards, vouchers
  schemas/          # Zod: selection, cart-item, quote, create-order, voucher-validate
  lib/pricing.ts    # cartTotals + calculateSoyBeans (port dari src/lib/cart.ts)
  lib/customization.ts # createCartItem + MAX_BOWL_TOPPINGS (port dari src/lib/customization.ts)
  data/seed.ts      # port dari src/data/mock/*
openapi.yaml (atau API.md ini sebagai lampiran)
```

Script minimal: `pnpm run dev` (tsx/watch), `pnpm run build` + `pnpm start`.

## 7. Prompt tempel ke opencode backend

> Buatkan backend Express + TypeScript + Zod untuk Delisoy sesuai API.md ini.
> Base `/api`. Seed dari §5. Implementasikan P0 dulu (§4), lalu P1.
> Harga integer IDR. Validasi item persis §3.3, biaya persis §3.2, checkout persis §3.4, order baru persis §3.5.
> Error format `{error:{code,message,details}}`. Sertakan `openapi.yaml`, `pnpm run dev/build`, dan test smoke untuk `POST /cart/quote` + `POST /orders`.
> Jangan tambahkan auth/payment.

# Pembaruan PostgreSQL dan akses admin/user

Panduan setup terbaru: [DATABASE.md](DATABASE.md). PostgreSQL wajib; data tidak lagi disimpan dalam memori.

**Perubahan keamanan:** pesanan dan loyalty memerlukan autentikasi. Daftar/detail pesanan user dibatasi pemilik. Perubahan status hanya pada `/api/admin/orders/:id/status`; route user lama dihapus. Semua route `/api/admin` memerlukan peran admin. Middleware login belum terhubung: endpoint terlindungi mengembalikan 401, bukan akses anonim. Informasi akses anonim pada contoh lama di bawah sudah tidak berlaku.

Daftar pesanan menerima `limit` (1–100, default 20), `offset` (0–100000, default 0), dan `status`. Respons `meta` memuat total, limit, offset. Konflik transaksi dapat menghasilkan 409. Kesalahan akses: 401 tanpa identitas, 403 bukan admin, 404 untuk pesanan bukan milik user.

Admin produk: `GET/POST /api/admin/products`, `PUT/DELETE /api/admin/products/:id`. DELETE menonaktifkan produk. Admin pesanan: `GET /api/admin/orders`, `GET /api/admin/orders/:id`, `PATCH /api/admin/orders/:id/status`.
