# Setup PostgreSQL untuk Delisoy API

## Batas tanggung jawab

Database, akun, hak akses, migrasi, dan seed dijalankan pemilik project. Backend tidak membuat database atau menjalankan migrasi otomatis. Tidak ada fallback penyimpanan memori.

## Prasyarat

- Node.js 24 atau lebih baru, pnpm 12.21.0, PostgreSQL berjalan.
- Database aplikasi dan akun koneksi sudah dibuat sendiri.
- Akun runtime bukan superuser. Berikan hak minimum pada schema/tabel/sequence aplikasi.
- Akun yang menjalankan migrasi membutuhkan hak DDL pada schema target. Gunakan akun migrasi terpisah bila runtime hanya diberi DML.

## Setup lokal

1. Jalankan `pnpm install`.
2. Salin `.env.example` menjadi `.env`, lalu isi `DATABASE_URL` dan `CORS_ORIGINS` sesuai komputer Anda. URL-encode karakter khusus username/password. Jangan commit `.env` atau membagikan password.
3. Jalankan `pnpm run db:check` untuk memeriksa koneksi saja. Tidak mengubah data.
4. Tinjau `src/db/migrations/001_initial.sql`. Jalankan `pnpm run db:migrate` sendiri setelah siap. Jalankan dari root repository; file SQL tidak disalin oleh TypeScript ke `dist/`.
5. Tinjau seed, lalu jalankan `pnpm run db:seed`. Seed hanya menambahkan baris yang belum ada; tidak menimpa perubahan admin dan tidak membuat pesanan demo.
6. Jalankan `pnpm run build` dan `pnpm start`, atau `pnpm run dev` untuk pengembangan.
7. Periksa `GET /api/health` dan `GET /api/ready`. Readiness membutuhkan koneksi, tabel migrasi, tabel aplikasi, serta konfigurasi seed.

Untuk produksi, gunakan environment deployment dan pengaturan TLS PostgreSQL yang memverifikasi sertifikat. Jangan menonaktifkan verifikasi TLS demi menghilangkan error koneksi.

## Data dan transaksi

- Checkout memerlukan migrasi `003_reminder_email.sql`. `PATCH /api/auth/me/contact` menyimpan nama, nomor WhatsApp, dan email pengingat untuk akun yang sedang masuk. Email login tidak diubah. Jika belum ada email pengingat terpisah, checkout memakai email akun yang valid. Migrasi tidak mengirim pesan.
- Migrasi `004_qris_checkout.sql` menambahkan draft QRIS dengan nominal terkunci dan bukti privat. Deploy API, pelanggan dan admin bersama. Upload menerima PNG/JPEG/WebP hingga 5 MB, disimpan sebagai WebP tanpa metadata. Draft yang telah menampilkan QRIS dapat dilanjutkan setelah periode tutup agar pembayaran yang sudah dibuat tidak hilang. Staff memeriksa bukti sebelum mencatat pembayaran. Tentukan kebijakan retensi bukti sebelum produksi; tidak ada penghapusan otomatis.

- Produk, kategori, voucher, konfigurasi customization/cafe/promosi/reward, pesanan, dan loyalty dibaca dari PostgreSQL.
- `src/data/seed.ts` hanya input seed dan fixture pemeriksaan lokal. Bukan sumber katalog runtime.
- Harga disimpan sebagai integer rupiah sesuai nominal API saat ini. Packaging Rp2.000 dan pajak 10% tetap konstanta bisnis; biaya delivery dibaca dari konfigurasi cafe.
- Customization produk dan konfigurasi kecil menggunakan JSONB; pesanan dan item memakai tabel sendiri, lengkap dengan snapshot harga/pilihan.
- Nomor antrean/ID memakai sequence; gap setelah rollback normal. Antrean tidak reset harian.
- Transaksi repeatable-read membuat checkout memakai snapshot konsisten. Konflik konkurensi mengembalikan 409; frontend perlu mengambil ulang state sebelum retry status. Jangan otomatis retry checkout setelah timeout tanpa mengecek apakah pesanan sudah tercipta.
- Reward diberikan satu kali melalui transaksi dan constraint unik per pesanan.
- Menghapus produk melalui API admin berarti menonaktifkan, bukan menghapus histori.
- Idempotency key checkout belum tersedia. Tambahkan sebelum menerapkan automatic retry pembayaran/checkout.

