# Delisoy API

Backend REST API untuk aplikasi Delisoy: katalog produk, customization, kalkulasi cart, pesanan, loyalty, autentikasi, dan pengelolaan admin. Data disimpan di PostgreSQL. Repository ini tidak menyediakan halaman frontend atau halaman login admin.

## Tech stack

| Teknologi     | Kegunaan                                               |
| ------------- | ------------------------------------------------------ |
| Node.js 24+   | Runtime backend dan pembacaan `.env` bawaan            |
| TypeScript    | Bahasa pemrograman                                     |
| Express 5     | Routing dan middleware HTTP                            |
| PostgreSQL    | Penyimpanan data aplikasi dan sesi login               |
| `pg`          | Koneksi PostgreSQL dan transaksi                       |
| Zod           | Validasi input API                                     |
| `cors`        | Allowlist origin frontend                              |
| `node:crypto` | Hash password dengan scrypt dan token sesi             |
| `tsx`         | Menjalankan TypeScript saat pengembangan dan pengujian |
| Prettier      | Format kode                                            |

Migrasi memakai file SQL, tanpa ORM. Pengujian memakai `node:assert`, tanpa framework test tambahan.

## Prasyarat

- Node.js versi 24 atau lebih baru dan pnpm 12.21.0.
- PostgreSQL terpasang dan berjalan.
- Akun PostgreSQL dan database aplikasi tersedia.

Panduan ini menggunakan pnpm 12.21.0. Jalankan semua perintah dari root project. Untuk migrasi awal, jalankan `pnpm import` sebelum menghapus `package-lock.json`; setelah instalasi dan pengujian berhasil, commit `pnpm-lock.yaml` dan hapus lockfile npm.

## Setup lokal

### 1. Install dependency

```sh
pnpm install --frozen-lockfile
```

### 2. Buat database

Jika belum ada, buka Query Tool di pgAdmin atau `psql`, lalu jalankan menggunakan akun PostgreSQL yang mempunyai hak membuat database:

```sql
CREATE DATABASE delisoy;
```

Contoh konfigurasi lokal berikut memakai akun `postgres` yang tersedia saat instalasi PostgreSQL. Untuk produksi, gunakan akun aplikasi khusus dengan hak minimum, bukan superuser. Akun yang menjalankan migrasi perlu hak membuat/mengubah tabel.

Backend tidak membuat database, menjalankan migrasi, atau melakukan seed otomatis.

**Alternatif tanpa instalasi PostgreSQL:** jika Docker Desktop tersedia, tambahkan `POSTGRES_PASSWORD=<password lokal>` ke `.env` (langkah 3) dan pakai password yang sama di `DATABASE_URL`, lalu jalankan `docker compose up -d --wait`. Pakai host `127.0.0.1` (bukan `localhost`) di `DATABASE_URL`, karena di Windows `localhost` dicoba lewat IPv6 dulu dan koneksi ke container bisa menggantung sampai timeout. File `docker-compose.yml` membuat database `delisoy` dengan PostgreSQL 17 di `localhost:5432`, dan datanya tetap tersimpan di volume Docker meskipun container dimatikan.

### 3. Siapkan `.env`

Windows PowerShell, jika `.env` belum ada:

```powershell
Copy-Item .env.example .env
```

macOS/Linux, jika `.env` belum ada:

```sh
cp .env.example .env
```

Jika `.env` sudah ada, edit file tersebut tanpa menimpanya. Isi sesuai komputer Anda:

```dotenv
DATABASE_URL=postgresql://postgres:GANTI_PASSWORD_POSTGRES@localhost:5432/delisoy
PORT=3001
CORS_ORIGINS=http://localhost:3000,http://localhost:3002

ADMIN_EMAIL=admin@delisoy.com
ADMIN_PASSWORD=GANTI_PASSWORD_ADMIN_MINIMAL_12_KARAKTER
ADMIN_NAME=Delisoy Admin
```

| Variabel         | Keterangan                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`   | Koneksi PostgreSQL: `postgresql://USERNAME:PASSWORD@HOST:PORT/NAMA_DATABASE`                           |
| `PORT`           | Port backend; default `3001`                                                                           |
| `CORS_ORIGINS`   | Origin frontend yang diizinkan, dipisahkan koma; cocokkan protokol, host, dan port, tanpa `/` di akhir |
| `ADMIN_EMAIL`    | Email login akun admin yang akan dibuat                                                                |
| `ADMIN_PASSWORD` | Password admin aplikasi, 12–128 karakter; bukan password PostgreSQL                                    |
| `ADMIN_NAME`     | Nama tampilan admin; opsional, default `Delisoy Admin`                                                 |

Kode hanya membaca `DATABASE_URL` untuk koneksi aplikasi, bukan variabel `DB_HOST`, `DB_USER`, atau `DB_PASSWORD`. URL-encode karakter khusus pada username/password dalam URL, misalnya `@` menjadi `%40`.

