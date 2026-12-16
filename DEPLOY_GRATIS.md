# Panduan Deploy SIKEU-BU Full Online 100% Gratis (Tanpa Google Drive / Google Sheets)

Arsitektur **SIKEU-BU v1.2** telah diganti dari Google Apps Script / Google Sheets / Google Drive menjadi **Aplikasi Web Full-Stack modern dengan Database Relasional PostgreSQL** yang dapat berjalan **full online 100% gratis**.

---

## Rekomendasi Stack 100% Gratis (Rp 0 / Bulan)

| Komponen | Layanan Gratis | Kapasitas Gratis | Keunggulan dibanding Google Drive/Sheets |
|---|---|---|---|
| **Database Online** | **Neon.tech** *(Rekomendasi)* atau **Supabase** | 512 MB PostgreSQL (Neon) / 500 MB (Supabase) | ACID transaction, aman untuk 2.000+ siswa & ratusan ribu transaksi, tanpa batas timeout Apps Script, Neon auto-wake otomatis |
| **Hosting Web App (Frontend + Backend)** | **Render.com (Free)** atau **Koyeb (Free)** | 750 jam/bulan HTTPS gratis | Satu server melayani tampilan web modern + REST API + PDF/Excel + Verifikasi QR publik |
| **Penyimpanan Bukti Transfer & Backup** | Tersimpan privat di PostgreSQL (atau **Supabase Storage 1GB Gratis**) | 500 MB – 1 GB gratis | Tidak perlu Google Drive; file bukti transfer hanya bisa diakses pengguna terautentikasi |
| **Notifikasi Orang Tua** | **WhatsApp Web** | 100% Gratis | Semi-manual sesuai PRD §24 tanpa biaya API WhatsApp Business |

---

## Langkah Deploy Online Gratis (±5 Menit)

### 1. Buat Database PostgreSQL Gratis di Neon.tech (atau Supabase)
1. Daftar gratis di [https://neon.tech](https://neon.tech) (tanpa kartu kredit).
2. Buat project baru bernama `sikeu-bu`, pilih region terdekat (misal: **Singapore `ap-southeast-1`**).
3. Salin **Connection String (`DATABASE_URL`)** — bentuknya seperti:
   ```
   postgresql://user:password@ep-xxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
   ```
4. **Tidak perlu impor tabel manual!** Saat server SIKEU-BU pertama kali menyala dengan `DATABASE_URL` tersebut, aplikasi otomatis membuat seluruh 27 tabel Master & Tahun Ajaran serta data awal 6 unit Bustanul Ulum (132 level orang tua, jenjang per unit, role, dan tahun ajaran).

### 2. Upload Kode ke GitHub (Repository Privat Gratis)
```bash
git init
git add .
git commit -m "SIKEU-BU v1.2 Full Online"
# Push ke repository GitHub Anda
```

### 3. Deploy Web App Gratis di Render.com
1. Daftar gratis di [https://render.com](https://render.com) menggunakan akun GitHub.
2. Pilih **New → Blueprint** (atau **New → Web Service**) lalu pilih repo `sikeu-bu` (file `render.yaml` sudah disiapkan otomatis).
3. Isi Environment Variables:
   - `DATABASE_URL` = Connection String PostgreSQL dari Neon.tech / Supabase
   - `PUBLIC_BASE_URL` = URL aplikasi Render Anda (contoh: `https://sikeu-bu-yayasan.onrender.com`) — dipakai untuk link QR Verifikasi Kwitansi
   - `APP_SECRET` = string acak panjang (otomatis dibuat oleh Render)
4. Klik **Deploy**. Dalam 2–3 menit, SIKEU-BU aktif secara **full online 100% gratis** dengan HTTPS!

### 4. Opsional: Login Google OAuth Gratis
Jika ingin mengaktifkan tombol login Google OAuth riil di produksi:
1. Buat **OAuth 2.0 Client ID** gratis di Google Cloud Console.
2. Tambahkan `GOOGLE_CLIENT_ID` ke Environment Variables di Render.

---

## Menjalankan Secara Lokal (Zero Config — Tanpa Setup Database)

Jika `DATABASE_URL` tidak diisi, SIKEU-BU otomatis menggunakan database **SQLite lokal** (`server/data/sikeu_bu.db`):

```bash
npm run build
npm start
# Buka http://localhost:4000
```

### Akun Uji Bawaan (6 Role Sesuai PRD §5.3)
| Role | Username | Password |
|---|---|---|
| Super Admin | `superadmin` | `Admin@2026` |
| Admin Keuangan | `adminkeu` | `Admin@2026` |
| Petugas Kasir (SD1-TB) | `petugas` | `Admin@2026` |
| Kepala Bagian Keuangan | `kabag` | `Admin@2026` |
| Pimpinan Yayasan | `pimpinan` | `Admin@2026` |
| Portal Orang Tua (2 Anak + Alumni) | `ortu.ahmad` | `Ortu@2026` |
