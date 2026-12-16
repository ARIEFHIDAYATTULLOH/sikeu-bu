import crypto from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import { DbAdapter, DbClient } from '../db/adapter.js';

export interface AuthUser {
  id: string;
  username: string;
  email: string | null;
  nama_lengkap: string;
  role_code: string;
  role_nama: string;
  unit_id: string | null;
  unit_nama: string | null;
  is_active: number;
  permissions: string[];
}

export const ALL_PERMISSIONS = [
  'dashboard:view',
  'master:view',
  'master:write',
  'master:import_export',
  'tarif:view',
  'tarif:write',
  'potongan:manage',
  'tagihan:view',
  'tagihan:write',
  'tagihan:edit',
  'transaksi:view',
  'transaksi:create',
  'transaksi:edit',
  'transaksi:verify_transfer',
  'transaksi:reverse',
  'tabungan:view',
  'tabungan:write',
  'kas:view',
  'kas:write',
  'kas:close',
  'pengeluaran:view',
  'pengeluaran:create',
  'pengeluaran:approve',
  'kwitansi:view',
  'kwitansi:print',
  'whatsapp:send',
  'laporan:view',
  'laporan:export',
  'portal_ortu:view',
  'audit:view',
  'users:manage',
  'roles:manage',
  'settings:manage',
  'backup:manage',
  'archive:manage',
] as const;