Gunakan `localhost` jika backend berjalan langsung di komputer. Jika backend dan PostgreSQL berada dalam Docker Compose, gunakan nama service PostgreSQL sebagai host. Repository ini belum menyediakan konfigurasi Docker.

Jangan commit `.env`, membagikan password, atau memakai password contoh untuk produksi.

### 4. Periksa koneksi, migrasi, dan seed

```sh
pnpm run db:check
pnpm run db:migrate
pnpm run db:seed
```

Jalankan berurutan dan hentikan jika ada kegagalan. `db:check` hanya memeriksa koneksi. Migrasi menerapkan file SQL yang belum tercatat, termasuk tabel akun dan sesi. Seed menambahkan data awal yang belum ada tanpa menimpa perubahan admin.

Migrasi mengubah struktur database. Buat backup sebelum menjalankannya pada database berisi data penting. File migrasi berada di `src/db/migrations/`; jalankan dari root project.

### Financial analytics (migration 010)

Finance Master HPP requires `011_product_hpp.sql` as well. The migration is retained for existing databases and preserves cost history. Product endpoints do not accept cost edits. Finance `/settings` returns main product and shared add-on selling prices, cost versions and revision tokens; `/hpp` appends a version with an optional expected-version guard for same-day edits. Evidence is optional and replaced with an internal audit description when omitted. Locked order costs never change. Broth and included fillings are not separate editable cost items.

Apply migration `010_financial_analytics.sql` before deploying the matching API and Admin releases. The migration adds finance events, HPP versions, expenses, expense reviews and confirmed adjustment records; it also adds event, pickup and component snapshot fields without guessing values for old orders. `/api/admin/finance` and its settings and mutation routes require an authenticated admin. Financial records are not exposed through customer endpoints.

- The default Admin view requests `mode=all` for a projection by order date (`Asia/Jakarta`), excluding cancelled orders and separating paid and pending order values. It uses locked HPP when available; unsnapshotted lines use the currently active Master HPP per product/add-on regardless of order date. Same-day edits use the newest version, while future versions are not yet applied. Missing or removed HPP stays incomplete. Legacy line amounts with no reliable split remain unallocated. Projections never write order snapshots. `mode=picked-up` (also the API default if omitted) reports paid pickups by pickup date. Gross sales use the recorded merchandise subtotal. Discounts and merchandise adjustments are allocated in whole IDR using largest remainders. Tax and packaging/delivery charges are displayed separately. Recording a refund does not initiate a transfer or reverse HPP for items already picked up.
- Quote component prices are captured before menu changes can affect them. HPP is resolved from the latest applicable approved version and frozen at pickup. Bundled options are not charged twice. HPP approvals are append-only; requests store actor, effective date and evidence. Spreadsheet figures are reference suggestions, not automatically applied costs or catalog prices.
- Historical orders keep their original amounts. Only evidence-backed pickup dates or event links may be attached later. Undated sales are excluded; dated lines without a snapshot appear as unallocated and their HPP and profit remain incomplete. Expenses use their recorded date; confirmed coverage applies to one exact date and event scope and is reset by expense edits. Inventory already consumed through HPP must not also be entered as an operating expense.
- Migrate and seed a **fresh disposable local database** whose name includes a `test` segment, then run `pnpm run test:finance` with `TEST_DATABASE_URL` pointing to it. The finance fixture leaves records in that disposable database. Do not use production financial data for tests.

### 5. Buat akun admin

Setelah migrasi berhasil dan variabel `ADMIN_*` terisi:

```sh
pnpm run admin:create
```

Script membuat akun admin baru; tidak mengganti akun atau password yang sudah ada. Setelah berhasil, hapus `ADMIN_PASSWORD` dari `.env`. Akun tetap tersimpan di PostgreSQL. Mengubah `ADMIN_*` setelah akun dibuat tidak mengubah akun tersebut.

### 6. Jalankan backend

Pengembangan dengan restart otomatis saat kode berubah:

```sh
pnpm run dev
```

Build dan jalankan hasil kompilasi:

```sh
pnpm run build
pnpm start
```

Base URL default:

```text
http://localhost:3001/api
```

Periksa lewat browser atau HTTP client:

- `GET /api/health`: proses API merespons.
- `GET /api/ready`: database, tabel, dan konfigurasi katalog siap.

Respons berhasil:

```json
{ "data": { "ok": true } }
```

## Login dan integrasi frontend

Autentikasi memakai cookie session, bukan JWT atau token admin statis.

| Method | Endpoint             | Fungsi                                          |
| ------ | -------------------- | ----------------------------------------------- |
| POST   | `/api/auth/register` | Membuat akun user                               |
| POST   | `/api/auth/login`    | Login user atau admin dengan email dan password |
| GET    | `/api/auth/me`       | Mengambil akun yang sedang login                |
| POST   | `/api/auth/logout`   | Mengakhiri sesi                                 |