## Pemisahan admin dan user

- `src/routes/user/`: API katalog publik, cart, pesanan pemilik, dan loyalty pemilik.
- `src/routes/admin/`: API pengelolaan produk dan seluruh pesanan.
- User tetap memakai `/api/...`; admin memakai `/api/admin/...`.
- `GET /api/orders` sekarang hanya pesanan pemilik dengan pagination `limit` (1–100, default 20), `offset` (default 0), dan filter `status`.
- `PATCH /api/orders/:id/status` sudah dihapus. Gunakan `PATCH /api/admin/orders/:id/status`.

### Autentikasi belum dipilih

Semua pesanan/loyalty dan seluruh route admin sengaja mengembalikan 401 sampai middleware autentikasi nyata dipasang. Tidak ada token admin statis, login bawaan, atau bypass header.

Pasang middleware verifikasi penyedia identitas sebelum router API di `src/app.ts`. Setelah signature/session, expiry, issuer/audience, dan role diverifikasi sesuai sistem login, middleware mengisi:

```ts
res.locals.identity = { subject: verifiedSubject, role: verifiedRole };
```

`subject` harus identitas stabil, tidak kosong, maksimum 200 karakter; `role` hanya `user` atau `admin`. Nilainya tidak boleh berasal langsung dari body/query/header role frontend. Akun user lokal dibuat saat checkout terautentikasi pertama; beans/stamps awal nol. Checkout tamu tidak diaktifkan sebelum aturan kepemilikan dan reward diputuskan.

Setelah autentikasi dipasang: anonim mendapat 401, user biasa pada admin mendapat 403, detail pesanan milik orang lain mendapat 404. Jika memakai cookie, tambahkan konfigurasi credentials, cookie aman, serta CSRF sesuai deployment. CORS saat ini hanya allowlist origin dan belum mengaktifkan credentials.

## Endpoint admin

| Method | Path                           | Keterangan                                                 |
| ------ | ------------------------------ | ---------------------------------------------------------- |
| GET    | `/api/admin/products`          | Produk aktif/nonaktif; limit/offset                        |
| POST   | `/api/admin/products`          | Tambah produk; ID unik, kategori sudah tersedia            |
| PUT    | `/api/admin/products/:id`      | Ganti seluruh data produk; ID tidak boleh berubah          |
| DELETE | `/api/admin/products/:id`      | Nonaktifkan produk; 204                                    |
| GET    | `/api/admin/orders`            | Semua pesanan; limit/offset/status                         |
| GET    | `/api/admin/orders/:id`        | Detail pesanan                                             |
| PATCH  | `/api/admin/orders/:id/status` | `{ "action": "advance" }` atau `{ "status": "Preparing" }` |

POST/PUT produk menerima bentuk produk dari API ditambah `active` opsional (default true). Harga produk/pilihan maksimum Rp1.000.000; pilihan harus memiliki ID unik. Field tidak dikenal ditolak. PUT adalah penggantian penuh; kirim `active` saat mempertahankan status nonaktif. Kategori/customization global/promo belum memiliki CRUD admin; datanya tetap persisten dan dapat disiapkan pemilik database. Tambahkan endpoint tersebut ketika kontrak web admin tersedia.

## Pemeriksaan

```sh
pnpm run build
pnpm run test
```

`pnpm run test` tidak mengakses database: menguji kalkulasi, validasi, perubahan fixture katalog, guard admin/user, penolakan header palsu, dan health.

`pnpm run test:db` hanya untuk database pengujian terpisah yang sudah dimigrasi/di-seed sendiri. Isi `TEST_DATABASE_URL`; nama database harus memuat segmen `test`, contoh `delisoy_test`. Jangan arahkan ke database aplikasi. Test membuat data unik, memeriksa transaksi/ownership/antrean/snapshot/reward bersamaan, lalu menghapus baris test tersebut. Sequence tetap bertambah. Test tidak menjalankan migrasi/seed atau truncate.

Untuk memeriksa restart secara manual setelah autentikasi tersedia: buat pesanan lewat user, catat ID, restart backend, lalu ambil ID sama sebagai pemilik. Pastikan perubahan produk admin terlihat di katalog tanpa restart.
