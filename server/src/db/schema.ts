import { DbAdapter } from './adapter.js';

export const SCHEMA_SQL = `
-- ============================================================================
-- A. MASTER DATABASE (PERMANEN)
-- ============================================================================

CREATE TABLE IF NOT EXISTS master_pengaturan (
  id TEXT PRIMARY KEY,
  nama_yayasan TEXT NOT NULL,
  alamat TEXT NOT NULL,
  telepon TEXT,
  email TEXT,
  logo_url TEXT,
  identitas_dokumen TEXT,
  kop_kwitansi TEXT,
  format_no_kwitansi TEXT NOT NULL DEFAULT 'KW/{UNIT}/{TAHUN}/{BULAN}/{URUTAN}',
  diskon_pelunasan_persen DOUBLE PRECISION NOT NULL DEFAULT 5,
  diskon_pelunasan_multi_tahun_persen DOUBLE PRECISION NOT NULL DEFAULT 10,
  pejabat_alternatif_id TEXT,
  bank_accounts_json TEXT NOT NULL DEFAULT '[]',
  expense_categories_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS master_unit (
  id TEXT PRIMARY KEY,
  kode TEXT NOT NULL UNIQUE,
  nama TEXT NOT NULL,
  alamat TEXT,
  telepon TEXT,
  logo_url TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS master_jenjang (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL REFERENCES master_unit(id),
  nama TEXT NOT NULL,
  urutan INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE(unit_id, nama)
);

CREATE TABLE IF NOT EXISTS master_level (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL REFERENCES master_unit(id),
  nama_level TEXT NOT NULL,
  grade TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE(unit_id, nama_level, grade)
);

CREATE TABLE IF NOT EXISTS master_roles (
  code TEXT PRIMARY KEY,
  nama TEXT NOT NULL,
  deskripsi TEXT,
  permissions_json TEXT NOT NULL DEFAULT '[]',
  is_system INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS master_pengguna (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  email TEXT UNIQUE,
  nama_lengkap TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role_code TEXT NOT NULL REFERENCES master_roles(code),
  unit_id TEXT REFERENCES master_unit(id),
  is_active INTEGER NOT NULL DEFAULT 1,
  google_linked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES master_pengguna(id),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  ip_address TEXT,
  user_agent TEXT
);

CREATE TABLE IF NOT EXISTS master_tahun_ajaran (
  id TEXT PRIMARY KEY,
  nama TEXT NOT NULL UNIQUE,
  tanggal_mulai TEXT NOT NULL,
  tanggal_selesai TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'AKTIF',
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS master_siswa (
  id TEXT PRIMARY KEY,
  nis TEXT NOT NULL UNIQUE,
  nisn TEXT,
  nama_lengkap TEXT NOT NULL,
  jenis_kelamin TEXT NOT NULL DEFAULT 'L',
  tempat_lahir TEXT,
  tanggal_lahir TEXT,
  alamat TEXT,
  telepon TEXT,
  unit_id TEXT NOT NULL REFERENCES master_unit(id),
  jenjang_id TEXT NOT NULL REFERENCES master_jenjang(id),
  kelas_id TEXT,
  tahun_masuk INTEGER NOT NULL DEFAULT 2026,
  status TEXT NOT NULL DEFAULT 'AKTIF',
  tanggal_masuk TEXT NOT NULL,
  tanggal_keluar TEXT,
  catatan TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS master_orang_tua (
  id TEXT PRIMARY KEY,
  nama_lengkap TEXT NOT NULL,
  nik TEXT,
  no_hp TEXT NOT NULL,
  whatsapp TEXT NOT NULL,
  email TEXT,
  alamat TEXT,
  pekerjaan TEXT,
  level_id TEXT REFERENCES master_level(id),
  unit_ref_id TEXT REFERENCES master_unit(id),
  status_akun TEXT NOT NULL DEFAULT 'AKTIF',
  user_id TEXT REFERENCES master_pengguna(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS master_relasi_orang_tua (
  id TEXT PRIMARY KEY,
  orang_tua_id TEXT NOT NULL REFERENCES master_orang_tua(id),
  siswa_id TEXT NOT NULL REFERENCES master_siswa(id),
  relasi TEXT NOT NULL DEFAULT 'AYAH',
  is_primary INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE(orang_tua_id, siswa_id)
);

CREATE TABLE IF NOT EXISTS master_audit_log (
  id TEXT PRIMARY KEY,
  waktu TEXT NOT NULL,
  user_id TEXT,
  username TEXT,
  role_code TEXT,
  aksi TEXT NOT NULL,
  modul TEXT NOT NULL,
  record_id TEXT,
  data_sebelum TEXT,
  data_sesudah TEXT,
  keterangan TEXT
);

CREATE TABLE IF NOT EXISTS file_storage (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  category TEXT NOT NULL,
  uploaded_by TEXT,
  data_base64 TEXT,
  cloud_url TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS backup_snapshots (
  id TEXT PRIMARY KEY,
  nama_file TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  storage_type TEXT NOT NULL DEFAULT 'DATABASE',
  notes TEXT,
  payload_json TEXT NOT NULL
);

-- ============================================================================
-- B. DATABASE OPERASIONAL PER TAHUN AJARAN
-- ============================================================================

CREATE TABLE IF NOT EXISTS data_kelas (
  id TEXT PRIMARY KEY,
  tahun_ajaran_id TEXT NOT NULL REFERENCES master_tahun_ajaran(id),
  unit_id TEXT NOT NULL REFERENCES master_unit(id),
  jenjang_id TEXT NOT NULL REFERENCES master_jenjang(id),
  nama_kelas TEXT NOT NULL,
  wali_kelas TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE(tahun_ajaran_id, unit_id, jenjang_id, nama_kelas)
);

CREATE TABLE IF NOT EXISTS keanggotaan_siswa (
  id TEXT PRIMARY KEY,
  tahun_ajaran_id TEXT NOT NULL REFERENCES master_tahun_ajaran(id),
  siswa_id TEXT NOT NULL REFERENCES master_siswa(id),
  unit_id TEXT NOT NULL REFERENCES master_unit(id),
  jenjang_id TEXT NOT NULL REFERENCES master_jenjang(id),
  kelas_id TEXT NOT NULL REFERENCES data_kelas(id),
  status TEXT NOT NULL DEFAULT 'AKTIF',
  tanggal_mulai TEXT NOT NULL,
  tanggal_berakhir TEXT,
  catatan TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS master_jenis_pembayaran (
  id TEXT PRIMARY KEY,
  kode TEXT NOT NULL UNIQUE,
  nama TEXT NOT NULL,
  sifat TEXT NOT NULL DEFAULT 'BULANAN',
  unit_id TEXT REFERENCES master_unit(id),
  is_wajib INTEGER NOT NULL DEFAULT 0,
  kategori_wajib TEXT NOT NULL DEFAULT 'OPSIONAL',
  eligible_potongan_khusus INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS tarif_pendidikan (
  id TEXT PRIMARY KEY,
  tahun_ajaran_id TEXT NOT NULL REFERENCES master_tahun_ajaran(id),
  unit_id TEXT NOT NULL REFERENCES master_unit(id),
  jenjang_id TEXT NOT NULL REFERENCES master_jenjang(id),
  level_id TEXT NOT NULL REFERENCES master_level(id),
  jenis_pembayaran_id TEXT NOT NULL REFERENCES master_jenis_pembayaran(id),
  nominal DOUBLE PRECISION NOT NULL,
  tanggal_efektif TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS riwayat_tarif (
  id TEXT PRIMARY KEY,
  tarif_id TEXT NOT NULL REFERENCES tarif_pendidikan(id),
  nominal_sebelum DOUBLE PRECISION NOT NULL,
  nominal_baru DOUBLE PRECISION NOT NULL,
  tanggal_efektif TEXT NOT NULL,
  diubah_oleh TEXT NOT NULL,
  waktu_perubahan TEXT NOT NULL,
  alasan TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS potongan_keringanan (
  id TEXT PRIMARY KEY,
  tahun_ajaran_id TEXT NOT NULL REFERENCES master_tahun_ajaran(id),
  siswa_id TEXT NOT NULL REFERENCES master_siswa(id),
  kategori TEXT NOT NULL,
  tipe_potongan TEXT NOT NULL DEFAULT 'PERSEN',
  nilai_potongan DOUBLE PRECISION NOT NULL,
  berlaku_spp INTEGER NOT NULL DEFAULT 1,
  berlaku_bangunan INTEGER NOT NULL DEFAULT 1,
  jenis_keringanan TEXT NOT NULL DEFAULT 'KHUSUS',
  periode_mulai TEXT NOT NULL,
  periode_selesai TEXT NOT NULL,
  alasan TEXT NOT NULL,
  pengusul_id TEXT NOT NULL,
  penyetuju_id TEXT,
  status TEXT NOT NULL DEFAULT 'APPROVED',
  waktu_persetujuan TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tagihan (
  id TEXT PRIMARY KEY,
  tahun_ajaran_id TEXT NOT NULL REFERENCES master_tahun_ajaran(id),
  siswa_id TEXT NOT NULL REFERENCES master_siswa(id),
  unit_id TEXT NOT NULL REFERENCES master_unit(id),
  kelas_id TEXT,
  jenis_pembayaran_id TEXT NOT NULL REFERENCES master_jenis_pembayaran(id),
  skema TEXT NOT NULL DEFAULT 'BULANAN',
  periode_bulan TEXT,
  periode_label TEXT NOT NULL,
  jatuh_tempo TEXT NOT NULL,
  nominal_awal DOUBLE PRECISION NOT NULL,
  nominal_potongan DOUBLE PRECISION NOT NULL DEFAULT 0,
  nominal_tagihan DOUBLE PRECISION NOT NULL,
  nominal_terbayar DOUBLE PRECISION NOT NULL DEFAULT 0,
  sisa_tagihan DOUBLE PRECISION NOT NULL,
  status TEXT NOT NULL DEFAULT 'BELUM_LUNAS',
  is_piutang_lama INTEGER NOT NULL DEFAULT 0,
  paket_id TEXT,
  catatan TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jadwal_cicilan (
  id TEXT PRIMARY KEY,
  tahun_ajaran_id TEXT NOT NULL REFERENCES master_tahun_ajaran(id),
  siswa_id TEXT NOT NULL REFERENCES master_siswa(id),
  paket_id TEXT NOT NULL,
  termin_ke INTEGER NOT NULL,
  total_termin INTEGER NOT NULL,
  jatuh_tempo TEXT NOT NULL,
  nominal DOUBLE PRECISION NOT NULL,
  terbayar DOUBLE PRECISION NOT NULL DEFAULT 0,
  sisa DOUBLE PRECISION NOT NULL,
  status TEXT NOT NULL DEFAULT 'BELUM_LUNAS',
  tagihan_ids_json TEXT,
  diskon_pelunasan DOUBLE PRECISION NOT NULL DEFAULT 0,
  jumlah_tahun INTEGER NOT NULL DEFAULT 1,
  catatan TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transaksi (
  id TEXT PRIMARY KEY,
  no_transaksi TEXT NOT NULL UNIQUE,
  tahun_ajaran_id TEXT NOT NULL REFERENCES master_tahun_ajaran(id),
  siswa_id TEXT NOT NULL REFERENCES master_siswa(id),
  unit_id TEXT NOT NULL REFERENCES master_unit(id),
  kelas_id TEXT,
  tanggal TEXT NOT NULL,
  total_bayar DOUBLE PRECISION NOT NULL,
  total_dialokasikan DOUBLE PRECISION NOT NULL DEFAULT 0,
  kelebihan_bayar DOUBLE PRECISION NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'SUCCESS',
  operator_id TEXT NOT NULL REFERENCES master_pengguna(id),
  is_reversal INTEGER NOT NULL DEFAULT 0,
  reversal_of_id TEXT,
  idempotency_key TEXT UNIQUE,
  catatan TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transaksi_metode (
  id TEXT PRIMARY KEY,
  transaksi_id TEXT NOT NULL REFERENCES transaksi(id),
  metode TEXT NOT NULL,
  nominal DOUBLE PRECISION NOT NULL,
  bank_tujuan TEXT,
  pengirim TEXT,
  tanggal_transfer TEXT,
  file_id TEXT REFERENCES file_storage(id),
  verification_status TEXT NOT NULL DEFAULT 'VERIFIED',
  verified_by TEXT,
  verified_at TEXT,
  reject_reason TEXT
);

CREATE TABLE IF NOT EXISTS alokasi_pembayaran (
  id TEXT PRIMARY KEY,
  transaksi_id TEXT NOT NULL REFERENCES transaksi(id),
  tagihan_id TEXT NOT NULL REFERENCES tagihan(id),
  tahun_ajaran_tagihan_id TEXT NOT NULL REFERENCES master_tahun_ajaran(id),
  nominal_dialokasikan DOUBLE PRECISION NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tabungan_mutasi (
  id TEXT PRIMARY KEY,
  no_mutasi TEXT NOT NULL UNIQUE,
  tahun_ajaran_id TEXT NOT NULL REFERENCES master_tahun_ajaran(id),
  siswa_id TEXT NOT NULL REFERENCES master_siswa(id),
  unit_id TEXT NOT NULL REFERENCES master_unit(id),
  tanggal TEXT NOT NULL,
  jenis_mutasi TEXT NOT NULL,
  nominal DOUBLE PRECISION NOT NULL,
  saldo_sebelum DOUBLE PRECISION NOT NULL,
  saldo_sesudah DOUBLE PRECISION NOT NULL,
  transaksi_ref_id TEXT,
  operator_id TEXT NOT NULL REFERENCES master_pengguna(id),
  is_reversal INTEGER NOT NULL DEFAULT 0,
  reversal_of_id TEXT,
  keterangan TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kas_mutasi (
  id TEXT PRIMARY KEY,
  no_mutasi TEXT NOT NULL UNIQUE,
  tahun_ajaran_id TEXT NOT NULL REFERENCES master_tahun_ajaran(id),
  tanggal TEXT NOT NULL,
  jenis_transaksi TEXT NOT NULL,
  sumber TEXT NOT NULL,
  tujuan TEXT NOT NULL,
  kategori TEXT NOT NULL,
  nominal DOUBLE PRECISION NOT NULL,
  metode TEXT NOT NULL,
  unit_id TEXT REFERENCES master_unit(id),
  operator_id TEXT NOT NULL REFERENCES master_pengguna(id),
  referensi_id TEXT,
  referensi_tipe TEXT,
  is_reversal INTEGER NOT NULL DEFAULT 0,
  reversal_of_id TEXT,
  keterangan TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS penutupan_kas (
  id TEXT PRIMARY KEY,
  tahun_ajaran_id TEXT NOT NULL REFERENCES master_tahun_ajaran(id),
  tanggal TEXT NOT NULL,
  unit_id TEXT REFERENCES master_unit(id),
  saldo_awal DOUBLE PRECISION NOT NULL,
  total_penerimaan DOUBLE PRECISION NOT NULL,
  total_pengeluaran DOUBLE PRECISION NOT NULL,
  saldo_akhir_sistem DOUBLE PRECISION NOT NULL,
  saldo_fisik DOUBLE PRECISION NOT NULL,
  selisih DOUBLE PRECISION NOT NULL,
  catatan TEXT,
  ditutup_oleh TEXT NOT NULL REFERENCES master_pengguna(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pengeluaran (
  id TEXT PRIMARY KEY,
  no_pengajuan TEXT NOT NULL UNIQUE,
  tahun_ajaran_id TEXT NOT NULL REFERENCES master_tahun_ajaran(id),
  tanggal TEXT NOT NULL,
  unit_id TEXT NOT NULL REFERENCES master_unit(id),
  kategori TEXT NOT NULL,
  deskripsi TEXT NOT NULL,
  nominal DOUBLE PRECISION NOT NULL,
  penerima TEXT NOT NULL,
  metode_pembayaran TEXT NOT NULL DEFAULT 'TUNAI',
  file_id TEXT REFERENCES file_storage(id),
  pengaju_id TEXT NOT NULL REFERENCES master_pengguna(id),
  penyetuju_id TEXT REFERENCES master_pengguna(id),
  status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
  alasan_penolakan TEXT,
  waktu_persetujuan TEXT,
  kas_mutasi_id TEXT REFERENCES kas_mutasi(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kwitansi (
  id TEXT PRIMARY KEY,
  no_kwitansi TEXT NOT NULL UNIQUE,
  verify_token TEXT NOT NULL UNIQUE,
  tahun_ajaran_id TEXT NOT NULL REFERENCES master_tahun_ajaran(id),
  transaksi_id TEXT REFERENCES transaksi(id),
  tabungan_mutasi_id TEXT REFERENCES tabungan_mutasi(id),
  tipe TEXT NOT NULL DEFAULT 'PEMBAYARAN',
  siswa_id TEXT NOT NULL REFERENCES master_siswa(id),
  unit_id TEXT NOT NULL REFERENCES master_unit(id),
  tanggal TEXT NOT NULL,
  total_nominal DOUBLE PRECISION NOT NULL,
  sisa_kewajiban DOUBLE PRECISION NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'VALID',
  cetak_count INTEGER NOT NULL DEFAULT 1,
  diterbitkan_oleh TEXT NOT NULL REFERENCES master_pengguna(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS whatsapp_logs (
  id TEXT PRIMARY KEY,
  transaksi_id TEXT REFERENCES transaksi(id),
  kwitansi_id TEXT REFERENCES kwitansi(id),
  siswa_id TEXT NOT NULL REFERENCES master_siswa(id),
  no_whatsapp TEXT NOT NULL,
  pesan TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PREPARED',
  operator_id TEXT NOT NULL REFERENCES master_pengguna(id),
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tagihan_siswa ON tagihan(siswa_id, tahun_ajaran_id);
CREATE INDEX IF NOT EXISTS idx_transaksi_siswa ON transaksi(siswa_id, tahun_ajaran_id);
CREATE INDEX IF NOT EXISTS idx_kas_ta ON kas_mutasi(tahun_ajaran_id, tanggal);
CREATE INDEX IF NOT EXISTS idx_tabungan_siswa ON tabungan_mutasi(siswa_id, tanggal);
CREATE INDEX IF NOT EXISTS idx_audit_waktu ON master_audit_log(waktu);
`;