Contoh login dari frontend dengan origin yang terdaftar di `CORS_ORIGINS`:

```js
const response = await fetch('http://localhost:3001/api/auth/login', {
  method: 'POST',
  credentials: 'include',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    email: 'admin@delisoy.com',
    password: passwordInput,
  }),
});

if (!response.ok) throw new Error(`Login gagal: ${response.status}`);
const account = await response.json();
```

`passwordInput` berasal dari form login. Gunakan `credentials: 'include'` untuk request yang memerlukan sesi. Jangan menyimpan password admin dalam source frontend.

Request selain `GET`, `HEAD`, dan `OPTIONS` wajib membawa header `Origin` yang terdaftar, termasuk dari Postman atau curl. Untuk HTTP client, gunakan misalnya `Origin: http://localhost:3000` dan aktifkan penyimpanan cookie.

Endpoint admin menggunakan prefix `/api/admin` dan memerlukan sesi dengan role `admin`. Halaman admin harus disediakan oleh frontend terpisah.

## Perintah pengembangan

| Perintah               | Fungsi                                                        |
| ---------------------- | ------------------------------------------------------------- |
| `pnpm run dev`          | Menjalankan backend dalam mode watch                          |
| `pnpm run build`        | Mengompilasi TypeScript ke `dist/`                            |
| `pnpm start`            | Menjalankan hasil build                                       |
| `pnpm run db:check`     | Memeriksa koneksi PostgreSQL                                  |
| `pnpm run db:migrate`   | Menerapkan migrasi SQL                                        |
| `pnpm run db:seed`      | Menambahkan data awal                                         |
| `pnpm run admin:create` | Membuat akun admin                                            |
| `pnpm run test`         | Menjalankan smoke test tanpa database                         |
| `pnpm run test:db`      | Menjalankan integration test pada database pengujian terpisah |
| `pnpm run format:check` | Memeriksa format file                                         |
| `pnpm run format`       | Memformat file; mengubah file project                         |

### Pengujian database

Isi variabel opsional berikut di `.env` hanya untuk pengujian:

```dotenv
TEST_DATABASE_URL=postgresql://postgres:GANTI_PASSWORD_POSTGRES@localhost:5432/delisoy_test
```

Buat database `delisoy_test`, lalu jalankan migrasi dan seed pada database tersebut terlebih dahulu dengan mengarahkan `DATABASE_URL` ke database test. Setelah selesai, kembalikan `DATABASE_URL` ke database aplikasi sebelum menjalankan aplikasi atau test.

```sh
pnpm run test:db
```

Jangan arahkan `TEST_DATABASE_URL` ke database aplikasi. Nama database harus memuat segmen `test`, misalnya `delisoy_test`. Test tidak menjalankan migrasi/seed otomatis; test membuat dan membersihkan data pengujiannya, tetapi sequence tetap bertambah.

## Struktur project

```text
src/
  app.ts             Entry point Express
  data/              Data awal dan fixture
  db/                Koneksi, query, migrasi, seed, dan script admin
  lib/               Kalkulasi dan utilitas bisnis
  middleware/        Guard akses user/admin
  routes/            Endpoint autentikasi, user, dan admin
  schemas/           Validasi input
  types/             Tipe data aplikasi
  smoke.ts           Smoke test
```

## Troubleshooting

- **Koneksi PostgreSQL gagal:** periksa service PostgreSQL, host/port, username/password, database, dan URL-encoding pada `DATABASE_URL`. Jalankan `pnpm run db:check`.
- **Startup gagal atau readiness 503:** pastikan migrasi dan seed berhasil pada database yang dipakai aplikasi.
- **403 `Untrusted request origin.`:** sesuaikan header `Origin` dan `CORS_ORIGINS`.
- **401 pada endpoint terlindungi:** login dan kirim cookie sesi; pada frontend gunakan `credentials: 'include'`.
- **403 pada endpoint admin:** pastikan akun yang login mempunyai role `admin`.
- **Pembuatan admin gagal:** periksa koneksi, migrasi, password 12–128 karakter, dan apakah email sudah terdaftar.

## Dokumentasi lanjutan

- [API.md](API.md): dokumentasi API.
- [openapi.yaml](openapi.yaml): spesifikasi OpenAPI.
- [DATABASE.md](DATABASE.md): detail database dan transaksi.

Sebagian dokumentasi lama dapat tertinggal dari kode, khususnya bagian autentikasi di `DATABASE.md` yang masih menyebut autentikasi belum tersedia. Setup dan login pada README ini mengikuti kode saat ini.

Untuk produksi, gunakan HTTPS, `NODE_ENV=production` agar cookie memakai flag `Secure`, akun database terbatas, serta TLS PostgreSQL dengan verifikasi sertifikat. Build saja tidak mengatur environment produksi secara otomatis.