export const DEFAULT_ROLE_PERMISSIONS: Record<string, { nama: string; deskripsi: string; permissions: string[] }> = {
  SUPER_ADMIN: {
    nama: 'Super Administrator',
    deskripsi: 'Akses penuh seluruh sistem, pengaturan, pengguna, database, backup, dan seluruh unit.',
    permissions: [...ALL_PERMISSIONS],
  },
  ADMIN_KEUANGAN: {
    nama: 'Admin Keuangan',
    deskripsi: 'Mengelola data master, tarif, tagihan, pembayaran, tabungan, kas, dan pengajuan pengeluaran.',
    permissions: [
      'dashboard:view',
      'master:view',
      'master:write',
      'master:import_export',
      'tarif:view',
      'tarif:write',
      'potongan:manage',
      'tagihan:view',
      'tagihan:write',
      'tagihan:edit',
      'transaksi:view',
      'transaksi:create',
      'transaksi:edit',
      'transaksi:verify_transfer',
      'transaksi:reverse',
      'tabungan:view',
      'tabungan:write',
      'kas:view',
      'kas:write',
      'kas:close',
      'pengeluaran:view',
      'pengeluaran:create',
      'kwitansi:view',
      'kwitansi:print',
      'whatsapp:send',
      'laporan:view',
      'laporan:export',
    ],
  },
  PETUGAS_KEUANGAN: {
    nama: 'Petugas Keuangan',
    deskripsi: 'Input pembayaran, tabungan, cetak kwitansi, kirim WhatsApp, dan melihat data sesuai unit.',
    permissions: [
      'dashboard:view',
      'master:view',
      'tagihan:view',
      'tagihan:edit',
      'transaksi:view',
      'transaksi:create',
      'transaksi:edit',
      'tabungan:view',
      'tabungan:write',
      'kwitansi:view',
      'kwitansi:print',
      'whatsapp:send',
      'laporan:view',
    ],
  },
  KEPALA_BAGIAN_KEUANGAN: {
    nama: 'Kepala Bagian Keuangan',
    deskripsi: 'Meninjau dan menyetujui pengeluaran, verifikasi transfer, reversal, dan mengawasi laporan keuangan.',
    permissions: [
      'dashboard:view',
      'master:view',
      'tarif:view',
      'potongan:manage',
      'tagihan:view',
      'tagihan:edit',
      'transaksi:view',
      'transaksi:edit',
      'transaksi:verify_transfer',
      'transaksi:reverse',
      'tabungan:view',
      'kas:view',
      'kas:close',
      'pengeluaran:view',
      'pengeluaran:create',
      'pengeluaran:approve',
      'kwitansi:view',
      'kwitansi:print',
      'laporan:view',
      'laporan:export',
      'audit:view',
    ],
  },
  PIMPINAN_YAYASAN: {
    nama: 'Pimpinan Yayasan',
    deskripsi: 'Memantau dashboard yayasan, kondisi keuangan seluruh unit, laporan, dan menyetujui pengeluaran alternatif.',
    permissions: [
      'dashboard:view',
      'master:view',
      'tarif:view',
      'tagihan:view',
      'transaksi:view',
      'tabungan:view',
      'kas:view',
      'pengeluaran:view',
      'pengeluaran:approve',
      'kwitansi:view',
      'laporan:view',
      'laporan:export',
      'audit:view',
    ],
  },
  ORANG_TUA: {
    nama: 'Orang Tua / Wali',
    deskripsi: 'Portal khusus orang tua untuk memantau tagihan, pembayaran, tunggakan, tabungan, dan unduh kwitansi anak.',
    permissions: ['portal_ortu:view', 'kwitansi:view', 'kwitansi:print'],
  },
};

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plain: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(plain, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export async function writeAuditLog(
  db: DbClient,
  params: {
    user?: Pick<AuthUser, 'id' | 'username' | 'role_code'> | null;
    aksi: string;
    modul: string;
    record_id?: string | null;
    data_sebelum?: any;
    data_sesudah?: any;
    keterangan?: string;
  }
): Promise<void> {
  await db.run(
    `INSERT INTO master_audit_log (id, waktu, user_id, username, role_code, aksi, modul, record_id, data_sebelum, data_sesudah, keterangan)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      uuidv4(),
      new Date().toISOString(),
      params.user?.id ?? null,
      params.user?.username ?? 'SYSTEM',
      params.user?.role_code ?? 'SYSTEM',
      params.aksi,
      params.modul,
      params.record_id ?? null,
      params.data_sebelum !== undefined ? JSON.stringify(params.data_sebelum) : null,
      params.data_sesudah !== undefined ? JSON.stringify(params.data_sesudah) : null,
      params.keterangan ?? null,
    ]
  );
}

export async function getUserBySessionToken(db: DbAdapter, token: string): Promise<AuthUser | null> {
  const session = await db.get<{ token: string; user_id: string; expires_at: string }>(
    `SELECT token, user_id, expires_at FROM user_sessions WHERE token = ?`,
    [token]
  );
  if (!session) return null;
  if (new Date(session.expires_at).getTime() <= Date.now()) {
    await db.run(`DELETE FROM user_sessions WHERE token = ?`, [token]);
    return null;
  }

  const row = await db.get<any>(
    `SELECT u.id, u.username, u.email, u.nama_lengkap, u.role_code, u.unit_id, u.is_active,
            r.nama as role_nama, r.permissions_json,
            un.nama as unit_nama
     FROM master_pengguna u
     JOIN master_roles r ON r.code = u.role_code
     LEFT JOIN master_unit un ON un.id = u.unit_id
     WHERE u.id = ?`,
    [session.user_id]
  );
  if (!row || Number(row.is_active) !== 1) return null;

  let permissions: string[] = [];
  try {
    permissions = JSON.parse(row.permissions_json || '[]');
  } catch {
    permissions = [];
  }

  return {
    id: row.id,
    username: row.username,
    email: row.email,
    nama_lengkap: row.nama_lengkap,
    role_code: row.role_code,
    role_nama: row.role_nama,
    unit_id: row.unit_id,
    unit_nama: row.unit_nama ?? null,
    is_active: Number(row.is_active),
    permissions,
  };
}

export async function assertYearEditable(db: DbClient, tahunAjaranId: string): Promise<void> {
  const ta = await db.get<{ id: string; nama: string; is_archived: number }>(
    `SELECT id, nama, is_archived FROM master_tahun_ajaran WHERE id = ?`,
    [tahunAjaranId]
  );
  if (!ta) {
    throw new Error('Tahun ajaran tidak ditemukan.');
  }
  if (Number(ta.is_archived) === 1) {
    throw new Error(
      `Database Tahun Ajaran ${ta.nama} berstatus ARSIP (Read-Only). Perubahan hanya diperbolehkan melalui prosedur koreksi khusus yang tercatat di Audit Log.`
    );
  }
}
