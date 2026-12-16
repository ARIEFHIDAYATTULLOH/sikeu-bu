import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db/adapter.js';
import { AuthedRequest, requireAuth, requirePermission, resolveScopedUnit } from '../middleware/auth.js';
import {
  ALL_PERMISSIONS,
  assertYearEditable,
  generateToken,
  hashPassword,
  verifyPassword,
  writeAuditLog,
} from '../services/authService.js';
import { buildExportWorkbook, generateExcelTemplate, importExcelBatch } from '../services/excelService.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const router = Router();

// ============================================================================
// PUBLIC HEALTH & QR VERIFICATION (PRD §23.4 — ZERO SENSITIVE PII!)
// ============================================================================
router.get('/health', async (_req, res) => {
  const db = await getDb();
  res.json({
    status: 'ok',
    app: 'SIKEU-BU v1.2',
    database: db.storageInfo(),
    google_drive_used: false,
    timestamp: new Date().toISOString(),
  });
});

// Public app config for Login Page (hide demo accounts toggle + Google OAuth Client ID)
router.get('/public/config', async (_req, res) => {
  try {
    const db = await getDb();
    const row = await db.get<any>(`SELECT nama_yayasan, hide_demo_login FROM master_pengaturan LIMIT 1`);
    res.json({
      nama_yayasan: row?.nama_yayasan || 'Yayasan Keluarga Muslim (Bustanul Ulum)',
      show_demo_accounts: Number(row?.hide_demo_login ?? 0) !== 1,
      google_client_id: process.env.GOOGLE_CLIENT_ID?.trim() || null,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/public/verify/:token', async (req, res) => {
  try {
    const db = await getDb();
    const row = await db.get<any>(
      `SELECT k.no_kwitansi, k.tanggal, k.total_nominal, k.status, k.tipe,
              u.nama as unit_nama, ta.nama as tahun_ajaran
       FROM kwitansi k
       JOIN master_unit u ON u.id = k.unit_id
       JOIN master_tahun_ajaran ta ON ta.id = k.tahun_ajaran_id
       WHERE k.verify_token = ?`,
      [req.params.token]
    );
    if (!row) {
      res.status(404).json({ valid: false, status: 'NOT_FOUND', message: 'Kwitansi tidak terdaftar dalam sistem SIKEU-BU.' });
      return;
    }
    // PRD §23.4: ONLY minimal non-sensitive public info! No student name, NIS, phone, or parent PII!
    res.json({
      valid: row.status === 'VALID',
      status: row.status, // VALID | CANCELLED
      no_kwitansi: row.no_kwitansi,
      tipe: row.tipe,
      tanggal: row.tanggal,
      unit_nama: row.unit_nama,
      tahun_ajaran: row.tahun_ajaran,
      total_nominal: Number(row.total_nominal),
      organisasi: 'Yayasan Keluarga Muslim (Bustanul Ulum)',
      catatan_privasi: 'Sesuai kebijakan privasi SIKEU-BU, data pribadi siswa & orang tua tidak ditampilkan secara publik.',
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// AUTHENTICATION (PRD §5 — Username/Password + Google Account + Session)
// ============================================================================
router.post('/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      res.status(400).json({ error: 'Username/email dan password wajib diisi.' });
      return;
    }
    const db = await getDb();
    const user = await db.get<any>(
      `SELECT u.*, r.nama as role_nama, r.permissions_json, un.nama as unit_nama
       FROM master_pengguna u
       JOIN master_roles r ON r.code = u.role_code
       LEFT JOIN master_unit un ON un.id = u.unit_id
       WHERE LOWER(u.username) = LOWER(?) OR LOWER(u.email) = LOWER(?)`,
      [String(username).trim(), String(username).trim()]
    );

    if (!user || !verifyPassword(String(password), user.password_hash)) {
      await writeAuditLog(db, {
        user: user ? { id: user.id, username: user.username, role_code: user.role_code } : null,
        aksi: 'LOGIN_FAILED',
        modul: 'AUTH',
        keterangan: `Percobaan login gagal untuk identitas: ${username}`,
      });
      res.status(401).json({ error: 'Username atau password salah.' });
      return;
    }

    if (Number(user.is_active) !== 1) {
      await writeAuditLog(db, {
        user: { id: user.id, username: user.username, role_code: user.role_code },
        aksi: 'LOGIN_BLOCKED_INACTIVE',
        modul: 'AUTH',
        keterangan: 'Pengguna nonaktif mencoba login',
      });
      res.status(403).json({ error: 'Akun Anda berstatus nonaktif. Hubungi administrator yayasan.' });
      return;
    }

    const token = generateToken();
    const ttlHours = Number(process.env.SESSION_TTL_HOURS || 12);
    const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();
    await db.run(
      `INSERT INTO user_sessions (token, user_id, expires_at, created_at, ip_address, user_agent)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [token, user.id, expiresAt, new Date().toISOString(), req.ip || '', req.headers['user-agent'] || '']
    );

    await writeAuditLog(db, {
      user: { id: user.id, username: user.username, role_code: user.role_code },
      aksi: 'LOGIN_SUCCESS',
      modul: 'AUTH',
      record_id: user.id,
      keterangan: 'Login berhasil menggunakan username & password',
    });

    res.json({
      token,
      expires_at: expiresAt,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        nama_lengkap: user.nama_lengkap,
        role_code: user.role_code,
        role_nama: user.role_nama,
        unit_id: user.unit_id,
        unit_nama: user.unit_nama ?? null,
        permissions: JSON.parse(user.permissions_json || '[]'),
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Google Account Login (PRD §5.1 — verifies registered Google email or Google OAuth ID token)
router.post('/auth/google', async (req, res) => {
  try {
    const { email, id_token } = req.body || {};
    let verifiedEmail = String(email || '').trim().toLowerCase();

    // If real Google OAuth ID token is provided, verify it via Google's tokeninfo endpoint
    if (id_token && process.env.GOOGLE_CLIENT_ID) {
      const resp = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(id_token)}`);
      if (!resp.ok) {
        res.status(401).json({ error: 'Token Google tidak valid.' });
        return;
      }
      const payload: any = await resp.json();
      if (payload.aud !== process.env.GOOGLE_CLIENT_ID) {
        res.status(401).json({ error: 'Google Client ID tidak cocok.' });
        return;
      }
      verifiedEmail = String(payload.email || '').toLowerCase();
    }

    if (!verifiedEmail) {
      res.status(400).json({ error: 'Email akun Google wajib diisi.' });
      return;
    }

    const db = await getDb();
    const user = await db.get<any>(
      `SELECT u.*, r.nama as role_nama, r.permissions_json, un.nama as unit_nama
       FROM master_pengguna u
       JOIN master_roles r ON r.code = u.role_code
       LEFT JOIN master_unit un ON un.id = u.unit_id
       WHERE LOWER(u.email) = LOWER(?) AND u.google_linked = 1`,
      [verifiedEmail]
    );

    if (!user) {
      await writeAuditLog(db, {
        aksi: 'GOOGLE_LOGIN_FAILED',
        modul: 'AUTH',
        keterangan: `Email Google tidak terdaftar: ${verifiedEmail}`,
      });
      res.status(401).json({ error: `Email Google "${verifiedEmail}" belum terdaftar di SIKEU-BU.` });
      return;
    }
    if (Number(user.is_active) !== 1) {
      res.status(403).json({ error: 'Akun Google ini berstatus nonaktif.' });
      return;
    }

    const token = generateToken();
    const ttlHours = Number(process.env.SESSION_TTL_HOURS || 12);
    const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();
    await db.run(
      `INSERT INTO user_sessions (token, user_id, expires_at, created_at, ip_address, user_agent)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [token, user.id, expiresAt, new Date().toISOString(), req.ip || '', req.headers['user-agent'] || '']
    );

    await writeAuditLog(db, {
      user: { id: user.id, username: user.username, role_code: user.role_code },
      aksi: 'LOGIN_GOOGLE_SUCCESS',
      modul: 'AUTH',
      record_id: user.id,
      keterangan: `Login berhasil via akun Google (${verifiedEmail})`,
    });

    res.json({
      token,
      expires_at: expiresAt,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        nama_lengkap: user.nama_lengkap,
        role_code: user.role_code,
        role_nama: user.role_nama,
        unit_id: user.unit_id,
        unit_nama: user.unit_nama ?? null,
        permissions: JSON.parse(user.permissions_json || '[]'),
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/auth/me', requireAuth, async (req: AuthedRequest, res) => {
  const db = await getDb();
  const session = await db.get<any>(`SELECT expires_at FROM user_sessions WHERE token = ?`, [req.sessionToken]);
  res.json({ user: req.user, expires_at: session?.expires_at, database: db.storageInfo() });
});

router.post('/auth/logout', requireAuth, async (req: AuthedRequest, res) => {
  const db = await getDb();
  await db.run(`DELETE FROM user_sessions WHERE token = ?`, [req.sessionToken]);
  await writeAuditLog(db, {
    user: req.user,
    aksi: 'LOGOUT',
    modul: 'AUTH',
    record_id: req.user?.id,
    keterangan: 'Pengguna logout dan sesi diakhiri',
  });
  res.json({ ok: true });
});

// Self-service Change Password (Paket C)
router.post('/auth/change-password', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const { old_password, new_password } = req.body || {};
    if (!old_password || !new_password) {
      res.status(400).json({ error: 'Password lama dan password baru wajib diisi.' });
      return;
    }
    if (String(new_password).length < 8) {
      res.status(400).json({ error: 'Password baru minimal 8 karakter.' });
      return;
    }
    const db = await getDb();
    const row = await db.get<any>(`SELECT id, password_hash FROM master_pengguna WHERE id = ?`, [req.user!.id]);
    if (!row || !verifyPassword(String(old_password), row.password_hash)) {
      res.status(400).json({ error: 'Password lama tidak sesuai.' });
      return;
    }
    await db.run(`UPDATE master_pengguna SET password_hash = ?, updated_at = ? WHERE id = ?`, [
      hashPassword(String(new_password)),
      new Date().toISOString(),
      req.user!.id,
    ]);
    await writeAuditLog(db, {
      user: req.user,
      aksi: 'CHANGE_OWN_PASSWORD',
      modul: 'AUTH',
      record_id: req.user!.id,
      keterangan: `Pengguna ${req.user!.username} mengganti password akunnya sendiri`,
    });
    res.json({ ok: true, message: 'Password berhasil diperbarui.' });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// PROFIL YAYASAN & PENGATURAN (PRD §6)
// ============================================================================
router.get('/settings', requireAuth, async (_req, res) => {
  const db = await getDb();
  const row = await db.get<any>(`SELECT * FROM master_pengaturan LIMIT 1`);
  res.json({
    ...row,
    bank_accounts: JSON.parse(row?.bank_accounts_json || '[]'),
    expense_categories: JSON.parse(row?.expense_categories_json || '[]'),
    database: db.storageInfo(),
  });
});

router.put('/settings', requireAuth, requirePermission('settings:manage'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const before = await db.get<any>(`SELECT * FROM master_pengaturan LIMIT 1`);
    const b = req.body || {};
    const now = new Date().toISOString();

    await db.run(
      `UPDATE master_pengaturan
       SET nama_yayasan = ?, alamat = ?, telepon = ?, email = ?, logo_url = ?, identitas_dokumen = ?,
           kop_kwitansi = ?, format_no_kwitansi = ?, diskon_pelunasan_persen = ?, diskon_pelunasan_multi_tahun_persen = ?, pejabat_alternatif_id = ?,
           bank_accounts_json = ?, expense_categories_json = ?, hide_demo_login = ?, updated_at = ?
       WHERE id = ?`,
      [
        b.nama_yayasan ?? before.nama_yayasan,
        b.alamat ?? before.alamat,
        b.telepon ?? before.telepon,
        b.email ?? before.email,
        b.logo_url ?? before.logo_url,
        b.identitas_dokumen ?? before.identitas_dokumen,
        b.kop_kwitansi ?? before.kop_kwitansi,
        b.format_no_kwitansi ?? before.format_no_kwitansi,
        Number(b.diskon_pelunasan_persen ?? before.diskon_pelunasan_persen),
        Number(b.diskon_pelunasan_multi_tahun_persen ?? before.diskon_pelunasan_multi_tahun_persen ?? 10),
        b.pejabat_alternatif_id ?? before.pejabat_alternatif_id,
        JSON.stringify(b.bank_accounts ?? JSON.parse(before.bank_accounts_json || '[]')),
        JSON.stringify(b.expense_categories ?? JSON.parse(before.expense_categories_json || '[]')),
        b.hide_demo_login !== undefined ? (b.hide_demo_login ? 1 : 0) : Number(before.hide_demo_login ?? 0),
        now,
        before.id,
      ]
    );

    const after = await db.get<any>(`SELECT * FROM master_pengaturan WHERE id = ?`, [before.id]);
    await writeAuditLog(db, {
      user: req.user,
      aksi: 'UPDATE_PROFIL_YAYASAN',
      modul: 'SETTINGS',
      record_id: before.id,
      data_sebelum: before,
      data_sesudah: after,
      keterangan: 'Pembaruan profil & pengaturan yayasan',
    });
    res.json(after);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// ROLES & USERS (PRD §5.3 — Configurable without changing source code)
// ============================================================================
router.get('/roles', requireAuth, async (_req, res) => {
  const db = await getDb();
  const rows = await db.query<any>(`SELECT * FROM master_roles ORDER BY code`);
  res.json({
    all_permissions: ALL_PERMISSIONS,
    roles: rows.map((r) => ({ ...r, permissions: JSON.parse(r.permissions_json || '[]') })),
  });
});

router.put('/roles/:code', requireAuth, requirePermission('roles:manage'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const before = await db.get<any>(`SELECT * FROM master_roles WHERE code = ?`, [req.params.code]);
    if (!before) {
      res.status(404).json({ error: 'Role tidak ditemukan.' });
      return;
    }
    const { nama, deskripsi, permissions } = req.body || {};
    await db.run(
      `UPDATE master_roles SET nama = ?, deskripsi = ?, permissions_json = ?, updated_at = ? WHERE code = ?`,
      [nama || before.nama, deskripsi ?? before.deskripsi, JSON.stringify(permissions || []), new Date().toISOString(), req.params.code]
    );
    await writeAuditLog(db, {
      user: req.user,
      aksi: 'UPDATE_ROLE_PERMISSIONS',
      modul: 'ROLES',
      record_id: String(req.params.code),
      data_sebelum: before,
      data_sesudah: { nama, permissions },
      keterangan: `Konfigurasi permission role ${req.params.code} diperbarui`,
    });
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/users', requireAuth, requirePermission('users:manage', 'settings:manage'), async (_req, res) => {
  const db = await getDb();
  const rows = await db.query<any>(
    `SELECT u.id, u.username, u.email, u.nama_lengkap, u.role_code, r.nama as role_nama, u.unit_id, un.nama as unit_nama, u.is_active, u.google_linked, u.created_at
     FROM master_pengguna u
     JOIN master_roles r ON r.code = u.role_code
     LEFT JOIN master_unit un ON un.id = u.unit_id
     ORDER BY u.created_at DESC`
  );
  res.json(rows);
});

router.post('/users', requireAuth, requirePermission('users:manage'), async (req: AuthedRequest, res) => {
  try {
    const { username, email, nama_lengkap, password, role_code, unit_id, google_linked } = req.body || {};
    if (!username || !nama_lengkap || !password || !role_code) {
      res.status(400).json({ error: 'Username, nama lengkap, password, dan role wajib diisi.' });
      return;
    }
    const db = await getDb();
    const id = uuidv4();
    const now = new Date().toISOString();
    await db.run(
      `INSERT INTO master_pengguna (id, username, email, nama_lengkap, password_hash, role_code, unit_id, is_active, google_linked, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      [id, String(username).trim(), email ? String(email).trim() : null, nama_lengkap, hashPassword(String(password)), role_code, unit_id || null, google_linked ? 1 : 0, now, now]
    );
    await writeAuditLog(db, {
      user: req.user,
      aksi: 'CREATE_USER',
      modul: 'USERS',
      record_id: id,
      data_sesudah: { username, email, nama_lengkap, role_code, unit_id },
      keterangan: `Pengguna baru ${username} (${role_code}) dibuat`,
    });
    res.status(201).json({ id, username });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/users/:id', requireAuth, requirePermission('users:manage'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const before = await db.get<any>(`SELECT id, username, email, nama_lengkap, role_code, unit_id, is_active, google_linked FROM master_pengguna WHERE id = ?`, [req.params.id]);
    if (!before) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }
    const { nama_lengkap, email, role_code, unit_id, is_active, google_linked, password } = req.body || {};
    const now = new Date().toISOString();
    await db.run(
      `UPDATE master_pengguna SET nama_lengkap = ?, email = ?, role_code = ?, unit_id = ?, is_active = ?, google_linked = ?, updated_at = ? WHERE id = ?`,
      [
        nama_lengkap ?? before.nama_lengkap,
        email !== undefined ? email : before.email,
        role_code ?? before.role_code,
        unit_id !== undefined ? (unit_id || null) : before.unit_id,
        is_active !== undefined ? (is_active ? 1 : 0) : before.is_active,
        google_linked !== undefined ? (google_linked ? 1 : 0) : before.google_linked,
        now,
        req.params.id,
      ]
    );
    if (password && String(password).trim().length >= 6) {
      await db.run(`UPDATE master_pengguna SET password_hash = ? WHERE id = ?`, [hashPassword(String(password)), req.params.id]);
    }
    if (is_active === false || is_active === 0) {
      await db.run(`DELETE FROM user_sessions WHERE user_id = ?`, [req.params.id]);
    }
    await writeAuditLog(db, {
      user: req.user,
      aksi: 'UPDATE_USER',
      modul: 'USERS',
      record_id: String(req.params.id),
      data_sebelum: before,
      data_sesudah: { nama_lengkap, role_code, unit_id, is_active },
      keterangan: `Data pengguna ${before.username} diperbarui`,
    });
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// TAHUN AJARAN & ARCHIVE MODE (PRD §4.2, §4.3)
// ============================================================================
router.get('/tahun-ajaran', requireAuth, async (_req, res) => {
  const db = await getDb();
  const rows = await db.query<any>(`SELECT * FROM master_tahun_ajaran ORDER BY tanggal_mulai DESC`);
  res.json(rows);
});

router.post('/tahun-ajaran', requireAuth, requirePermission('archive:manage'), async (req: AuthedRequest, res) => {
  try {
    const { nama, tanggal_mulai, tanggal_selesai } = req.body || {};
    if (!nama || !tanggal_mulai || !tanggal_selesai) {
      res.status(400).json({ error: 'Nama, tanggal mulai, dan tanggal selesai wajib diisi.' });
      return;
    }
    const db = await getDb();
    const id = `TA-${String(nama).replace(/[^0-9A-Za-z]/g, '-')}`;
    await db.run(
      `INSERT INTO master_tahun_ajaran (id, nama, tanggal_mulai, tanggal_selesai, status, is_archived, created_at)
       VALUES (?, ?, ?, ?, 'AKTIF', 0, ?)`,
      [id, nama, tanggal_mulai, tanggal_selesai, new Date().toISOString()]
    );
    await writeAuditLog(db, {
      user: req.user,
      aksi: 'CREATE_TAHUN_AJARAN',
      modul: 'TAHUN_AJARAN',
      record_id: id,
      data_sesudah: { nama, tanggal_mulai, tanggal_selesai },
      keterangan: `Tahun ajaran baru ${nama} dibuat`,
    });
    res.status(201).json({ id, nama });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/tahun-ajaran/:id/archive', requireAuth, requirePermission('archive:manage'), async (req: AuthedRequest, res) => {
  try {
    const { is_archived, alasan } = req.body || {};
    const db = await getDb();
    const before = await db.get<any>(`SELECT * FROM master_tahun_ajaran WHERE id = ?`, [req.params.id]);
    if (!before) {
      res.status(404).json({ error: 'Tahun ajaran tidak ditemukan.' });
      return;
    }
    const archFlag = is_archived ? 1 : 0;
    const status = archFlag ? 'ARSIP' : 'AKTIF';
    await db.run(`UPDATE master_tahun_ajaran SET is_archived = ?, status = ? WHERE id = ?`, [archFlag, status, req.params.id]);
    await writeAuditLog(db, {
      user: req.user,
      aksi: archFlag ? 'ARCHIVE_TAHUN_AJARAN' : 'REOPEN_TAHUN_AJARAN',
      modul: 'TAHUN_AJARAN',
      record_id: String(req.params.id),
      data_sebelum: before,
      data_sesudah: { status, is_archived: archFlag, alasan },
      keterangan: `${archFlag ? 'Pengarsipan (Read-Only)' : 'Pembukaan kembali'} tahun ajaran ${before.nama}: ${alasan || '-'}`,
    });
    res.json({ ok: true, status, is_archived: archFlag });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// UNIT SEKOLAH (PRD §7)
// ============================================================================
router.get('/units', requireAuth, async (req: AuthedRequest, res) => {
  const db = await getDb();
  const scoped = resolveScopedUnit(req.user!);
  const rows = scoped
    ? await db.query<any>(`SELECT * FROM master_unit WHERE id = ? ORDER BY kode`, [scoped])
    : await db.query<any>(`SELECT * FROM master_unit ORDER BY kode`);
  res.json(rows);
});

router.post('/units', requireAuth, requirePermission('master:write'), async (req: AuthedRequest, res) => {
  try {
    const { kode, nama, alamat, telepon, logo_url } = req.body || {};
    if (!kode || !nama) {
      res.status(400).json({ error: 'Kode unit dan nama unit wajib diisi.' });
      return;
    }
    const db = await getDb();
    const id = `UNIT-${String(kode).toUpperCase().replace(/[^A-Z0-9-]/g, '')}`;
    const now = new Date().toISOString();
    await db.run(
      `INSERT INTO master_unit (id, kode, nama, alamat, telepon, logo_url, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [id, String(kode).trim().toUpperCase(), nama, alamat || '', telepon || '', logo_url || null, now, now]
    );
    await writeAuditLog(db, { user: req.user, aksi: 'CREATE_UNIT', modul: 'UNIT', record_id: id, data_sesudah: { kode, nama }, keterangan: `Tambah unit ${nama}` });
    res.status(201).json({ id, kode, nama });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/units/:id', requireAuth, requirePermission('master:write'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const before = await db.get<any>(`SELECT * FROM master_unit WHERE id = ?`, [req.params.id]);
    if (!before) {
      res.status(404).json({ error: 'Unit tidak ditemukan.' });
      return;
    }
    const { kode, nama, alamat, telepon, logo_url, is_active } = req.body || {};
    await db.run(
      `UPDATE master_unit SET kode = ?, nama = ?, alamat = ?, telepon = ?, logo_url = ?, is_active = ?, updated_at = ? WHERE id = ?`,
      [
        kode ? String(kode).toUpperCase() : before.kode,
        nama ?? before.nama,
        alamat ?? before.alamat,
        telepon ?? before.telepon,
        logo_url !== undefined ? logo_url : before.logo_url,
        is_active !== undefined ? (is_active ? 1 : 0) : before.is_active,
        new Date().toISOString(),
        req.params.id,
      ]
    );
    await writeAuditLog(db, { user: req.user, aksi: 'UPDATE_UNIT', modul: 'UNIT', record_id: String(req.params.id), data_sebelum: before, data_sesudah: req.body, keterangan: `Edit unit ${before.nama}` });
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// JENJANG PENDIDIKAN PER UNIT (PRD §8)
// ============================================================================
router.get('/jenjang', requireAuth, async (req: AuthedRequest, res) => {
  const db = await getDb();
  const unitId = resolveScopedUnit(req.user!, req.query.unit_id as string);
  const rows = unitId
    ? await db.query<any>(
        `SELECT j.*, u.kode as unit_kode, u.nama as unit_nama
         FROM master_jenjang j JOIN master_unit u ON u.id = j.unit_id
         WHERE j.unit_id = ? ORDER BY u.kode, j.urutan, j.nama`,
        [unitId]
      )
    : await db.query<any>(
        `SELECT j.*, u.kode as unit_kode, u.nama as unit_nama
         FROM master_jenjang j JOIN master_unit u ON u.id = j.unit_id
         ORDER BY u.kode, j.urutan, j.nama`
      );
  res.json(rows);
});

router.post('/jenjang', requireAuth, requirePermission('master:write'), async (req: AuthedRequest, res) => {
  try {
    const { unit_id, nama, urutan } = req.body || {};
    if (!unit_id || !nama) {
      res.status(400).json({ error: 'Unit dan nama jenjang wajib diisi.' });
      return;
    }
    const db = await getDb();
    const id = uuidv4();
    await db.run(
      `INSERT INTO master_jenjang (id, unit_id, nama, urutan, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)`,
      [id, unit_id, String(nama).trim(), Number(urutan || 1), new Date().toISOString()]
    );
    await writeAuditLog(db, { user: req.user, aksi: 'CREATE_JENJANG', modul: 'JENJANG', record_id: id, data_sesudah: { unit_id, nama }, keterangan: `Tambah jenjang ${nama}` });
    res.status(201).json({ id });
  } catch (err: any) {
    res.status(400).json({ error: 'Kombinasi unit dan jenjang sudah terdaftar atau tidak valid.' });
  }
});

router.put('/jenjang/:id', requireAuth, requirePermission('master:write'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const before = await db.get<any>(`SELECT * FROM master_jenjang WHERE id = ?`, [req.params.id]);
    if (!before) {
      res.status(404).json({ error: 'Jenjang tidak ditemukan.' });
      return;
    }
    const { nama, urutan, is_active } = req.body || {};
    await db.run(
      `UPDATE master_jenjang SET nama = ?, urutan = ?, is_active = ? WHERE id = ?`,
      [nama ?? before.nama, Number(urutan ?? before.urutan), is_active !== undefined ? (is_active ? 1 : 0) : before.is_active, req.params.id]
    );
    await writeAuditLog(db, { user: req.user, aksi: 'UPDATE_JENJANG', modul: 'JENJANG', record_id: String(req.params.id), data_sebelum: before, data_sesudah: req.body });
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// LEVEL ORANG TUA PER UNIT (PRD §9 — Guru/Staff BU = Grade 1; others = A/B/C)
// ============================================================================
router.get('/levels', requireAuth, async (req: AuthedRequest, res) => {
  const db = await getDb();
  const unitId = resolveScopedUnit(req.user!, req.query.unit_id as string);
  const rows = unitId
    ? await db.query<any>(
        `SELECT l.*, u.kode as unit_kode, u.nama as unit_nama
         FROM master_level l JOIN master_unit u ON u.id = l.unit_id
         WHERE l.unit_id = ? ORDER BY u.kode, l.nama_level, l.grade`,
        [unitId]
      )
    : await db.query<any>(
        `SELECT l.*, u.kode as unit_kode, u.nama as unit_nama
         FROM master_level l JOIN master_unit u ON u.id = l.unit_id
         ORDER BY u.kode, l.nama_level, l.grade`
      );
  res.json(rows);
});

router.post('/levels', requireAuth, requirePermission('master:write'), async (req: AuthedRequest, res) => {
  try {
    const { unit_id, nama_level, grade } = req.body || {};
    if (!unit_id || !nama_level) {
      res.status(400).json({ error: 'Unit dan nama level wajib diisi.' });
      return;
    }
    // PRD §9.4: Guru/Staff BU automatically uses Grade 1; others must use A/B/C
    const isGuru = String(nama_level).trim().toLowerCase() === 'guru/staff bu';
    const finalGrade = isGuru ? '1' : String(grade || '').toUpperCase();
    if (!isGuru && !['A', 'B', 'C'].includes(finalGrade)) {
      res.status(400).json({ error: 'Level selain Guru/Staff BU wajib menggunakan Grade A, B, atau C.' });
      return;
    }
    const db = await getDb();
    const id = uuidv4();
    await db.run(
      `INSERT INTO master_level (id, unit_id, nama_level, grade, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)`,
      [id, unit_id, String(nama_level).trim(), finalGrade, new Date().toISOString()]
    );
    await writeAuditLog(db, { user: req.user, aksi: 'CREATE_LEVEL', modul: 'LEVEL', record_id: id, data_sesudah: { unit_id, nama_level, grade: finalGrade } });
    res.status(201).json({ id, grade: finalGrade });
  } catch (err: any) {
    res.status(400).json({ error: 'Kombinasi unit, level, dan grade sudah terdaftar.' });
  }
});

router.put('/levels/:id', requireAuth, requirePermission('master:write'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const before = await db.get<any>(`SELECT * FROM master_level WHERE id = ?`, [req.params.id]);
    if (!before) {
      res.status(404).json({ error: 'Level tidak ditemukan.' });
      return;
    }
    const { nama_level, grade, is_active } = req.body || {};
    const lvlName = nama_level ?? before.nama_level;
    const isGuru = String(lvlName).trim().toLowerCase() === 'guru/staff bu';
    const finalGrade = isGuru ? '1' : String(grade ?? before.grade).toUpperCase();
    if (!isGuru && !['A', 'B', 'C'].includes(finalGrade)) {
      res.status(400).json({ error: 'Level selain Guru/Staff BU wajib menggunakan Grade A, B, atau C.' });
      return;
    }
    await db.run(
      `UPDATE master_level SET nama_level = ?, grade = ?, is_active = ? WHERE id = ?`,
      [lvlName, finalGrade, is_active !== undefined ? (is_active ? 1 : 0) : before.is_active, req.params.id]
    );
    await writeAuditLog(db, { user: req.user, aksi: 'UPDATE_LEVEL', modul: 'LEVEL', record_id: String(req.params.id), data_sebelum: before, data_sesudah: { lvlName, finalGrade, is_active } });
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// DATA KELAS PER TAHUN AJARAN (PRD §11)
// ============================================================================
router.get('/kelas', requireAuth, async (req: AuthedRequest, res) => {
  const db = await getDb();
  const taId = req.query.tahun_ajaran_id as string;
  const unitId = resolveScopedUnit(req.user!, req.query.unit_id as string);
  const clauses: string[] = [];
  const params: any[] = [];
  if (taId) {
    clauses.push('k.tahun_ajaran_id = ?');
    params.push(taId);
  }
  if (unitId) {
    clauses.push('k.unit_id = ?');
    params.push(unitId);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.query<any>(
    `SELECT k.*, u.kode as unit_kode, u.nama as unit_nama, j.nama as jenjang_nama, ta.nama as tahun_ajaran_nama,
            (SELECT COUNT(*) FROM master_siswa s WHERE s.kelas_id = k.id AND s.status = 'AKTIF') as jumlah_siswa
     FROM data_kelas k
     JOIN master_unit u ON u.id = k.unit_id
     JOIN master_jenjang j ON j.id = k.jenjang_id
     JOIN master_tahun_ajaran ta ON ta.id = k.tahun_ajaran_id
     ${where}
     ORDER BY u.kode, j.urutan, k.nama_kelas`,
    params
  );
  res.json(rows);
});

router.post('/kelas', requireAuth, requirePermission('master:write'), async (req: AuthedRequest, res) => {
  try {
    const { tahun_ajaran_id, unit_id, jenjang_id, nama_kelas, wali_kelas } = req.body || {};
    if (!tahun_ajaran_id || !unit_id || !jenjang_id || !nama_kelas) {
      res.status(400).json({ error: 'Tahun ajaran, unit, jenjang, dan nama kelas wajib diisi.' });
      return;
    }
    const db = await getDb();
    await assertYearEditable(db, tahun_ajaran_id);
    // Validate jenjang belongs to unit (PRD §11)
    const jenj = await db.get<any>(`SELECT * FROM master_jenjang WHERE id = ? AND unit_id = ?`, [jenjang_id, unit_id]);
    if (!jenj) {
      res.status(400).json({ error: 'Jenjang yang dipilih tidak berasal dari unit sekolah tersebut.' });
      return;
    }
    const id = uuidv4();
    await db.run(
      `INSERT INTO data_kelas (id, tahun_ajaran_id, unit_id, jenjang_id, nama_kelas, wali_kelas, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
      [id, tahun_ajaran_id, unit_id, jenjang_id, String(nama_kelas).trim(), wali_kelas || '', new Date().toISOString()]
    );
    await writeAuditLog(db, { user: req.user, aksi: 'CREATE_KELAS', modul: 'KELAS', record_id: id, data_sesudah: req.body });
    res.status(201).json({ id });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/kelas/:id', requireAuth, requirePermission('master:write'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const before = await db.get<any>(`SELECT * FROM data_kelas WHERE id = ?`, [req.params.id]);
    if (!before) {
      res.status(404).json({ error: 'Kelas tidak ditemukan.' });
      return;
    }
    await assertYearEditable(db, before.tahun_ajaran_id);
    const { nama_kelas, wali_kelas, is_active } = req.body || {};
    await db.run(
      `UPDATE data_kelas SET nama_kelas = ?, wali_kelas = ?, is_active = ? WHERE id = ?`,
      [nama_kelas ?? before.nama_kelas, wali_kelas ?? before.wali_kelas, is_active !== undefined ? (is_active ? 1 : 0) : before.is_active, req.params.id]
    );
    await writeAuditLog(db, { user: req.user, aksi: 'UPDATE_KELAS', modul: 'KELAS', record_id: String(req.params.id), data_sebelum: before, data_sesudah: req.body });
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// DATA SISWA & KEANGGOTAAN RIWAYAT (PRD §12)
// ============================================================================
router.get('/siswa', requireAuth, async (req: AuthedRequest, res) => {
  const db = await getDb();
  const unitId = resolveScopedUnit(req.user!, req.query.unit_id as string);
  const { jenjang_id, kelas_id, status, q } = req.query as Record<string, string>;
  const clauses: string[] = [];
  const params: any[] = [];
  if (unitId) {
    clauses.push('s.unit_id = ?');
    params.push(unitId);
  }
  if (jenjang_id && jenjang_id !== 'ALL') {
    clauses.push('s.jenjang_id = ?');
    params.push(jenjang_id);
  }
  if (kelas_id && kelas_id !== 'ALL') {
    clauses.push('s.kelas_id = ?');
    params.push(kelas_id);
  }
  if (status && status !== 'ALL') {
    clauses.push('s.status = ?');
    params.push(status);
  }
  if (q && q.trim()) {
    clauses.push('(LOWER(s.nama_lengkap) LIKE ? OR LOWER(s.nis) LIKE ? OR LOWER(COALESCE(s.nisn,\'\')) LIKE ?)');
    const like = `%${q.trim().toLowerCase()}%`;
    params.push(like, like, like);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.query<any>(
    `SELECT s.*, u.kode as unit_kode, u.nama as unit_nama, j.nama as jenjang_nama, k.nama_kelas,
            COALESCE((SELECT SUM(t.sisa_tagihan) FROM tagihan t WHERE t.siswa_id = s.id AND t.status != 'LUNAS' AND t.status != 'DIBATALKAN'), 0) as total_tunggakan
     FROM master_siswa s
     JOIN master_unit u ON u.id = s.unit_id
     JOIN master_jenjang j ON j.id = s.jenjang_id
     LEFT JOIN data_kelas k ON k.id = s.kelas_id
     ${where}
     ORDER BY u.kode, s.nama_lengkap`,
    params
  );
  res.json(rows);
});

router.get('/siswa/:id/detail', requireAuth, async (req: AuthedRequest, res) => {
  const db = await getDb();
  const siswa = await db.get<any>(
    `SELECT s.*, u.kode as unit_kode, u.nama as unit_nama, j.nama as jenjang_nama, k.nama_kelas
     FROM master_siswa s
     JOIN master_unit u ON u.id = s.unit_id
     JOIN master_jenjang j ON j.id = s.jenjang_id
     LEFT JOIN data_kelas k ON k.id = s.kelas_id
     WHERE s.id = ?`,
    [req.params.id]
  );
  if (!siswa) {
    res.status(404).json({ error: 'Siswa tidak ditemukan.' });
    return;
  }
  const riwayatKelas = await db.query<any>(
    `SELECT ks.*, ta.nama as tahun_ajaran, u.nama as unit_nama, j.nama as jenjang_nama, k.nama_kelas
     FROM keanggotaan_siswa ks
     JOIN master_tahun_ajaran ta ON ta.id = ks.tahun_ajaran_id
     JOIN master_unit u ON u.id = ks.unit_id
     JOIN master_jenjang j ON j.id = ks.jenjang_id
     JOIN data_kelas k ON k.id = ks.kelas_id
     WHERE ks.siswa_id = ? ORDER BY ks.tanggal_mulai DESC`,
    [siswa.id]
  );
  const orangTua = await db.query<any>(
    `SELECT ot.*, r.relasi, l.nama_level, l.grade
     FROM master_relasi_orang_tua r
     JOIN master_orang_tua ot ON ot.id = r.orang_tua_id
     LEFT JOIN master_level l ON l.id = ot.level_id
     WHERE r.siswa_id = ?`,
    [siswa.id]
  );
  const tagihan = await db.query<any>(
    `SELECT t.*, ta.nama as tahun_ajaran, jp.nama as jenis_nama
     FROM tagihan t
     JOIN master_tahun_ajaran ta ON ta.id = t.tahun_ajaran_id
     JOIN master_jenis_pembayaran jp ON jp.id = t.jenis_pembayaran_id
     WHERE t.siswa_id = ? ORDER BY ta.tanggal_mulai ASC, t.jatuh_tempo ASC`,
    [siswa.id]
  );
  const transaksi = await db.query<any>(
    `SELECT tr.*, ta.nama as tahun_ajaran, kw.id as kwitansi_id, kw.no_kwitansi
     FROM transaksi tr
     JOIN master_tahun_ajaran ta ON ta.id = tr.tahun_ajaran_id
     LEFT JOIN kwitansi kw ON kw.transaksi_id = tr.id
     WHERE tr.siswa_id = ? ORDER BY tr.created_at DESC`,
    [siswa.id]
  );
  const tabungan = await db.query<any>(
    `SELECT * FROM tabungan_mutasi WHERE siswa_id = ? ORDER BY created_at DESC`,
    [siswa.id]
  );
  const saldoTabungan = tabungan.length > 0 ? Number(tabungan[0].saldo_sesudah) : 0;
  res.json({ siswa, riwayat_kelas: riwayatKelas, orang_tua: orangTua, tagihan, transaksi, tabungan, saldo_tabungan: saldoTabungan });
});

router.post('/siswa', requireAuth, requirePermission('master:write'), async (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    if (!b.nis || !b.nama_lengkap || !b.unit_id || !b.jenjang_id) {
      res.status(400).json({ error: 'NIS, nama lengkap, unit, dan jenjang wajib diisi.' });
      return;
    }
    const db = await getDb();
    const id = uuidv4();
    const now = new Date().toISOString();
    const tglMasuk = b.tanggal_masuk || now.slice(0, 10);

    await db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO master_siswa (id, nis, nisn, nama_lengkap, jenis_kelamin, tempat_lahir, tanggal_lahir, alamat, telepon, unit_id, jenjang_id, kelas_id, tahun_masuk, status, tanggal_masuk, catatan, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          String(b.nis).trim(),
          b.nisn || null,
          b.nama_lengkap,
          b.jenis_kelamin || 'L',
          b.tempat_lahir || null,
          b.tanggal_lahir || null,
          b.alamat || null,
          b.telepon || null,
          b.unit_id,
          b.jenjang_id,
          b.kelas_id || null,
          Number(b.tahun_masuk || tglMasuk.slice(0, 4)),
          b.status || 'AKTIF',
          tglMasuk,
          b.catatan || null,
          now,
          now,
        ]
      );
      if (b.kelas_id && b.tahun_ajaran_id) {
        await tx.run(
          `INSERT INTO keanggotaan_siswa (id, tahun_ajaran_id, siswa_id, unit_id, jenjang_id, kelas_id, status, tanggal_mulai, catatan, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'AKTIF', ?, 'Penempatan awal', ?)`,
          [uuidv4(), b.tahun_ajaran_id, id, b.unit_id, b.jenjang_id, b.kelas_id, tglMasuk, now]
        );
      }
      await writeAuditLog(tx, { user: req.user, aksi: 'CREATE_SISWA', modul: 'SISWA', record_id: id, data_sesudah: b });
    });
    res.status(201).json({ id });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Update student OR transfer class without erasing history (PRD §12.3 & Acceptance Criterion #9)
router.put('/siswa/:id', requireAuth, requirePermission('master:write'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const before = await db.get<any>(`SELECT * FROM master_siswa WHERE id = ?`, [req.params.id]);
    if (!before) {
      res.status(404).json({ error: 'Siswa tidak ditemukan.' });
      return;
    }
    const b = req.body || {};
    const now = new Date().toISOString();
    const today = now.slice(0, 10);

    await db.transaction(async (tx) => {
      const newUnitId = b.unit_id ?? before.unit_id;
      const newJenjangId = b.jenjang_id ?? before.jenjang_id;
      const newKelasId = b.kelas_id !== undefined ? b.kelas_id : before.kelas_id;
      const newStatus = b.status ?? before.status;

      await tx.run(
        `UPDATE master_siswa
         SET nama_lengkap = ?, nisn = ?, jenis_kelamin = ?, alamat = ?, telepon = ?, unit_id = ?, jenjang_id = ?, kelas_id = ?, status = ?, tanggal_keluar = ?, catatan = ?, updated_at = ?
         WHERE id = ?`,
        [
          b.nama_lengkap ?? before.nama_lengkap,
          b.nisn !== undefined ? b.nisn : before.nisn,
          b.jenis_kelamin ?? before.jenis_kelamin,
          b.alamat !== undefined ? b.alamat : before.alamat,
          b.telepon !== undefined ? b.telepon : before.telepon,
          newUnitId,
          newJenjangId,
          newKelasId,
          newStatus,
          b.tanggal_keluar !== undefined ? b.tanggal_keluar : before.tanggal_keluar,
          b.catatan !== undefined ? b.catatan : before.catatan,
          now,
          req.params.id,
        ]
      );

      // If class changed, close previous active membership & append a NEW history row (never overwrite old history!)
      if (newKelasId && newKelasId !== before.kelas_id && b.tahun_ajaran_id) {
        await tx.run(
          `UPDATE keanggotaan_siswa SET status = 'PINDAH_KELAS', tanggal_berakhir = ?
           WHERE siswa_id = ? AND status = 'AKTIF' AND tanggal_berakhir IS NULL`,
          [today, req.params.id]
        );
        await tx.run(
          `INSERT INTO keanggotaan_siswa (id, tahun_ajaran_id, siswa_id, unit_id, jenjang_id, kelas_id, status, tanggal_mulai, catatan, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'AKTIF', ?, ?, ?)`,
          [uuidv4(), b.tahun_ajaran_id, req.params.id, newUnitId, newJenjangId, newKelasId, today, b.catatan_pindah || 'Perpindahan kelas', now]
        );
      }

      await writeAuditLog(tx, {
        user: req.user,
        aksi: newKelasId !== before.kelas_id ? 'TRANSFER_KELAS_SISWA' : 'UPDATE_SISWA',
        modul: 'SISWA',
        record_id: String(req.params.id),
        data_sebelum: before,
        data_sesudah: b,
        keterangan: newKelasId !== before.kelas_id ? `Perpindahan kelas siswa ${before.nama_lengkap} (riwayat dipertahankan)` : `Pembaruan data siswa ${before.nama_lengkap}`,
      });
    });
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Mass Class Promotion & Alumni Graduation Wizard (Paket B — preserves keanggotaan_siswa history & old arrears!)
router.post('/siswa/promosi-massal', requireAuth, requirePermission('master:write'), async (req: AuthedRequest, res) => {
  try {
    const { siswa_ids, mode, target_tahun_ajaran_id, target_kelas_id, catatan } = req.body || {};
    if (!Array.isArray(siswa_ids) || siswa_ids.length === 0) {
      res.status(400).json({ error: 'Pilih minimal satu siswa untuk diproses.' });
      return;
    }
    if (!['NAIK_KELAS', 'ALUMNI'].includes(mode)) {
      res.status(400).json({ error: 'Mode harus NAIK_KELAS atau ALUMNI.' });
      return;
    }
    const db = await getDb();
    let targetKelas: any = null;
    if (mode === 'NAIK_KELAS') {
      if (!target_tahun_ajaran_id || !target_kelas_id) {
        res.status(400).json({ error: 'Tahun ajaran tujuan dan kelas tujuan wajib dipilih.' });
        return;
      }
      await assertYearEditable(db, target_tahun_ajaran_id);
      targetKelas = await db.get<any>(`SELECT * FROM data_kelas WHERE id = ?`, [target_kelas_id]);
      if (!targetKelas) {
        res.status(404).json({ error: 'Kelas tujuan tidak ditemukan.' });
        return;
      }
    }

    const now = new Date().toISOString();
    const today = now.slice(0, 10);
    let processed = 0;

    await db.transaction(async (tx) => {
      for (const sid of siswa_ids) {
        const siswa = await tx.get<any>(`SELECT * FROM master_siswa WHERE id = ?`, [sid]);
        if (!siswa) continue;

        if (mode === 'ALUMNI') {
          await tx.run(
            `UPDATE master_siswa SET status = 'ALUMNI', tanggal_keluar = ?, updated_at = ? WHERE id = ?`,
            [today, now, sid]
          );
          await tx.run(
            `UPDATE keanggotaan_siswa SET status = 'LULUS', tanggal_berakhir = ?
             WHERE siswa_id = ? AND status = 'AKTIF' AND tanggal_berakhir IS NULL`,
            [today, sid]
          );
        } else {
          await tx.run(
            `UPDATE master_siswa SET unit_id = ?, jenjang_id = ?, kelas_id = ?, status = 'AKTIF', updated_at = ? WHERE id = ?`,
            [targetKelas.unit_id, targetKelas.jenjang_id, targetKelas.id, now, sid]
          );
          await tx.run(
            `UPDATE keanggotaan_siswa SET status = 'NAIK_KELAS', tanggal_berakhir = ?
             WHERE siswa_id = ? AND status = 'AKTIF' AND tanggal_berakhir IS NULL`,
            [today, sid]
          );
          await tx.run(
            `INSERT INTO keanggotaan_siswa (id, tahun_ajaran_id, siswa_id, unit_id, jenjang_id, kelas_id, status, tanggal_mulai, catatan, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 'AKTIF', ?, ?, ?)`,
            [uuidv4(), target_tahun_ajaran_id, sid, targetKelas.unit_id, targetKelas.jenjang_id, targetKelas.id, today, catatan || 'Kenaikan kelas massal', now]
          );
        }
        processed++;
      }

      await writeAuditLog(tx, {
        user: req.user,
        aksi: mode === 'ALUMNI' ? 'KELULUSAN_ALUMNI_MASSAL' : 'KENAIKAN_KELAS_MASSAL',
        modul: 'SISWA',
        data_sesudah: { mode, count: processed, target_kelas_id, target_tahun_ajaran_id },
        keterangan: `${mode === 'ALUMNI' ? 'Kelulusan alumni' : 'Kenaikan kelas'} massal sebanyak ${processed} siswa (riwayat kelas & piutang terjaga)`,
      });
    });

    res.json({ processed, mode });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// ORANG TUA / WALI & RELASI MULTI-ANAK (PRD §13)
// ============================================================================
router.get('/orang-tua', requireAuth, async (_req, res) => {
  const db = await getDb();
  const rows = await db.query<any>(
    `SELECT ot.*, l.nama_level, l.grade, u.kode as unit_kode, u.nama as unit_nama, pg.username as portal_username
     FROM master_orang_tua ot
     LEFT JOIN master_level l ON l.id = ot.level_id
     LEFT JOIN master_unit u ON u.id = ot.unit_ref_id
     LEFT JOIN master_pengguna pg ON pg.id = ot.user_id
     ORDER BY ot.nama_lengkap`
  );
  const rels = await db.query<any>(
    `SELECT r.*, s.nis, s.nama_lengkap as siswa_nama, s.status as siswa_status, u.kode as unit_kode
     FROM master_relasi_orang_tua r
     JOIN master_siswa s ON s.id = r.siswa_id
     JOIN master_unit u ON u.id = s.unit_id`
  );
  const map = new Map<string, any[]>();
  for (const r of rels) {
    const arr = map.get(r.orang_tua_id) || [];
    arr.push(r);
    map.set(r.orang_tua_id, arr);
  }
  res.json(rows.map((o) => ({ ...o, anak: map.get(o.id) || [] })));
});

router.post('/orang-tua', requireAuth, requirePermission('master:write'), async (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    if (!b.nama_lengkap || !b.no_hp) {
      res.status(400).json({ error: 'Nama lengkap dan nomor HP orang tua wajib diisi.' });
      return;
    }
    const db = await getDb();
    const id = uuidv4();
    const now = new Date().toISOString();

    await db.transaction(async (tx) => {
      let userId: string | null = null;
      if (b.create_portal_account && b.portal_username && b.portal_password) {
        userId = uuidv4();
        await tx.run(
          `INSERT INTO master_pengguna (id, username, email, nama_lengkap, password_hash, role_code, is_active, google_linked, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'ORANG_TUA', 1, 1, ?, ?)`,
          [userId, b.portal_username, b.email || null, b.nama_lengkap, hashPassword(b.portal_password), now, now]
        );
      }

      await tx.run(
        `INSERT INTO master_orang_tua (id, nama_lengkap, nik, no_hp, whatsapp, email, alamat, pekerjaan, level_id, unit_ref_id, status_akun, user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AKTIF', ?, ?, ?)`,
        [id, b.nama_lengkap, b.nik || null, b.no_hp, b.whatsapp || b.no_hp, b.email || null, b.alamat || null, b.pekerjaan || null, b.level_id || null, b.unit_ref_id || null, userId, now, now]
      );

      if (Array.isArray(b.siswa_relations)) {
        for (const rel of b.siswa_relations) {
          await tx.run(
            `INSERT INTO master_relasi_orang_tua (id, orang_tua_id, siswa_id, relasi, is_primary, created_at) VALUES (?, ?, ?, ?, 1, ?)`,
            [uuidv4(), id, rel.siswa_id, rel.relasi || 'AYAH', now]
          );
        }
      }

      await writeAuditLog(tx, { user: req.user, aksi: 'CREATE_ORANG_TUA', modul: 'ORANG_TUA', record_id: id, data_sesudah: b });
    });
    res.status(201).json({ id });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/orang-tua/:id/link-siswa', requireAuth, requirePermission('master:write'), async (req: AuthedRequest, res) => {
  try {
    const { siswa_id, relasi } = req.body || {};
    if (!siswa_id) {
      res.status(400).json({ error: 'Siswa wajib dipilih.' });
      return;
    }
    const db = await getDb();
    await db.run(
      `INSERT INTO master_relasi_orang_tua (id, orang_tua_id, siswa_id, relasi, is_primary, created_at) VALUES (?, ?, ?, ?, 1, ?)`,
      [uuidv4(), req.params.id, siswa_id, relasi || 'WALI', new Date().toISOString()]
    );
    await writeAuditLog(db, { user: req.user, aksi: 'LINK_ORANG_TUA_SISWA', modul: 'ORANG_TUA', record_id: String(req.params.id), data_sesudah: { siswa_id, relasi } });
    res.status(201).json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: 'Relasi orang tua & siswa ini sudah ada.' });
  }
});

// ============================================================================
// EXCEL TEMPLATE, IMPORT & EXPORT (PRD §10)
// ============================================================================
router.get('/excel/template/:entity', requireAuth, requirePermission('master:import_export', 'master:view'), async (req: AuthedRequest, res) => {
  try {
    const entity = req.params.entity as any;
    const valid = ['jenjang', 'level', 'kelas', 'siswa', 'orang_tua', 'piutang'];
    if (!valid.includes(entity)) {
      res.status(400).json({ error: 'Entity template tidak dikenali.' });
      return;
    }
    const db = await getDb();
    const { buffer, filename } = await generateExcelTemplate(db, entity, req.query.tahun_ajaran_id as string);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/excel/import/:entity', requireAuth, requirePermission('master:import_export'), upload.single('file'), async (req: AuthedRequest, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'File Excel (.xlsx) wajib diunggah.' });
      return;
    }
    const entity = req.params.entity as any;
    const db = await getDb();
    const result = await importExcelBatch(db, req.user!, entity, req.file.buffer, req.body?.tahun_ajaran_id || (req.query.tahun_ajaran_id as string));
    if (result.errors.length > 0) {
      res.status(422).json({
        error: `Validasi penuh gagal (${result.errors.length} kesalahan ditemukan). Seluruh impor dibatalkan agar data tetap konsisten.`,
        ...result,
      });
      return;
    }
    res.json({ message: `Berhasil mengimpor ${result.imported} baris data ${entity}.`, ...result });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/excel/export/:entity', requireAuth, requirePermission('master:import_export', 'laporan:export'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const entity = req.params.entity;
    let cols: Array<{ header: string; key: string; width?: number }> = [];
    let rows: any[] = [];

    if (entity === 'jenjang') {
      cols = [
        { header: 'KODE_UNIT', key: 'unit_kode', width: 14 },
        { header: 'NAMA_UNIT', key: 'unit_nama', width: 36 },
        { header: 'JENJANG', key: 'nama', width: 14 },
        { header: 'STATUS', key: 'status', width: 12 },
      ];
      rows = (await db.query<any>(`SELECT u.kode as unit_kode, u.nama as unit_nama, j.nama, j.is_active FROM master_jenjang j JOIN master_unit u ON u.id = j.unit_id ORDER BY u.kode, j.urutan`)).map((r) => ({ ...r, status: r.is_active ? 'AKTIF' : 'NONAKTIF' }));
    } else if (entity === 'level') {
      cols = [
        { header: 'KODE_UNIT', key: 'unit_kode', width: 14 },
        { header: 'NAMA_UNIT', key: 'unit_nama', width: 36 },
        { header: 'NAMA_LEVEL', key: 'nama_level', width: 22 },
        { header: 'GRADE', key: 'grade', width: 10 },
        { header: 'STATUS', key: 'status', width: 12 },
      ];
      rows = (await db.query<any>(`SELECT u.kode as unit_kode, u.nama as unit_nama, l.nama_level, l.grade, l.is_active FROM master_level l JOIN master_unit u ON u.id = l.unit_id ORDER BY u.kode, l.nama_level, l.grade`)).map((r) => ({ ...r, status: r.is_active ? 'AKTIF' : 'NONAKTIF' }));
    } else if (entity === 'siswa') {
      cols = [
        { header: 'NIS', key: 'nis', width: 16 },
        { header: 'NAMA_LENGKAP', key: 'nama_lengkap', width: 30 },
        { header: 'UNIT', key: 'unit_nama', width: 34 },
        { header: 'JENJANG', key: 'jenjang_nama', width: 12 },
        { header: 'KELAS', key: 'nama_kelas', width: 12 },
        { header: 'STATUS', key: 'status', width: 14 },
      ];
      rows = await db.query<any>(`SELECT s.nis, s.nama_lengkap, u.nama as unit_nama, j.nama as jenjang_nama, k.nama_kelas, s.status FROM master_siswa s JOIN master_unit u ON u.id = s.unit_id JOIN master_jenjang j ON j.id = s.jenjang_id LEFT JOIN data_kelas k ON k.id = s.kelas_id ORDER BY u.kode, s.nama_lengkap`);
    } else if (entity === 'piutang') {
      cols = [
        { header: 'TAHUN_AJARAN', key: 'tahun_ajaran', width: 14 },
        { header: 'UNIT', key: 'unit_kode', width: 14 },
        { header: 'NIS', key: 'nis', width: 16 },
        { header: 'SISWA', key: 'nama_lengkap', width: 28 },
        { header: 'STATUS_SISWA', key: 'siswa_status', width: 14 },
        { header: 'TAGIHAN', key: 'periode_label', width: 28 },
        { header: 'JATUH_TEMPO', key: 'jatuh_tempo', width: 14 },
        { header: 'SISA_PIUTANG', key: 'sisa_tagihan', width: 18 },
      ];
      rows = await db.query<any>(
        `SELECT ta.nama as tahun_ajaran, u.kode as unit_kode, s.nis, s.nama_lengkap, s.status as siswa_status, t.periode_label, t.jatuh_tempo, t.sisa_tagihan
         FROM tagihan t JOIN master_tahun_ajaran ta ON ta.id = t.tahun_ajaran_id JOIN master_siswa s ON s.id = t.siswa_id JOIN master_unit u ON u.id = t.unit_id
         WHERE t.sisa_tagihan > 0 AND t.status != 'DIBATALKAN' ORDER BY ta.tanggal_mulai ASC, t.jatuh_tempo ASC`
      );
    } else if (entity === 'pembayaran') {
      cols = [
        { header: 'NO_TRANSAKSI', key: 'no_transaksi', width: 26 },
        { header: 'TANGGAL', key: 'tanggal', width: 14 },
        { header: 'UNIT', key: 'unit_kode', width: 14 },
        { header: 'NIS', key: 'nis', width: 16 },
        { header: 'SISWA', key: 'nama_lengkap', width: 28 },
        { header: 'TOTAL_BAYAR', key: 'total_bayar', width: 18 },
        { header: 'STATUS', key: 'status', width: 20 },
      ];
      rows = await db.query<any>(
        `SELECT tr.no_transaksi, tr.tanggal, u.kode as unit_kode, s.nis, s.nama_lengkap, tr.total_bayar, tr.status
         FROM transaksi tr JOIN master_siswa s ON s.id = tr.siswa_id JOIN master_unit u ON u.id = tr.unit_id ORDER BY tr.created_at DESC`
      );
    } else if (entity === 'kas') {
      cols = [
        { header: 'NO_MUTASI', key: 'no_mutasi', width: 22 },
        { header: 'TANGGAL', key: 'tanggal', width: 14 },
        { header: 'JENIS', key: 'jenis_transaksi', width: 16 },
        { header: 'KATEGORI', key: 'kategori', width: 24 },
        { header: 'SUMBER', key: 'sumber', width: 24 },
        { header: 'TUJUAN', key: 'tujuan', width: 24 },
        { header: 'METODE', key: 'metode', width: 14 },
        { header: 'NOMINAL', key: 'nominal', width: 18 },
      ];
      rows = await db.query<any>(`SELECT no_mutasi, tanggal, jenis_transaksi, kategori, sumber, tujuan, metode, nominal FROM kas_mutasi ORDER BY tanggal DESC, created_at DESC`);
    } else if (entity === 'pengeluaran') {
      cols = [
        { header: 'NO_PENGAJUAN', key: 'no_pengajuan', width: 22 },
        { header: 'TANGGAL', key: 'tanggal', width: 14 },
        { header: 'UNIT', key: 'unit_kode', width: 14 },
        { header: 'KATEGORI', key: 'kategori', width: 26 },
        { header: 'DESKRIPSI', key: 'deskripsi', width: 32 },
        { header: 'PENERIMA', key: 'penerima', width: 22 },
        { header: 'NOMINAL', key: 'nominal', width: 18 },
        { header: 'STATUS', key: 'status', width: 18 },
      ];
      rows = await db.query<any>(
        `SELECT p.no_pengajuan, p.tanggal, u.kode as unit_kode, p.kategori, p.deskripsi, p.penerima, p.nominal, p.status
         FROM pengeluaran p JOIN master_unit u ON u.id = p.unit_id ORDER BY p.tanggal DESC, p.created_at DESC`
      );
    } else if (entity === 'tabungan') {
      cols = [
        { header: 'NO_MUTASI', key: 'no_mutasi', width: 22 },
        { header: 'TANGGAL', key: 'tanggal', width: 14 },
        { header: 'UNIT', key: 'unit_kode', width: 14 },
        { header: 'NIS', key: 'nis', width: 16 },
        { header: 'SISWA', key: 'siswa_nama', width: 28 },
        { header: 'JENIS_MUTASI', key: 'jenis_mutasi', width: 16 },
        { header: 'NOMINAL', key: 'nominal', width: 16 },
        { header: 'SALDO_SESUDAH', key: 'saldo_sesudah', width: 18 },
      ];
      rows = await db.query<any>(
        `SELECT tm.no_mutasi, tm.tanggal, u.kode as unit_kode, s.nis, s.nama_lengkap as siswa_nama, tm.jenis_mutasi, tm.nominal, tm.saldo_sesudah
         FROM tabungan_mutasi tm JOIN master_siswa s ON s.id = tm.siswa_id JOIN master_unit u ON u.id = tm.unit_id ORDER BY tm.created_at DESC`
      );
    } else {
      res.status(400).json({ error: 'Entity ekspor tidak dikenali.' });
      return;
    }

    const buf = await buildExportWorkbook(`EXPORT_${entity.toUpperCase()}`, cols, rows);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="SIKEU-BU_${entity.toUpperCase()}_${new Date().toISOString().slice(0, 10)}.xlsx"`);
    res.send(buf);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// PRIVATE FILE STORAGE (NON-GOOGLE DRIVE — DB/SUPABASE STORAGE)
// ============================================================================
router.post('/files/upload', requireAuth, upload.single('file'), async (req: AuthedRequest, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'File wajib diunggah.' });
      return;
    }
    const db = await getDb();
    const id = uuidv4();
    const category = String(req.body?.category || 'BUKTI_TRANSFER');
    const dataBase64 = req.file.buffer.toString('base64');

    await db.run(
      `INSERT INTO file_storage (id, filename, mime_type, size_bytes, category, uploaded_by, data_base64, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, req.file.originalname, req.file.mimetype, req.file.size, category, req.user!.id, dataBase64, new Date().toISOString()]
    );
    res.status(201).json({ id, filename: req.file.originalname, size_bytes: req.file.size, mime_type: req.file.mimetype });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/files/:id', requireAuth, async (req, res) => {
  const db = await getDb();
  const file = await db.get<any>(`SELECT * FROM file_storage WHERE id = ?`, [req.params.id]);
  if (!file) {
    res.status(404).json({ error: 'File tidak ditemukan.' });
    return;
  }
  const buf = Buffer.from(file.data_base64 || '', 'base64');
  res.setHeader('Content-Type', file.mime_type);
  res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
  res.send(buf);
});

// ============================================================================
// AUDIT LOG (PRD §28 — Immutable)
// ============================================================================
router.get('/audit-log', requireAuth, requirePermission('audit:view'), async (req, res) => {
  const db = await getDb();
  const { modul, aksi, limit } = req.query as Record<string, string>;
  const clauses: string[] = [];
  const params: any[] = [];
  if (modul && modul !== 'ALL') {
    clauses.push('modul = ?');
    params.push(modul);
  }
  if (aksi && aksi.trim()) {
    clauses.push('LOWER(aksi) LIKE ?');
    params.push(`%${aksi.trim().toLowerCase()}%`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const maxRows = Math.min(500, Math.max(10, Number(limit || 150)));
  const rows = await db.query<any>(`SELECT * FROM master_audit_log ${where} ORDER BY waktu DESC LIMIT ${maxRows}`, params);
  res.json(rows);
});

// ============================================================================
// BACKUP & RESTORE (PRD §29 — Non-Google Drive Cloud/DB JSON Snapshots + SHA-256)
// ============================================================================
const BACKUP_TABLES = [
  'master_pengaturan',
  'master_unit',
  'master_jenjang',
  'master_level',
  'master_roles',
  'master_tahun_ajaran',
  'master_siswa',
  'master_orang_tua',
  'master_relasi_orang_tua',
  'data_kelas',
  'keanggotaan_siswa',
  'master_jenis_pembayaran',
  'tarif_pendidikan',
  'riwayat_tarif',
  'potongan_keringanan',
  'tagihan',
  'jadwal_cicilan',
  'transaksi',
  'transaksi_metode',
  'alokasi_pembayaran',
  'tabungan_mutasi',
  'kas_mutasi',
  'penutupan_kas',
  'pengeluaran',
  'kwitansi',
  'whatsapp_logs',
];

router.get('/backup', requireAuth, requirePermission('backup:manage'), async (_req, res) => {
  const db = await getDb();
  const rows = await db.query<any>(
    `SELECT id, nama_file, created_by, created_at, size_bytes, sha256, storage_type, notes
     FROM backup_snapshots ORDER BY created_at DESC`
  );
  res.json({ database: db.storageInfo(), snapshots: rows });
});

router.post('/backup', requireAuth, requirePermission('backup:manage'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const payload: Record<string, any[]> = {};
    for (const table of BACKUP_TABLES) {
      payload[table] = await db.query<any>(`SELECT * FROM ${table}`);
    }
    const jsonStr = JSON.stringify({ version: 'SIKEU-BU-1.2', exported_at: new Date().toISOString(), tables: payload });
    const sha256 = crypto.createHash('sha256').update(jsonStr).digest('hex');
    const id = uuidv4();
    const now = new Date().toISOString();
    const namaFile = `BACKUP_SIKEU-BU_${now.replace(/[:.]/g, '-').slice(0, 19)}.json`;

    await db.run(
      `INSERT INTO backup_snapshots (id, nama_file, created_by, created_at, size_bytes, sha256, storage_type, notes, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, namaFile, req.user!.username, now, Buffer.byteLength(jsonStr, 'utf8'), sha256, db.dialect.toUpperCase(), req.body?.notes || 'Backup penuh Master + Tahun Ajaran', jsonStr]
    );

    await writeAuditLog(db, {
      user: req.user,
      aksi: 'CREATE_BACKUP',
      modul: 'BACKUP',
      record_id: id,
      data_sesudah: { nama_file: namaFile, sha256, size_bytes: Buffer.byteLength(jsonStr, 'utf8') },
      keterangan: `Backup snapshot ${namaFile} dibuat (SHA-256 terverifikasi)`,
    });

    res.status(201).json({ id, nama_file: namaFile, sha256, size_bytes: Buffer.byteLength(jsonStr, 'utf8'), created_at: now });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/backup/:id/download', requireAuth, requirePermission('backup:manage'), async (req, res) => {
  const db = await getDb();
  const snap = await db.get<any>(`SELECT * FROM backup_snapshots WHERE id = ?`, [req.params.id]);
  if (!snap) {
    res.status(404).json({ error: 'Backup tidak ditemukan.' });
    return;
  }
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="${snap.nama_file}"`);
  res.send(snap.payload_json);
});

router.post('/backup/:id/verify', requireAuth, requirePermission('backup:manage'), async (req: AuthedRequest, res) => {
  const db = await getDb();
  const snap = await db.get<any>(`SELECT * FROM backup_snapshots WHERE id = ?`, [req.params.id]);
  if (!snap) {
    res.status(404).json({ error: 'Backup tidak ditemukan.' });
    return;
  }
  const actualHash = crypto.createHash('sha256').update(snap.payload_json).digest('hex');
  const parsed = JSON.parse(snap.payload_json);
  const tableCounts = Object.fromEntries(Object.entries(parsed.tables || {}).map(([k, v]: any) => [k, Array.isArray(v) ? v.length : 0]));
  const intact = actualHash === snap.sha256;

  await writeAuditLog(db, {
    user: req.user,
    aksi: 'VERIFY_BACKUP',
    modul: 'BACKUP',
    record_id: snap.id,
    data_sesudah: { intact, sha256: actualHash },
    keterangan: `Verifikasi integritas backup ${snap.nama_file}: ${intact ? 'VALID' : 'CORRUPT'}`,
  });

  res.json({ intact, expected_sha256: snap.sha256, actual_sha256: actualHash, table_counts: tableCounts });
});

// Guarded Backup Restore (PRD §29.2 — verifies SHA-256, requires confirmation phrase, logs to Audit Log)
router.post('/backup/:id/restore', requireAuth, requirePermission('backup:manage'), async (req: AuthedRequest, res) => {
  try {
    const { confirm_phrase, alasan } = req.body || {};
    if (confirm_phrase !== 'RESTORE-SIKEU-BU') {
      res.status(400).json({ error: 'Konfirmasi gagal. Ketik tepat "RESTORE-SIKEU-BU" untuk melanjutkan pemulihan.' });
      return;
    }
    const db = await getDb();
    const snap = await db.get<any>(`SELECT * FROM backup_snapshots WHERE id = ?`, [req.params.id]);
    if (!snap) {
      res.status(404).json({ error: 'Snapshot backup tidak ditemukan.' });
      return;
    }
    const actualHash = crypto.createHash('sha256').update(snap.payload_json).digest('hex');
    if (actualHash !== snap.sha256) {
      res.status(400).json({ error: 'Integritas file backup gagal (SHA-256 tidak cocok). Pemulihan dibatalkan.' });
      return;
    }
    const parsed = JSON.parse(snap.payload_json);
    const tablesData: Record<string, any[]> = parsed.tables || {};
    let restoredRows = 0;

    // Master tables referenced by master_pengguna use UPSERT so active user FKs never break
    const upsertTables: Array<{ name: string; pk: string }> = [
      { name: 'master_pengaturan', pk: 'id' },
      { name: 'master_roles', pk: 'code' },
      { name: 'master_unit', pk: 'id' },
      { name: 'master_jenjang', pk: 'id' },
      { name: 'master_level', pk: 'id' },
      { name: 'master_tahun_ajaran', pk: 'id' },
      { name: 'master_jenis_pembayaran', pk: 'id' },
    ];
    const replaceTables = BACKUP_TABLES.filter((t) => !upsertTables.some((u) => u.name === t));

    await db.transaction(async (tx) => {
      // 1. Delete operational/child tables in reverse FK order
      for (const table of [...replaceTables].reverse()) {
        if (Array.isArray(tablesData[table])) {
          await tx.run(`DELETE FROM ${table}`);
        }
      }
      // 2. Upsert master reference tables safely
      for (const { name, pk } of upsertTables) {
        const rows = tablesData[name];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        for (const row of rows) {
          const keys = Object.keys(row);
          const placeholders = keys.map(() => '?').join(', ');
          const updates = keys.filter((k) => k !== pk).map((k) => `${k} = EXCLUDED.${k}`).join(', ');
          await tx.run(
            `INSERT INTO ${name} (${keys.join(', ')}) VALUES (${placeholders}) ON CONFLICT (${pk}) DO UPDATE SET ${updates}`,
            keys.map((k) => row[k])
          );
          restoredRows++;
        }
      }
      // 3. Re-insert operational tables in forward FK order
      for (const table of replaceTables) {
        const rows = tablesData[table];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        for (const row of rows) {
          const keys = Object.keys(row);
          const placeholders = keys.map(() => '?').join(', ');
          await tx.run(
            `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${placeholders})`,
            keys.map((k) => row[k])
          );
          restoredRows++;
        }
      }
      await writeAuditLog(tx, {
        user: req.user,
        aksi: 'RESTORE_BACKUP',
        modul: 'BACKUP',
        record_id: snap.id,
        data_sesudah: { nama_file: snap.nama_file, restored_rows: restoredRows, alasan },
        keterangan: `Pemulihan database dari ${snap.nama_file} (${restoredRows} baris) oleh ${req.user!.username}. Alasan: ${alasan || '-'}`,
      });
    });

    res.json({ ok: true, restored_rows: restoredRows, nama_file: snap.nama_file });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