export async function initializeSchema(db: DbAdapter): Promise<void> {
  await db.exec(SCHEMA_SQL);
  // Safe additive migrations for existing cloud databases (e.g., Neon PostgreSQL)
  const alterStatements = [
    `ALTER TABLE master_pengaturan ADD COLUMN hide_demo_login INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE master_pengaturan ADD COLUMN diskon_pelunasan_multi_tahun_persen DOUBLE PRECISION NOT NULL DEFAULT 10`,
    `ALTER TABLE transaksi ADD COLUMN planned_allocations_json TEXT`,
    `ALTER TABLE master_jenis_pembayaran ADD COLUMN unit_id TEXT`,
    `ALTER TABLE master_jenis_pembayaran ADD COLUMN is_wajib INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE master_jenis_pembayaran ADD COLUMN kategori_wajib TEXT NOT NULL DEFAULT 'OPSIONAL'`,
    `ALTER TABLE tagihan ADD COLUMN paket_id TEXT`,
    `ALTER TABLE jadwal_cicilan ADD COLUMN tagihan_ids_json TEXT`,
    `ALTER TABLE jadwal_cicilan ADD COLUMN diskon_pelunasan DOUBLE PRECISION NOT NULL DEFAULT 0`,
    `ALTER TABLE jadwal_cicilan ADD COLUMN jumlah_tahun INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE jadwal_cicilan ADD COLUMN catatan TEXT`,
  ];
  for (const stmt of alterStatements) {
    try {
      await db.exec(stmt);
    } catch {
      // Column already exists
    }
  }

  // Ensure core mandatory payment types & Daftar Ulang exist on already-seeded databases
  try {
    const hasTypes = await db.get<{ cnt: number }>(`SELECT COUNT(*) as cnt FROM master_jenis_pembayaran`);
    if (hasTypes && Number(hasTypes.cnt) > 0) {
      await db.run(`UPDATE master_jenis_pembayaran SET is_wajib = 1, kategori_wajib = 'SEMUA' WHERE id = 'JP-SPP' OR kode = 'SPP'`);
      await db.run(`UPDATE master_jenis_pembayaran SET is_wajib = 1, kategori_wajib = 'KELAS_AWAL' WHERE id IN ('JP-UP', 'JP-UB') OR kode IN ('UANG_PANGKAL', 'UANG_BANGUNAN')`);
      const hasDu = await db.get<any>(`SELECT id FROM master_jenis_pembayaran WHERE id = 'JP-DU' OR kode = 'DAFTAR_ULANG'`);
      if (!hasDu) {
        await db.run(
          `INSERT INTO master_jenis_pembayaran (id, kode, nama, sifat, unit_id, is_wajib, kategori_wajib, eligible_potongan_khusus, is_active)
           VALUES ('JP-DU', 'DAFTAR_ULANG', 'Daftar Ulang (Kenaikan Kelas)', 'TAHUNAN', NULL, 1, 'KELAS_LANJUT', 1, 1)`
        );
      } else {
        await db.run(`UPDATE master_jenis_pembayaran SET is_wajib = 1, kategori_wajib = 'KELAS_LANJUT' WHERE id = 'JP-DU' OR kode = 'DAFTAR_ULANG'`);
      }
    }
  } catch {
    // Non-fatal
  }

  // Ensure existing roles in cloud DB receive edit permissions automatically
  try {
    const roleUpdates: Record<string, string[]> = {
      SUPER_ADMIN: ['transaksi:edit', 'tagihan:edit'],
      ADMIN_KEUANGAN: ['transaksi:edit', 'tagihan:edit'],
      KEPALA_BAGIAN_KEUANGAN: ['transaksi:edit', 'tagihan:edit'],
      PETUGAS_KEUANGAN: ['transaksi:edit', 'tagihan:edit'],
    };
    for (const [code, permsToAdd] of Object.entries(roleUpdates)) {
      const row = await db.get<{ permissions_json: string }>(`SELECT permissions_json FROM master_roles WHERE code = ?`, [code]);
      if (!row) continue;
      let perms: string[] = [];
      try {
        perms = JSON.parse(row.permissions_json || '[]');
      } catch {
        perms = [];
      }
      let changed = false;
      for (const p of permsToAdd) {
        if (!perms.includes(p)) {
          perms.push(p);
          changed = true;
        }
      }
      if (changed) {
        await db.run(`UPDATE master_roles SET permissions_json = ? WHERE code = ?`, [JSON.stringify(perms), code]);
      }
    }
  } catch {
    // Non-fatal
  }
}
