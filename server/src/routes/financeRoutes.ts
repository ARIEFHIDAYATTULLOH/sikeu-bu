import { Router } from 'express';
import QRCode from 'qrcode';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db/adapter.js';
import { AuthedRequest, requireAuth, requirePermission, resolveScopedUnit } from '../middleware/auth.js';
import { assertYearEditable, writeAuditLog } from '../services/authService.js';
import {
  cancelInstallmentPackage,
  createPaymentTransaction,
  createSavingsMutation,
  decideExpense,
  deleteBill,
  editBill,
  editPaymentTransaction,
  generateAnnualInstallmentPackage,
  generateMandatoryBillsForStudent,
  generateMonthlySppBills,
  getStudentSavingsBalance,
  prepareWhatsAppForSavings,
  prepareWhatsAppForTransaction,
  reverseTransaction,
  verifyTransferTransaction,
} from '../services/financeService.js';
import { generateReceiptF4PdfBuffer } from '../services/pdfReceiptService.js';

const router = Router();

// ============================================================================
// MASTER JENIS PEMBAYARAN, TARIF & RIWAYAT TARIF (PRD §14)
// ============================================================================
router.get('/jenis-pembayaran', requireAuth, async (req: AuthedRequest, res) => {
  const db = await getDb();
  const unitId = (req.query.unit_id as string) || '';
  const includeInactive = req.query.include_inactive === '1';
  const clauses: string[] = [];
  const params: any[] = [];
  if (!includeInactive) {
    clauses.push('jp.is_active = 1');
  }
  if (unitId && unitId !== 'ALL') {
    clauses.push('(jp.unit_id IS NULL OR jp.unit_id = ?)');
    params.push(unitId);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.query<any>(
    `SELECT jp.*, u.kode as unit_kode, u.nama as unit_nama
     FROM master_jenis_pembayaran jp
     LEFT JOIN master_unit u ON u.id = jp.unit_id
     ${where}
     ORDER BY jp.is_wajib DESC, jp.kode ASC`,
    params
  );
  res.json(rows);
});

router.post('/jenis-pembayaran', requireAuth, requirePermission('tarif:write', 'tagihan:write'), async (req: AuthedRequest, res) => {
  try {
    const { kode, nama, sifat, unit_id, eligible_potongan_khusus, is_wajib, kategori_wajib } = req.body || {};
    if (!kode || !nama) {
      res.status(400).json({ error: 'Kode dan nama jenis pembayaran wajib diisi.' });
      return;
    }
    const db = await getDb();
    const cleanKode = String(kode).toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const id = `JP-${cleanKode}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
    const existingKode = await db.get<any>(`SELECT id FROM master_jenis_pembayaran WHERE kode = ?`, [cleanKode]);
    if (existingKode) {
      res.status(400).json({ error: `Kode jenis pembayaran "${cleanKode}" sudah digunakan.` });
      return;
    }
    await db.run(
      `INSERT INTO master_jenis_pembayaran (id, kode, nama, sifat, unit_id, is_wajib, kategori_wajib, eligible_potongan_khusus, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        id,
        cleanKode,
        String(nama).trim(),
        sifat || 'SEKALI',
        unit_id && unit_id !== 'ALL' ? unit_id : null,
        is_wajib ? 1 : 0,
        kategori_wajib || 'OPSIONAL',
        eligible_potongan_khusus !== false ? 1 : 0,
      ]
    );
    await writeAuditLog(db, { user: req.user, aksi: 'CREATE_JENIS_PEMBAYARAN', modul: 'TARIF', record_id: id, data_sesudah: req.body });
    res.status(201).json({ id, kode: cleanKode });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/jenis-pembayaran/:id', requireAuth, requirePermission('tarif:write', 'tagihan:write'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const before = await db.get<any>(`SELECT * FROM master_jenis_pembayaran WHERE id = ?`, [req.params.id]);
    if (!before) {
      res.status(404).json({ error: 'Jenis pembayaran tidak ditemukan.' });
      return;
    }
    const b = req.body || {};
    const newUnitId = b.unit_id === undefined ? before.unit_id : (b.unit_id && b.unit_id !== 'ALL' ? b.unit_id : null);
    await db.run(
      `UPDATE master_jenis_pembayaran
       SET nama = ?, sifat = ?, unit_id = ?, is_wajib = ?, kategori_wajib = ?, eligible_potongan_khusus = ?, is_active = ?
       WHERE id = ?`,
      [
        b.nama !== undefined ? String(b.nama).trim() : before.nama,
        b.sifat ?? before.sifat,
        newUnitId,
        b.is_wajib !== undefined ? (b.is_wajib ? 1 : 0) : before.is_wajib,
        b.kategori_wajib ?? before.kategori_wajib ?? 'OPSIONAL',
        b.eligible_potongan_khusus !== undefined ? (b.eligible_potongan_khusus ? 1 : 0) : before.eligible_potongan_khusus,
        b.is_active !== undefined ? (b.is_active ? 1 : 0) : before.is_active,
        before.id,
      ]
    );
    const after = await db.get<any>(`SELECT * FROM master_jenis_pembayaran WHERE id = ?`, [before.id]);
    await writeAuditLog(db, { user: req.user, aksi: 'UPDATE_JENIS_PEMBAYARAN', modul: 'TARIF', record_id: before.id, data_sebelum: before, data_sesudah: after });
    res.json(after);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/jenis-pembayaran/:id', requireAuth, requirePermission('tarif:write', 'tagihan:write'), async (req: AuthedRequest, res) => {
  try {
    const id = String(req.params.id);
    if (['JP-SPP', 'JP-UP', 'JP-UB', 'JP-DU'].includes(id)) {
      res.status(400).json({ error: 'Jenis pembayaran wajib inti (SPP, Uang Pangkal, Uang Bangunan, Daftar Ulang) tidak dapat dihapus.' });
      return;
    }
    const db = await getDb();
    const usedBill = await db.get<{ cnt: number }>(`SELECT COUNT(*) as cnt FROM tagihan WHERE jenis_pembayaran_id = ?`, [id]);
    const usedTarif = await db.get<{ cnt: number }>(`SELECT COUNT(*) as cnt FROM tarif_pendidikan WHERE jenis_pembayaran_id = ?`, [id]);
    if ((Number(usedBill?.cnt || 0) + Number(usedTarif?.cnt || 0)) > 0) {
      await db.run(`UPDATE master_jenis_pembayaran SET is_active = 0 WHERE id = ?`, [id]);
      await writeAuditLog(db, { user: req.user, aksi: 'DEACTIVATE_JENIS_PEMBAYARAN', modul: 'TARIF', record_id: id, keterangan: 'Dinonaktifkan karena sudah digunakan di tarif/tagihan' });
      res.json({ deactivated: true });
      return;
    }
    await db.run(`DELETE FROM master_jenis_pembayaran WHERE id = ?`, [id]);
    await writeAuditLog(db, { user: req.user, aksi: 'DELETE_JENIS_PEMBAYARAN', modul: 'TARIF', record_id: id });
    res.json({ deleted: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/tarif', requireAuth, async (req: AuthedRequest, res) => {
  const db = await getDb();
  const taId = req.query.tahun_ajaran_id as string;
  const unitId = resolveScopedUnit(req.user!, req.query.unit_id as string);
  const clauses: string[] = [];
  const params: any[] = [];
  if (taId) {
    clauses.push('t.tahun_ajaran_id = ?');
    params.push(taId);
  }
  if (unitId) {
    clauses.push('t.unit_id = ?');
    params.push(unitId);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.query<any>(
    `SELECT t.*, u.kode as unit_kode, u.nama as unit_nama, j.nama as jenjang_nama,
            l.nama_level, l.grade, jp.kode as jenis_kode, jp.nama as jenis_nama
     FROM tarif_pendidikan t
     JOIN master_unit u ON u.id = t.unit_id
     JOIN master_jenjang j ON j.id = t.jenjang_id
     JOIN master_level l ON l.id = t.level_id
     JOIN master_jenis_pembayaran jp ON jp.id = t.jenis_pembayaran_id
     ${where}
     ORDER BY u.kode, j.urutan, l.nama_level, l.grade, jp.kode`,
    params
  );
  res.json(rows);
});

router.post('/tarif', requireAuth, requirePermission('tarif:write'), async (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    if (!b.tahun_ajaran_id || !b.unit_id || !b.jenjang_id || !b.level_id || !b.jenis_pembayaran_id || !b.nominal) {
      res.status(400).json({ error: 'Semua kolom matriks tarif wajib diisi.' });
      return;
    }
    const db = await getDb();
    await assertYearEditable(db, b.tahun_ajaran_id);
    const id = uuidv4();
    const now = new Date().toISOString();
    await db.run(
      `INSERT INTO tarif_pendidikan (id, tahun_ajaran_id, unit_id, jenjang_id, level_id, jenis_pembayaran_id, nominal, tanggal_efektif, is_active, created_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [id, b.tahun_ajaran_id, b.unit_id, b.jenjang_id, b.level_id, b.jenis_pembayaran_id, Number(b.nominal), b.tanggal_efektif || now.slice(0, 10), req.user!.id, now]
    );
    await writeAuditLog(db, { user: req.user, aksi: 'CREATE_TARIF', modul: 'TARIF', record_id: id, data_sesudah: b });
    res.status(201).json({ id });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Update tariff with mandatory history & reason — does NOT auto-alter past issued bills (PRD §14.3)
router.put('/tarif/:id', requireAuth, requirePermission('tarif:write'), async (req: AuthedRequest, res) => {
  try {
    const { nominal, tanggal_efektif, alasan } = req.body || {};
    if (!alasan || !String(alasan).trim()) {
      res.status(400).json({ error: 'Alasan perubahan tarif wajib diisi sesuai PRD §14.3.' });
      return;
    }
    const db = await getDb();
    const before = await db.get<any>(`SELECT * FROM tarif_pendidikan WHERE id = ?`, [req.params.id]);
    if (!before) {
      res.status(404).json({ error: 'Tarif tidak ditemukan.' });
      return;
    }
    await assertYearEditable(db, before.tahun_ajaran_id);
    const now = new Date().toISOString();

    await db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO riwayat_tarif (id, tarif_id, nominal_sebelum, nominal_baru, tanggal_efektif, diubah_oleh, waktu_perubahan, alasan)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [uuidv4(), before.id, Number(before.nominal), Number(nominal), tanggal_efektif || now.slice(0, 10), req.user!.username, now, alasan]
      );
      await tx.run(
        `UPDATE tarif_pendidikan SET nominal = ?, tanggal_efektif = ?, updated_at = ? WHERE id = ?`,
        [Number(nominal), tanggal_efektif || before.tanggal_efektif, now, before.id]
      );
      await writeAuditLog(tx, {
        user: req.user,
        aksi: 'UPDATE_TARIF',
        modul: 'TARIF',
        record_id: before.id,
        data_sebelum: before,
        data_sesudah: { nominal: Number(nominal), tanggal_efektif, alasan },
        keterangan: `Perubahan tarif dari Rp${Number(before.nominal).toLocaleString('id-ID')} menjadi Rp${Number(nominal).toLocaleString('id-ID')}: ${alasan}`,
      });
    });
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/tarif/:id/riwayat', requireAuth, async (req, res) => {
  const db = await getDb();
  res.json(await db.query(`SELECT * FROM riwayat_tarif WHERE tarif_id = ? ORDER BY waktu_perubahan DESC`, [req.params.id]));
});

// ============================================================================
// POTONGAN & KERINGANAN (PRD §15 — Max 1 special discount/student/period, SPP & UB only)
// ============================================================================
router.get('/potongan', requireAuth, async (req, res) => {
  const db = await getDb();
  const taId = req.query.tahun_ajaran_id as string;
  const rows = await db.query<any>(
    `SELECT p.*, s.nis, s.nama_lengkap as siswa_nama, u.kode as unit_kode,
            u1.nama_lengkap as pengusul_nama, u2.nama_lengkap as penyetuju_nama
     FROM potongan_keringanan p
     JOIN master_siswa s ON s.id = p.siswa_id
     JOIN master_unit u ON u.id = s.unit_id
     LEFT JOIN master_pengguna u1 ON u1.id = p.pengusul_id
     LEFT JOIN master_pengguna u2 ON u2.id = p.penyetuju_id
     ${taId ? 'WHERE p.tahun_ajaran_id = ?' : ''}
     ORDER BY p.created_at DESC`,
    taId ? [taId] : []
  );
  res.json(rows);
});

router.post('/potongan', requireAuth, requirePermission('potongan:manage'), async (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    if (!b.tahun_ajaran_id || !b.siswa_id || !b.kategori || !b.nilai_potongan || !b.alasan) {
      res.status(400).json({ error: 'Siswa, kategori, nilai potongan, dan alasan wajib diisi.' });
      return;
    }
    const db = await getDb();
    await assertYearEditable(db, b.tahun_ajaran_id);

    // PRD §15 Rule 1: Only 1 active special discount category per student per period
    const existing = await db.get<any>(
      `SELECT id, kategori FROM potongan_keringanan WHERE siswa_id = ? AND tahun_ajaran_id = ? AND status = 'APPROVED'`,
      [b.siswa_id, b.tahun_ajaran_id]
    );
    if (existing) {
      res.status(400).json({
        error: `Siswa sudah memiliki potongan aktif (${existing.kategori}) pada tahun ajaran ini. Sesuai PRD §15, hanya satu kategori potongan khusus yang berlaku per siswa per periode.`,
      });
      return;
    }

    const id = uuidv4();
    const now = new Date().toISOString();
    await db.run(
      `INSERT INTO potongan_keringanan (id, tahun_ajaran_id, siswa_id, kategori, tipe_potongan, nilai_potongan, berlaku_spp, berlaku_bangunan, jenis_keringanan, periode_mulai, periode_selesai, alasan, pengusul_id, penyetuju_id, status, waktu_persetujuan, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED', ?, ?)`,
      [
        id,
        b.tahun_ajaran_id,
        b.siswa_id,
        b.kategori,
        b.tipe_potongan || 'PERSEN',
        Number(b.nilai_potongan),
        b.berlaku_spp !== false ? 1 : 0,
        b.berlaku_bangunan !== false ? 1 : 0,
        b.jenis_keringanan || 'KHUSUS',
        b.periode_mulai || '2026-07-01',
        b.periode_selesai || '2027-06-30',
        b.alasan,
        req.user!.id,
        req.user!.id,
        now,
        now,
      ]
    );
    await writeAuditLog(db, { user: req.user, aksi: 'CREATE_POTONGAN', modul: 'POTONGAN', record_id: id, data_sesudah: b, keterangan: `Potongan ${b.kategori} diberikan (berlaku SPP & Uang Bangunan, tidak termasuk Uang Pangkal)` });
    res.status(201).json({ id });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// TAGIHAN SISWA, SPP BULANAN & PAKET CICILAN 1–6 TERMIN (PRD §16 & §17)
// ============================================================================
router.get('/tagihan', requireAuth, async (req: AuthedRequest, res) => {
  const db = await getDb();
  const { tahun_ajaran_id, siswa_id, status, only_unpaid } = req.query as Record<string, string>;
  const unitId = resolveScopedUnit(req.user!, req.query.unit_id as string);
  const clauses: string[] = [];
  const params: any[] = [];
  if (tahun_ajaran_id && tahun_ajaran_id !== 'ALL') {
    clauses.push('t.tahun_ajaran_id = ?');
    params.push(tahun_ajaran_id);
  }
  if (unitId) {
    clauses.push('t.unit_id = ?');
    params.push(unitId);
  }
  if (siswa_id) {
    clauses.push('t.siswa_id = ?');
    params.push(siswa_id);
  }
  if (status && status !== 'ALL') {
    clauses.push('t.status = ?');
    params.push(status);
  }
  if (only_unpaid === '1') {
    clauses.push("t.sisa_tagihan > 0 AND t.status != 'DIBATALKAN'");
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.query<any>(
    `SELECT t.*, s.nis, s.nama_lengkap as siswa_nama, s.status as siswa_status,
            u.kode as unit_kode, u.nama as unit_nama, k.nama_kelas,
            ta.nama as tahun_ajaran, jp.kode as jenis_kode, jp.nama as jenis_nama
     FROM tagihan t
     JOIN master_siswa s ON s.id = t.siswa_id
     JOIN master_unit u ON u.id = t.unit_id
     LEFT JOIN data_kelas k ON k.id = t.kelas_id
     JOIN master_tahun_ajaran ta ON ta.id = t.tahun_ajaran_id
     JOIN master_jenis_pembayaran jp ON jp.id = t.jenis_pembayaran_id
     ${where}
     ORDER BY ta.tanggal_mulai ASC, t.jatuh_tempo ASC, s.nama_lengkap ASC`,
    params
  );
  res.json(rows);
});

router.post('/tagihan/generate-spp', requireAuth, requirePermission('tagihan:write'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const result = await generateMonthlySppBills(db, req.user!, req.body);
    res.status(201).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Batch Generate Monthly SPP for 1 Class, 1 Unit, or All Active Students (Paket B)
router.post('/tagihan/generate-spp-massal', requireAuth, requirePermission('tagihan:write'), async (req: AuthedRequest, res) => {
  try {
    const { tahun_ajaran_id, unit_id, kelas_id, bulan_mulai, bulan_selesai } = req.body || {};
    if (!tahun_ajaran_id) {
      res.status(400).json({ error: 'Tahun ajaran wajib dipilih.' });
      return;
    }
    const db = await getDb();
    await assertYearEditable(db, tahun_ajaran_id);

    const clauses = ["status = 'AKTIF'"];
    const params: any[] = [];
    const scopedUnit = resolveScopedUnit(req.user!, unit_id);
    if (scopedUnit) {
      clauses.push('unit_id = ?');
      params.push(scopedUnit);
    }
    if (kelas_id && kelas_id !== 'ALL') {
      clauses.push('kelas_id = ?');
      params.push(kelas_id);
    }

    const students = await db.query<any>(`SELECT id, nama_lengkap FROM master_siswa WHERE ${clauses.join(' AND ')}`, params);
    let totalBills = 0;
    let affectedStudents = 0;
    for (const s of students) {
      const r = await generateMonthlySppBills(db, req.user!, {
        tahun_ajaran_id,
        siswa_id: s.id,
        bulan_mulai,
        bulan_selesai,
      });
      if (r.created_count > 0) {
        totalBills += r.created_count;
        affectedStudents++;
      }
    }

    res.status(201).json({
      students_scanned: students.length,
      students_billed: affectedStudents,
      created_count: totalBills,
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/tagihan/generate-paket', requireAuth, requirePermission('tagihan:write', 'tagihan:edit'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const result = await generateAnnualInstallmentPackage(db, req.user!, req.body);
    res.status(201).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Generate mandatory bills per grade rule:
// Kelas A, 1, 7 -> SPP (12 bln) + Uang Pangkal + Uang Bangunan
// Kelas B, 2-6, 8-9 -> SPP (12 bln) + Daftar Ulang (Kenaikan Kelas)
router.post('/tagihan/generate-wajib', requireAuth, requirePermission('tagihan:write'), async (req: AuthedRequest, res) => {
  try {
    const { tahun_ajaran_id, siswa_id, unit_id, kelas_id, bulan_mulai, bulan_selesai } = req.body || {};
    if (!tahun_ajaran_id) {
      res.status(400).json({ error: 'Tahun ajaran wajib dipilih.' });
      return;
    }
    const db = await getDb();
    await assertYearEditable(db, tahun_ajaran_id);

    if (siswa_id) {
      const r = await generateMandatoryBillsForStudent(db, req.user!, {
        tahun_ajaran_id,
        siswa_id,
        bulan_mulai,
        bulan_selesai,
      });
      res.status(201).json({ students_scanned: 1, students_billed: r.created_count > 0 ? 1 : 0, ...r });
      return;
    }

    const clauses = ["status = 'AKTIF'"];
    const params: any[] = [];
    const scopedUnit = resolveScopedUnit(req.user!, unit_id);
    if (scopedUnit) {
      clauses.push('unit_id = ?');
      params.push(scopedUnit);
    }
    if (kelas_id && kelas_id !== 'ALL') {
      clauses.push('kelas_id = ?');
      params.push(kelas_id);
    }
    const students = await db.query<any>(`SELECT id, nama_lengkap FROM master_siswa WHERE ${clauses.join(' AND ')}`, params);
    let totalBills = 0;
    let affectedStudents = 0;
    for (const s of students) {
      const r = await generateMandatoryBillsForStudent(db, req.user!, {
        tahun_ajaran_id,
        siswa_id: s.id,
        bulan_mulai,
        bulan_selesai,
      });
      if (r.created_count > 0) {
        totalBills += r.created_count;
        affectedStudents++;
      }
    }
    res.status(201).json({
      students_scanned: students.length,
      students_billed: affectedStudents,
      created_count: totalBills,
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Assign custom/optional bill (e.g., Kelas Khusus, Study Tour) to selected students
router.post('/tagihan/assign-batch', requireAuth, requirePermission('tagihan:write'), async (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const siswaIds: string[] = Array.isArray(b.siswa_ids) ? b.siswa_ids : [];
    if (!b.tahun_ajaran_id || !b.jenis_pembayaran_id || !b.periode_label || !b.nominal_awal || siswaIds.length === 0) {
      res.status(400).json({ error: 'Tahun ajaran, jenis pembayaran, label, nominal, dan minimal 1 siswa wajib dipilih.' });
      return;
    }
    const db = await getDb();
    await assertYearEditable(db, b.tahun_ajaran_id);
    const jp = await db.get<any>(`SELECT * FROM master_jenis_pembayaran WHERE id = ?`, [b.jenis_pembayaran_id]);
    if (!jp) {
      res.status(404).json({ error: 'Jenis pembayaran tidak ditemukan.' });
      return;
    }
    const nomAwal = Number(b.nominal_awal);
    const nomPot = jp.kode === 'UANG_PANGKAL' ? 0 : Number(b.nominal_potongan || 0);
    const nomNet = Math.max(0, nomAwal - nomPot);
    const dueDate = b.jatuh_tempo || new Date().toISOString().slice(0, 10);
    const now = new Date().toISOString();
    let created = 0;

    await db.transaction(async (tx) => {
      for (const sid of siswaIds) {
        const siswa = await tx.get<any>(`SELECT * FROM master_siswa WHERE id = ?`, [sid]);
        if (!siswa) continue;
        const id = uuidv4();
        await tx.run(
          `INSERT INTO tagihan (id, tahun_ajaran_id, siswa_id, unit_id, kelas_id, jenis_pembayaran_id, skema, periode_bulan, periode_label, jatuh_tempo, nominal_awal, nominal_potongan, nominal_tagihan, nominal_terbayar, sisa_tagihan, status, is_piutang_lama, catatan, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'BELUM_LUNAS', 0, ?, ?)`,
          [
            id,
            b.tahun_ajaran_id,
            siswa.id,
            siswa.unit_id,
            siswa.kelas_id,
            b.jenis_pembayaran_id,
            jp.sifat || 'SEKALI',
            dueDate.slice(0, 7),
            String(b.periode_label).trim(),
            dueDate,
            nomAwal,
            nomPot,
            nomNet,
            nomNet,
            b.catatan || `Pembebanan ${jp.nama}`,
            now,
          ]
        );
        created++;
      }
      await writeAuditLog(tx, {
        user: req.user,
        aksi: 'ASSIGN_TAGIHAN_TAMBAHAN',
        modul: 'TAGIHAN',
        record_id: b.jenis_pembayaran_id,
        data_sesudah: { jenis: jp.nama, periode_label: b.periode_label, nominal: nomNet, siswa_count: created },
        keterangan: `Pembebanan "${b.periode_label}" (${jp.nama}) Rp${nomNet.toLocaleString('id-ID')} kepada ${created} siswa terpilih`,
      });
    });

    res.status(201).json({ created_count: created });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/tagihan/:id', requireAuth, requirePermission('tagihan:edit', 'tagihan:write'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const updated = await editBill(db, req.user!, String(req.params.id), req.body || {});
    res.json(updated);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/tagihan/:id', requireAuth, requirePermission('tagihan:edit', 'tagihan:write'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const result = await deleteBill(db, req.user!, String(req.params.id), req.body?.alasan || (req.query.alasan as string));
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/paket-cicilan', requireAuth, async (req: AuthedRequest, res) => {
  const db = await getDb();
  const { tahun_ajaran_id, siswa_id } = req.query as Record<string, string>;
  const unitId = resolveScopedUnit(req.user!, req.query.unit_id as string);
  const clauses: string[] = [];
  const params: any[] = [];
  if (tahun_ajaran_id && tahun_ajaran_id !== 'ALL') {
    clauses.push('jc.tahun_ajaran_id = ?');
    params.push(tahun_ajaran_id);
  }
  if (siswa_id) {
    clauses.push('jc.siswa_id = ?');
    params.push(siswa_id);
  }
  if (unitId) {
    clauses.push('s.unit_id = ?');
    params.push(unitId);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.query<any>(
    `SELECT jc.*, s.nis, s.nama_lengkap as siswa_nama, u.kode as unit_kode, u.nama as unit_nama, k.nama_kelas, ta.nama as tahun_ajaran
     FROM jadwal_cicilan jc
     JOIN master_siswa s ON s.id = jc.siswa_id
     JOIN master_unit u ON u.id = s.unit_id
     LEFT JOIN data_kelas k ON k.id = s.kelas_id
     JOIN master_tahun_ajaran ta ON ta.id = jc.tahun_ajaran_id
     ${where}
     ORDER BY jc.created_at DESC, jc.termin_ke ASC`,
    params
  );
  res.json(rows);
});

router.delete('/paket-cicilan/:paketId', requireAuth, requirePermission('tagihan:edit', 'tagihan:write'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const result = await cancelInstallmentPackage(db, req.user!, String(req.params.paketId));
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/tagihan', requireAuth, requirePermission('tagihan:write'), async (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    if (!b.tahun_ajaran_id || !b.siswa_id || !b.jenis_pembayaran_id || !b.periode_label || !b.nominal_awal) {
      res.status(400).json({ error: 'Tahun ajaran, siswa, jenis pembayaran, label periode, dan nominal wajib diisi.' });
      return;
    }
    const db = await getDb();
    if (!b.is_piutang_lama) {
      await assertYearEditable(db, b.tahun_ajaran_id);
    }
    const siswa = await db.get<any>(`SELECT * FROM master_siswa WHERE id = ?`, [b.siswa_id]);
    if (!siswa) {
      res.status(404).json({ error: 'Siswa tidak ditemukan.' });
      return;
    }
    const jp = await db.get<any>(`SELECT * FROM master_jenis_pembayaran WHERE id = ?`, [b.jenis_pembayaran_id]);
    const nomAwal = Number(b.nominal_awal);
    // Uang Pangkal does not receive special potongan (PRD §15)
    const nomPot = jp?.kode === 'UANG_PANGKAL' ? 0 : Number(b.nominal_potongan || 0);
    const nomNet = Math.max(0, nomAwal - nomPot);
    const id = uuidv4();

    await db.run(
      `INSERT INTO tagihan (id, tahun_ajaran_id, siswa_id, unit_id, kelas_id, jenis_pembayaran_id, skema, periode_bulan, periode_label, jatuh_tempo, nominal_awal, nominal_potongan, nominal_tagihan, nominal_terbayar, sisa_tagihan, status, is_piutang_lama, catatan, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'BELUM_LUNAS', ?, ?, ?)`,
      [
        id,
        b.tahun_ajaran_id,
        siswa.id,
        siswa.unit_id,
        siswa.kelas_id,
        b.jenis_pembayaran_id,
        b.skema || 'BULANAN',
        b.periode_bulan || (b.jatuh_tempo || '2026-07-10').slice(0, 7),
        b.periode_label,
        b.jatuh_tempo || '2026-07-10',
        nomAwal,
        nomPot,
        nomNet,
        nomNet,
        b.is_piutang_lama ? 1 : 0,
        b.catatan || null,
        new Date().toISOString(),
      ]
    );
    await writeAuditLog(db, { user: req.user, aksi: 'CREATE_TAGIHAN', modul: 'TAGIHAN', record_id: id, data_sesudah: b });
    res.status(201).json({ id });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// TRANSAKSI PEMBAYARAN, VERIFIKASI TRANSFER & REVERSAL (PRD §19)
// ============================================================================
router.get('/transaksi', requireAuth, async (req: AuthedRequest, res) => {
  const db = await getDb();
  const { tahun_ajaran_id, status, siswa_id } = req.query as Record<string, string>;
  const unitId = resolveScopedUnit(req.user!, req.query.unit_id as string);
  const clauses: string[] = [];
  const params: any[] = [];
  if (tahun_ajaran_id && tahun_ajaran_id !== 'ALL') {
    clauses.push('tr.tahun_ajaran_id = ?');
    params.push(tahun_ajaran_id);
  }
  if (unitId) {
    clauses.push('tr.unit_id = ?');
    params.push(unitId);
  }
  if (status && status !== 'ALL') {
    clauses.push('tr.status = ?');
    params.push(status);
  }
  if (siswa_id) {
    clauses.push('tr.siswa_id = ?');
    params.push(siswa_id);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.query<any>(
    `SELECT tr.*, s.nis, s.nama_lengkap as siswa_nama, u.kode as unit_kode, u.nama as unit_nama,
            k.nama_kelas, op.nama_lengkap as operator_nama, kw.id as kwitansi_id, kw.no_kwitansi
     FROM transaksi tr
     JOIN master_siswa s ON s.id = tr.siswa_id
     JOIN master_unit u ON u.id = tr.unit_id
     LEFT JOIN data_kelas k ON k.id = tr.kelas_id
     JOIN master_pengguna op ON op.id = tr.operator_id
     LEFT JOIN kwitansi kw ON kw.transaksi_id = tr.id
     ${where}
     ORDER BY tr.created_at DESC`,
    params
  );
  const methods = await db.query<any>(`SELECT * FROM transaksi_metode`);
  const methodMap = new Map<string, any[]>();
  for (const m of methods) {
    const arr = methodMap.get(m.transaksi_id) || [];
    arr.push(m);
    methodMap.set(m.transaksi_id, arr);
  }
  res.json(rows.map((r) => ({ ...r, metode_list: methodMap.get(r.id) || [] })));
});

router.post('/transaksi', requireAuth, requirePermission('transaksi:create'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const baseUrl = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
    const result = await createPaymentTransaction(db, req.user!, { ...req.body, base_url: baseUrl });
    res.status(201).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/transaksi/:id', requireAuth, async (req: AuthedRequest, res) => {
  const db = await getDb();
  const trx = await db.get<any>(
    `SELECT tr.*, s.nis, s.nama_lengkap as siswa_nama, u.kode as unit_kode, u.nama as unit_nama, k.nama_kelas
     FROM transaksi tr
     JOIN master_siswa s ON s.id = tr.siswa_id
     JOIN master_unit u ON u.id = tr.unit_id
     LEFT JOIN data_kelas k ON k.id = tr.kelas_id
     WHERE tr.id = ?`,
    [req.params.id]
  );
  if (!trx) {
    res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    return;
  }
  const methods = await db.query<any>(`SELECT * FROM transaksi_metode WHERE transaksi_id = ?`, [trx.id]);
  const allocations = await db.query<any>(
    `SELECT a.*, t.periode_label, t.nominal_tagihan, t.nominal_terbayar, t.sisa_tagihan, jp.nama as jenis_nama
     FROM alokasi_pembayaran a
     JOIN tagihan t ON t.id = a.tagihan_id
     JOIN master_jenis_pembayaran jp ON jp.id = t.jenis_pembayaran_id
     WHERE a.transaksi_id = ?`,
    [trx.id]
  );
  const allStudentBills = await db.query<any>(
    `SELECT t.*, jp.kode as jenis_kode, jp.nama as jenis_nama
     FROM tagihan t
     JOIN master_jenis_pembayaran jp ON jp.id = t.jenis_pembayaran_id
     WHERE t.siswa_id = ? AND t.status != 'DIBATALKAN'
     ORDER BY t.jatuh_tempo ASC, t.created_at ASC`,
    [trx.siswa_id]
  );
  const saldoTabungan = await getStudentSavingsBalance(db, trx.siswa_id);
  res.json({ transaksi: trx, metode_list: methods, allocations, student_bills: allStudentBills, saldo_tabungan: saldoTabungan });
});

router.put('/transaksi/:id', requireAuth, requirePermission('transaksi:edit'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const result = await editPaymentTransaction(db, req.user!, String(req.params.id), req.body || {});
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/transaksi/:id/verify', requireAuth, requirePermission('transaksi:verify_transfer'), async (req: AuthedRequest, res) => {
  try {
    const { decision, reject_reason } = req.body || {};
    if (!['VERIFIED', 'REJECTED'].includes(decision)) {
      res.status(400).json({ error: 'Keputusan harus VERIFIED atau REJECTED.' });
      return;
    }
    const db = await getDb();
    const baseUrl = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
    const result = await verifyTransferTransaction(db, req.user!, String(req.params.id), decision, reject_reason, baseUrl);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/transaksi/:id/reverse', requireAuth, requirePermission('transaksi:reverse'), async (req: AuthedRequest, res) => {
  try {
    const { alasan } = req.body || {};
    const db = await getDb();
    const result = await reverseTransaction(db, req.user!, String(req.params.id), alasan);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// TABUNGAN SISWA (PRD §20 — Separate from Kas Sekolah)
// ============================================================================
router.get('/tabungan', requireAuth, requirePermission('tabungan:view'), async (req: AuthedRequest, res) => {
  const db = await getDb();
  const unitId = resolveScopedUnit(req.user!, req.query.unit_id as string);
  const siswaRows = await db.query<any>(
    `SELECT s.id, s.nis, s.nama_lengkap, u.kode as unit_kode, u.nama as unit_nama, k.nama_kelas
     FROM master_siswa s
     JOIN master_unit u ON u.id = s.unit_id
     LEFT JOIN data_kelas k ON k.id = s.kelas_id
     ${unitId ? 'WHERE s.unit_id = ?' : ''}
     ORDER BY u.kode, s.nama_lengkap`,
    unitId ? [unitId] : []
  );
  const balances = [];
  let totalTabungan = 0;
  for (const s of siswaRows) {
    const saldo = await getStudentSavingsBalance(db, s.id);
    totalTabungan += saldo;
    balances.push({ ...s, saldo });
  }
  const mutasi = await db.query<any>(
    `SELECT tm.*, s.nis, s.nama_lengkap as siswa_nama, u.kode as unit_kode, op.nama_lengkap as operator_nama,
            kw.id as kwitansi_id, kw.no_kwitansi
     FROM tabungan_mutasi tm
     JOIN master_siswa s ON s.id = tm.siswa_id
     JOIN master_unit u ON u.id = tm.unit_id
     JOIN master_pengguna op ON op.id = tm.operator_id
     LEFT JOIN kwitansi kw ON kw.tabungan_mutasi_id = tm.id
     ${unitId ? 'WHERE tm.unit_id = ?' : ''}
     ORDER BY tm.created_at DESC LIMIT 200`,
    unitId ? [unitId] : []
  );
  res.json({ total_saldo: totalTabungan, balances, mutasi });
});

router.post('/tabungan', requireAuth, requirePermission('tabungan:write'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const baseUrl = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
    const result = await createSavingsMutation(db, req.user!, { ...req.body, base_url: baseUrl });
    res.status(201).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// KAS SEKOLAH & PENUTUPAN KAS HARIAN (PRD §21)
// ============================================================================
router.get('/kas', requireAuth, requirePermission('kas:view'), async (req: AuthedRequest, res) => {
  const db = await getDb();
  const taId = req.query.tahun_ajaran_id as string;
  const unitId = resolveScopedUnit(req.user!, req.query.unit_id as string);
  const clauses: string[] = [];
  const params: any[] = [];
  if (taId && taId !== 'ALL') {
    clauses.push('km.tahun_ajaran_id = ?');
    params.push(taId);
  }
  if (unitId) {
    clauses.push('km.unit_id = ?');
    params.push(unitId);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const mutasi = await db.query<any>(
    `SELECT km.*, u.kode as unit_kode, u.nama as unit_nama, op.nama_lengkap as operator_nama
     FROM kas_mutasi km
     LEFT JOIN master_unit u ON u.id = km.unit_id
     JOIN master_pengguna op ON op.id = km.operator_id
     ${where}
     ORDER BY km.tanggal DESC, km.created_at DESC`,
    params
  );

  let penerimaan = 0;
  let pengeluaran = 0;
  let reversal = 0;
  for (const m of mutasi) {
    if (m.jenis_transaksi === 'PENERIMAAN') penerimaan += Number(m.nominal);
    else if (m.jenis_transaksi === 'PENGELUARAN') pengeluaran += Number(m.nominal);
    else if (m.jenis_transaksi === 'REVERSAL') reversal += Number(m.nominal);
  }

  const closings = await db.query<any>(
    `SELECT pk.*, u.nama as unit_nama, pg.nama_lengkap as ditutup_oleh_nama
     FROM penutupan_kas pk
     LEFT JOIN master_unit u ON u.id = pk.unit_id
     JOIN master_pengguna pg ON pg.id = pk.ditutup_oleh
     ${taId && taId !== 'ALL' ? 'WHERE pk.tahun_ajaran_id = ?' : ''}
     ORDER BY pk.tanggal DESC, pk.created_at DESC`,
    taId && taId !== 'ALL' ? [taId] : []
  );

  res.json({
    nama_buku: 'KAS SEKOLAH',
    summary: {
      total_penerimaan: penerimaan - reversal,
      total_pengeluaran: pengeluaran,
      saldo_kas: penerimaan - reversal - pengeluaran,
    },
    mutasi,
    penutupan_kas: closings,
  });
});

router.post('/kas/penutupan', requireAuth, requirePermission('kas:close'), async (req: AuthedRequest, res) => {
  try {
    const { tahun_ajaran_id, tanggal, unit_id, saldo_awal, saldo_fisik, catatan } = req.body || {};
    if (!tahun_ajaran_id || !tanggal) {
      res.status(400).json({ error: 'Tahun ajaran dan tanggal penutupan kas wajib diisi.' });
      return;
    }
    const db = await getDb();
    await assertYearEditable(db, tahun_ajaran_id);

    const rows = await db.query<any>(
      `SELECT jenis_transaksi, nominal FROM kas_mutasi WHERE tahun_ajaran_id = ? AND tanggal = ? ${unit_id ? 'AND unit_id = ?' : ''}`,
      unit_id ? [tahun_ajaran_id, tanggal, unit_id] : [tahun_ajaran_id, tanggal]
    );
    let totalPenerimaan = 0;
    let totalPengeluaran = 0;
    for (const r of rows) {
      if (r.jenis_transaksi === 'PENERIMAAN') totalPenerimaan += Number(r.nominal);
      else if (r.jenis_transaksi === 'REVERSAL') totalPenerimaan -= Number(r.nominal);
      else if (r.jenis_transaksi === 'PENGELUARAN') totalPengeluaran += Number(r.nominal);
    }
    const sAwal = Number(saldo_awal || 0);
    const sAkhirSistem = sAwal + totalPenerimaan - totalPengeluaran;
    const sFisik = Number(saldo_fisik ?? sAkhirSistem);
    const selisih = sFisik - sAkhirSistem;
    const id = uuidv4();

    await db.run(
      `INSERT INTO penutupan_kas (id, tahun_ajaran_id, tanggal, unit_id, saldo_awal, total_penerimaan, total_pengeluaran, saldo_akhir_sistem, saldo_fisik, selisih, catatan, ditutup_oleh, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, tahun_ajaran_id, tanggal, unit_id || null, sAwal, totalPenerimaan, totalPengeluaran, sAkhirSistem, sFisik, selisih, catatan || '', req.user!.id, new Date().toISOString()]
    );
    await writeAuditLog(db, {
      user: req.user,
      aksi: 'PENUTUPAN_KAS_HARIAN',
      modul: 'KAS',
      record_id: id,
      data_sesudah: { tanggal, sAkhirSistem, sFisik, selisih },
      keterangan: `Penutupan Kas Sekolah tanggal ${tanggal} (Selisih: Rp${selisih.toLocaleString('id-ID')})`,
    });
    res.status(201).json({ id, saldo_akhir_sistem: sAkhirSistem, selisih });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// PENGELUARAN & PERSETUJUAN (PRD §22 — Self-Approval Prevention!)
// ============================================================================
router.get('/pengeluaran', requireAuth, requirePermission('pengeluaran:view'), async (req: AuthedRequest, res) => {
  const db = await getDb();
  const taId = req.query.tahun_ajaran_id as string;
  const status = req.query.status as string;
  const unitId = resolveScopedUnit(req.user!, req.query.unit_id as string);
  const clauses: string[] = [];
  const params: any[] = [];
  if (taId && taId !== 'ALL') {
    clauses.push('p.tahun_ajaran_id = ?');
    params.push(taId);
  }
  if (unitId) {
    clauses.push('p.unit_id = ?');
    params.push(unitId);
  }
  if (status && status !== 'ALL') {
    clauses.push('p.status = ?');
    params.push(status);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.query<any>(
    `SELECT p.*, u.kode as unit_kode, u.nama as unit_nama,
            u1.nama_lengkap as pengaju_nama, u2.nama_lengkap as penyetuju_nama
     FROM pengeluaran p
     JOIN master_unit u ON u.id = p.unit_id
     JOIN master_pengguna u1 ON u1.id = p.pengaju_id
     LEFT JOIN master_pengguna u2 ON u2.id = p.penyetuju_id
     ${where}
     ORDER BY p.created_at DESC`,
    params
  );
  res.json(rows);
});

router.post('/pengeluaran', requireAuth, requirePermission('pengeluaran:create'), async (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    if (!b.tahun_ajaran_id || !b.unit_id || !b.kategori || !b.deskripsi || !b.nominal || !b.penerima) {
      res.status(400).json({ error: 'Semua field pengajuan pengeluaran wajib diisi.' });
      return;
    }
    const db = await getDb();
    await assertYearEditable(db, b.tahun_ajaran_id);
    const tanggal = b.tanggal || new Date().toISOString().slice(0, 10);
    const [yr, mo] = tanggal.slice(0, 7).split('-');
    const cnt = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM pengeluaran WHERE no_pengajuan LIKE ?`, [`EXP/${yr}/${mo}/%`]);
    const noPengajuan = `EXP/${yr}/${mo}/${String(Number(cnt?.c ?? 0) + 1).padStart(4, '0')}`;
    const id = uuidv4();
    const status = b.as_draft ? 'DRAFT' : 'PENDING_APPROVAL';

    await db.run(
      `INSERT INTO pengeluaran (id, no_pengajuan, tahun_ajaran_id, tanggal, unit_id, kategori, deskripsi, nominal, penerima, metode_pembayaran, file_id, pengaju_id, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, noPengajuan, b.tahun_ajaran_id, tanggal, b.unit_id, b.kategori, b.deskripsi, Number(b.nominal), b.penerima, b.metode_pembayaran || 'TUNAI', b.file_id || null, req.user!.id, status, new Date().toISOString()]
    );
    await writeAuditLog(db, {
      user: req.user,
      aksi: 'CREATE_PENGELUARAN',
      modul: 'PENGELUARAN',
      record_id: id,
      data_sesudah: { no_pengajuan: noPengajuan, nominal: b.nominal, status },
      keterangan: `Pengajuan pengeluaran ${noPengajuan} Rp${Number(b.nominal).toLocaleString('id-ID')} (${status} — belum mengurangi kas)`,
    });
    res.status(201).json({ id, no_pengajuan: noPengajuan, status });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/pengeluaran/:id/decide', requireAuth, requirePermission('pengeluaran:approve'), async (req: AuthedRequest, res) => {
  try {
    const { decision, alasan_penolakan } = req.body || {};
    if (!['APPROVED', 'REJECTED'].includes(decision)) {
      res.status(400).json({ error: 'Keputusan harus APPROVED atau REJECTED.' });
      return;
    }
    const db = await getDb();
    const updated = await decideExpense(db, req.user!, String(req.params.id), decision, alasan_penolakan);
    res.json(updated);
  } catch (err: any) {
    res.status(err.message.includes('Pencegahan Persetujuan Sendiri') ? 403 : 400).json({ error: err.message });
  }
});

// ============================================================================
// KWITANSI, REPRINT & QR VERIFICATION (PRD §23)
// ============================================================================
router.get('/kwitansi', requireAuth, requirePermission('kwitansi:view'), async (req: AuthedRequest, res) => {
  const db = await getDb();
  const taId = req.query.tahun_ajaran_id as string;
  const unitId = resolveScopedUnit(req.user!, req.query.unit_id as string);
  const clauses: string[] = [];
  const params: any[] = [];
  if (taId && taId !== 'ALL') {
    clauses.push('kw.tahun_ajaran_id = ?');
    params.push(taId);
  }
  if (unitId) {
    clauses.push('kw.unit_id = ?');
    params.push(unitId);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.query<any>(
    `SELECT kw.*, s.nis, s.nama_lengkap as siswa_nama, u.kode as unit_kode, u.nama as unit_nama,
            ta.nama as tahun_ajaran, op.nama_lengkap as petugas_nama
     FROM kwitansi kw
     JOIN master_siswa s ON s.id = kw.siswa_id
     JOIN master_unit u ON u.id = kw.unit_id
     JOIN master_tahun_ajaran ta ON ta.id = kw.tahun_ajaran_id
     JOIN master_pengguna op ON op.id = kw.diterbitkan_oleh
     ${where}
     ORDER BY kw.created_at DESC`,
    params
  );
  res.json(rows);
});

router.get('/kwitansi/:id', requireAuth, requirePermission('kwitansi:view'), async (req: AuthedRequest, res) => {
  const db = await getDb();
  const kw = await db.get<any>(
    `SELECT kw.*, s.nis, s.nama_lengkap as siswa_nama, k.nama_kelas,
            u.kode as unit_kode, u.nama as unit_nama, u.alamat as unit_alamat, u.telepon as unit_telepon, u.logo_url as unit_logo_url,
            ta.nama as tahun_ajaran, op.nama_lengkap as petugas_nama
     FROM kwitansi kw
     JOIN master_siswa s ON s.id = kw.siswa_id
     LEFT JOIN data_kelas k ON k.id = s.kelas_id
     JOIN master_unit u ON u.id = kw.unit_id
     JOIN master_tahun_ajaran ta ON ta.id = kw.tahun_ajaran_id
     JOIN master_pengguna op ON op.id = kw.diterbitkan_oleh
     WHERE kw.id = ?`,
    [req.params.id]
  );
  if (!kw) {
    res.status(404).json({ error: 'Kwitansi tidak ditemukan.' });
    return;
  }

  // Parent isolation check: ORANG_TUA can ONLY view receipts of their own linked children!
  if (req.user!.role_code === 'ORANG_TUA') {
    const owned = await db.get(
      `SELECT 1 FROM master_relasi_orang_tua r
       JOIN master_orang_tua ot ON ot.id = r.orang_tua_id
       WHERE ot.user_id = ? AND r.siswa_id = ?`,
      [req.user!.id, kw.siswa_id]
    );
    if (!owned) {
      res.status(403).json({ error: 'Anda tidak memiliki akses ke kwitansi siswa ini.' });
      return;
    }
  }

  const settings = await db.get<any>(`SELECT * FROM master_pengaturan LIMIT 1`);
  let allocations: any[] = [];
  let methods: any[] = [];
  let tabunganDetail: any = null;

  if (kw.transaksi_id) {
    allocations = await db.query<any>(
      `SELECT a.*, t.periode_label, jp.nama as jenis_nama, ta.nama as ta_tagihan
       FROM alokasi_pembayaran a
       JOIN tagihan t ON t.id = a.tagihan_id
       JOIN master_jenis_pembayaran jp ON jp.id = t.jenis_pembayaran_id
       JOIN master_tahun_ajaran ta ON ta.id = a.tahun_ajaran_tagihan_id
       WHERE a.transaksi_id = ?`,
      [kw.transaksi_id]
    );
    methods = await db.query<any>(`SELECT * FROM transaksi_metode WHERE transaksi_id = ?`, [kw.transaksi_id]);
  } else if (kw.tabungan_mutasi_id) {
    tabunganDetail = await db.get<any>(`SELECT * FROM tabungan_mutasi WHERE id = ?`, [kw.tabungan_mutasi_id]);
  }

  const baseUrl = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
  const verifyUrl = `${baseUrl}/?verify=${kw.verify_token}`;
  const qrDataUrl = await QRCode.toDataURL(verifyUrl, { width: 140, margin: 1 });

  res.json({
    kwitansi: kw,
    yayasan: settings,
    allocations,
    methods,
    tabungan_detail: tabunganDetail,
    verify_url: verifyUrl,
    qr_data_url: qrDataUrl,
  });
});

// PRD §23.3: Reprint increments counter & logs audit, NEVER creates a new transaction!
router.post('/kwitansi/:id/reprint', requireAuth, requirePermission('kwitansi:print'), async (req: AuthedRequest, res) => {
  const db = await getDb();
  const kw = await db.get<any>(`SELECT * FROM kwitansi WHERE id = ?`, [req.params.id]);
  if (!kw) {
    res.status(404).json({ error: 'Kwitansi tidak ditemukan.' });
    return;
  }
  const nextCount = Number(kw.cetak_count || 1) + 1;
  await db.run(`UPDATE kwitansi SET cetak_count = ? WHERE id = ?`, [nextCount, kw.id]);
  await writeAuditLog(db, {
    user: req.user,
    aksi: 'REPRINT_KWITANSI',
    modul: 'KWITANSI',
    record_id: kw.id,
    data_sesudah: { no_kwitansi: kw.no_kwitansi, cetak_count: nextCount },
    keterangan: `Cetak ulang kwitansi ${kw.no_kwitansi} (cetakan ke-${nextCount}, tidak membuat transaksi baru)`,
  });
  res.json({ cetak_count: nextCount });
});

// True Pixel-Perfect F4 PDF Receipt (215mm x 330mm Portrait, 2 Copies: Orang Tua + ARSIP)
router.get('/kwitansi/:id/pdf', requireAuth, requirePermission('kwitansi:view'), async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const kw = await db.get<any>(
      `SELECT kw.*, s.nis, s.nama_lengkap as siswa_nama, k.nama_kelas,
              u.kode as unit_kode, u.nama as unit_nama, u.alamat as unit_alamat, u.telepon as unit_telepon, u.logo_url as unit_logo_url,
              ta.nama as tahun_ajaran, op.nama_lengkap as petugas_nama
       FROM kwitansi kw
       JOIN master_siswa s ON s.id = kw.siswa_id
       LEFT JOIN data_kelas k ON k.id = s.kelas_id
       JOIN master_unit u ON u.id = kw.unit_id
       JOIN master_tahun_ajaran ta ON ta.id = kw.tahun_ajaran_id
       JOIN master_pengguna op ON op.id = kw.diterbitkan_oleh
       WHERE kw.id = ?`,
      [req.params.id]
    );
    if (!kw) {
      res.status(404).json({ error: 'Kwitansi tidak ditemukan.' });
      return;
    }

    if (req.user!.role_code === 'ORANG_TUA') {
      const owned = await db.get(
        `SELECT 1 FROM master_relasi_orang_tua r
         JOIN master_orang_tua ot ON ot.id = r.orang_tua_id
         WHERE ot.user_id = ? AND r.siswa_id = ?`,
        [req.user!.id, kw.siswa_id]
      );
      if (!owned) {
        res.status(403).json({ error: 'Anda tidak memiliki akses ke kwitansi siswa ini.' });
        return;
      }
    }

    if (req.query.print === '1') {
      const nextCount = Number(kw.cetak_count || 1) + 1;
      await db.run(`UPDATE kwitansi SET cetak_count = ? WHERE id = ?`, [nextCount, kw.id]);
      kw.cetak_count = nextCount;
      await writeAuditLog(db, {
        user: req.user,
        aksi: 'PRINT_PDF_KWITANSI',
        modul: 'KWITANSI',
        record_id: kw.id,
        data_sesudah: { no_kwitansi: kw.no_kwitansi, cetak_count: nextCount },
        keterangan: `Cetak PDF F4 kwitansi ${kw.no_kwitansi} (cetakan ke-${nextCount})`,
      });
    }

    const settings = await db.get<any>(`SELECT * FROM master_pengaturan LIMIT 1`);
    let allocations: any[] = [];
    let methods: any[] = [];
    let tabunganDetail: any = null;

    if (kw.transaksi_id) {
      allocations = await db.query<any>(
        `SELECT a.*, t.periode_label, jp.nama as jenis_nama, ta.nama as ta_tagihan
         FROM alokasi_pembayaran a
         JOIN tagihan t ON t.id = a.tagihan_id
         JOIN master_jenis_pembayaran jp ON jp.id = t.jenis_pembayaran_id
         JOIN master_tahun_ajaran ta ON ta.id = a.tahun_ajaran_tagihan_id
         WHERE a.transaksi_id = ?`,
        [kw.transaksi_id]
      );
      methods = await db.query<any>(`SELECT * FROM transaksi_metode WHERE transaksi_id = ?`, [kw.transaksi_id]);
    } else if (kw.tabungan_mutasi_id) {
      tabunganDetail = await db.get<any>(`SELECT * FROM tabungan_mutasi WHERE id = ?`, [kw.tabungan_mutasi_id]);
    }

    const baseUrl = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
    const verifyUrl = `${baseUrl}/?verify=${kw.verify_token}`;

    const pdfBuf = await generateReceiptF4PdfBuffer({
      kwitansi: kw,
      yayasan: settings,
      allocations,
      methods,
      tabungan_detail: tabunganDetail,
      verify_url: verifyUrl,
    });

    const safeFile = `Kwitansi_${String(kw.no_kwitansi).replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeFile}"`);
    res.send(pdfBuf);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// INTEGRASI WHATSAPP WEB SEMI-MANUAL (PRD §24)
// ============================================================================
router.post('/whatsapp/prepare', requireAuth, requirePermission('whatsapp:send'), async (req: AuthedRequest, res) => {
  try {
    const { transaksi_id, tabungan_mutasi_id } = req.body || {};
    const db = await getDb();
    const baseUrl = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
    const waData = tabungan_mutasi_id
      ? await prepareWhatsAppForSavings(db, req.user!, String(tabungan_mutasi_id), baseUrl)
      : await prepareWhatsAppForTransaction(db, req.user!, String(transaksi_id), baseUrl);

    if (!waData) {
      res.status(404).json({ error: 'Orang tua siswa belum mendaftarkan nomor WhatsApp atau data transaksi tidak ditemukan.' });
      return;
    }
    res.status(201).json(waData);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/whatsapp/:id/status', requireAuth, requirePermission('whatsapp:send'), async (req: AuthedRequest, res) => {
  const { status } = req.body || {};
  if (!['PREPARED', 'OPENED', 'CONFIRMED_SENT'].includes(status)) {
    res.status(400).json({ error: 'Status WhatsApp tidak valid.' });
    return;
  }
  const db = await getDb();
  await db.run(`UPDATE whatsapp_logs SET status = ?, updated_at = ? WHERE id = ?`, [status, new Date().toISOString(), req.params.id]);
  await writeAuditLog(db, { user: req.user, aksi: `WHATSAPP_${status}`, modul: 'WHATSAPP', record_id: String(req.params.id) });
  res.json({ ok: true, status });
});

router.get('/whatsapp/logs', requireAuth, async (_req, res) => {
  const db = await getDb();
  res.json(
    await db.query(
      `SELECT wl.*, s.nama_lengkap as siswa_nama, op.nama_lengkap as operator_nama
       FROM whatsapp_logs wl
       JOIN master_siswa s ON s.id = wl.siswa_id
       JOIN master_pengguna op ON op.id = wl.operator_id
       ORDER BY wl.created_at DESC LIMIT 100`
    )
  );
});

// Lightweight Pending Approvals Notification Bell endpoint (Paket A)
router.get('/notifications/pending', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const db = await getDb();
    const unitId = resolveScopedUnit(req.user!);
    const transfers = await db.query<any>(
      `SELECT tr.id, tr.no_transaksi, tr.tanggal, tr.total_bayar, s.nama_lengkap as siswa_nama, u.kode as unit_kode
       FROM transaksi tr JOIN master_siswa s ON s.id = tr.siswa_id JOIN master_unit u ON u.id = tr.unit_id
       WHERE tr.status = 'PENDING_VERIFICATION' ${unitId ? 'AND tr.unit_id = ?' : ''} ORDER BY tr.created_at DESC LIMIT 10`,
      unitId ? [unitId] : []
    );
    const expenses = await db.query<any>(
      `SELECT p.id, p.no_pengajuan, p.tanggal, p.deskripsi, p.nominal, u.kode as unit_kode
       FROM pengeluaran p JOIN master_unit u ON u.id = p.unit_id
       WHERE p.status = 'PENDING_APPROVAL' ${unitId ? 'AND p.unit_id = ?' : ''} ORDER BY p.created_at DESC LIMIT 10`,
      unitId ? [unitId] : []
    );
    res.json({
      total_pending: transfers.length + expenses.length,
      pending_transfers: transfers,
      pending_expenses: expenses,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// DASHBOARD YAYASAN & UNIT (PRD §26)
// ============================================================================
router.get('/dashboard', requireAuth, requirePermission('dashboard:view'), async (req: AuthedRequest, res) => {
  const db = await getDb();
  const taId = req.query.tahun_ajaran_id as string;
  const unitId = resolveScopedUnit(req.user!, req.query.unit_id as string);
  const today = new Date().toISOString().slice(0, 10);
  const currentMonth = today.slice(0, 7);

  const unitCond = unitId ? ' AND unit_id = ?' : '';
  const taCond = taId && taId !== 'ALL' ? ' AND tahun_ajaran_id = ?' : '';
  const buildParams = (...extra: any[]) => {
    const p: any[] = [...extra];
    if (taId && taId !== 'ALL') p.push(taId);
    if (unitId) p.push(unitId);
    return p;
  };

  // Actual Cash Inflow & Outflow (KAS SEKOLAH — excludes savings deductions!)
  const kasIn = await db.get<{ v: number }>(
    `SELECT COALESCE(SUM(CASE WHEN jenis_transaksi = 'PENERIMAAN' THEN nominal WHEN jenis_transaksi = 'REVERSAL' THEN -nominal ELSE 0 END), 0) as v
     FROM kas_mutasi WHERE 1=1 ${taCond} ${unitCond}`,
    buildParams()
  );
  const kasOut = await db.get<{ v: number }>(
    `SELECT COALESCE(SUM(nominal), 0) as v FROM kas_mutasi WHERE jenis_transaksi = 'PENGELUARAN' ${taCond} ${unitCond}`,
    buildParams()
  );

  // Separate: Savings Used for Payment vs Total Obligations Allocated (PRD §26.3)
  const tabUsed = await db.get<{ v: number }>(
    `SELECT COALESCE(SUM(nominal), 0) as v FROM tabungan_mutasi WHERE jenis_mutasi = 'PEMBAYARAN' AND is_reversal = 0 ${taCond} ${unitCond}`,
    buildParams()
  );
  const totalAllocated = await db.get<{ v: number }>(
    `SELECT COALESCE(SUM(total_dialokasikan), 0) as v FROM transaksi WHERE status = 'SUCCESS' ${taCond} ${unitCond}`,
    buildParams()
  );

  // Today & Current Month payments
  const payToday = await db.get<{ v: number }>(
    `SELECT COALESCE(SUM(total_bayar), 0) as v FROM transaksi WHERE status = 'SUCCESS' AND tanggal = ? ${taCond} ${unitCond}`,
    buildParams(today)
  );
  const payMonth = await db.get<{ v: number }>(
    `SELECT COALESCE(SUM(total_bayar), 0) as v FROM transaksi WHERE status = 'SUCCESS' AND tanggal LIKE ? ${taCond} ${unitCond}`,
    buildParams(`${currentMonth}%`)
  );

  // Total Arrears (all unpaid bills including old years & alumni!)
  const piutangAll = await db.get<{ v: number }>(
    `SELECT COALESCE(SUM(sisa_tagihan), 0) as v FROM tagihan WHERE sisa_tagihan > 0 AND status != 'DIBATALKAN' ${unitId ? 'AND unit_id = ?' : ''}`,
    unitId ? [unitId] : []
  );

  // Student counts
  const siswaAktif = await db.get<{ c: number }>(
    `SELECT COUNT(*) as c FROM master_siswa WHERE status = 'AKTIF' ${unitId ? 'AND unit_id = ?' : ''}`,
    unitId ? [unitId] : []
  );
  const siswaAlumni = await db.get<{ c: number }>(
    `SELECT COUNT(*) as c FROM master_siswa WHERE status = 'ALUMNI' ${unitId ? 'AND unit_id = ?' : ''}`,
    unitId ? [unitId] : []
  );

  // Total Student Savings Balance across all students
  const siswaIds = await db.query<{ id: string }>(
    `SELECT id FROM master_siswa ${unitId ? 'WHERE unit_id = ?' : ''}`,
    unitId ? [unitId] : []
  );
  let totalTabungan = 0;
  for (const s of siswaIds) {
    totalTabungan += await getStudentSavingsBalance(db, s.id);
  }

  // Pending operational queues
  const pendingTransfers = await db.query<any>(
    `SELECT tr.id, tr.no_transaksi, tr.tanggal, tr.total_bayar, s.nama_lengkap as siswa_nama, u.kode as unit_kode
     FROM transaksi tr JOIN master_siswa s ON s.id = tr.siswa_id JOIN master_unit u ON u.id = tr.unit_id
     WHERE tr.status = 'PENDING_VERIFICATION' ${unitId ? 'AND tr.unit_id = ?' : ''} ORDER BY tr.created_at DESC`,
    unitId ? [unitId] : []
  );
  const pendingExpenses = await db.query<any>(
    `SELECT p.id, p.no_pengajuan, p.tanggal, p.kategori, p.deskripsi, p.nominal, u.kode as unit_kode, pg.nama_lengkap as pengaju_nama
     FROM pengeluaran p JOIN master_unit u ON u.id = p.unit_id JOIN master_pengguna pg ON pg.id = p.pengaju_id
     WHERE p.status = 'PENDING_APPROVAL' ${unitId ? 'AND p.unit_id = ?' : ''} ORDER BY p.created_at DESC`,
    unitId ? [unitId] : []
  );
  const recentTransactions = await db.query<any>(
    `SELECT tr.id, tr.no_transaksi, tr.tanggal, tr.total_bayar, tr.status, s.nama_lengkap as siswa_nama, u.kode as unit_kode
     FROM transaksi tr JOIN master_siswa s ON s.id = tr.siswa_id JOIN master_unit u ON u.id = tr.unit_id
     WHERE 1=1 ${taId && taId !== 'ALL' ? 'AND tr.tahun_ajaran_id = ?' : ''} ${unitId ? 'AND tr.unit_id = ?' : ''}
     ORDER BY tr.created_at DESC LIMIT 8`,
    buildParams()
  );

  // Summary per unit (for charts & unit table)
  const units = await db.query<any>(
    `SELECT id, kode, nama FROM master_unit WHERE is_active = 1 ${unitId ? 'AND id = ?' : ''} ORDER BY kode`,
    unitId ? [unitId] : []
  );
  const unitSummary = [];
  for (const u of units) {
    const pIn = await db.get<{ v: number }>(
      `SELECT COALESCE(SUM(CASE WHEN jenis_transaksi='PENERIMAAN' THEN nominal WHEN jenis_transaksi='REVERSAL' THEN -nominal ELSE 0 END),0) as v FROM kas_mutasi WHERE unit_id = ? ${taCond}`,
      taId && taId !== 'ALL' ? [u.id, taId] : [u.id]
    );
    const pOut = await db.get<{ v: number }>(
      `SELECT COALESCE(SUM(nominal),0) as v FROM kas_mutasi WHERE jenis_transaksi='PENGELUARAN' AND unit_id = ? ${taCond}`,
      taId && taId !== 'ALL' ? [u.id, taId] : [u.id]
    );
    const pArrears = await db.get<{ v: number }>(
      `SELECT COALESCE(SUM(sisa_tagihan),0) as v FROM tagihan WHERE unit_id = ? AND sisa_tagihan > 0 AND status != 'DIBATALKAN'`,
      [u.id]
    );
    const sCnt = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM master_siswa WHERE unit_id = ? AND status = 'AKTIF'`, [u.id]);
    unitSummary.push({
      unit_id: u.id,
      kode: u.kode,
      nama: u.nama,
      siswa_aktif: Number(sCnt?.c ?? 0),
      penerimaan_kas: Number(pIn?.v ?? 0),
      pengeluaran: Number(pOut?.v ?? 0),
      tunggakan: Number(pArrears?.v ?? 0),
    });
  }

  // Monthly cashflow chart
  const monthlyRows = await db.query<any>(
    `SELECT SUBSTR(tanggal, 1, 7) as bulan,
            SUM(CASE WHEN jenis_transaksi = 'PENERIMAAN' THEN nominal WHEN jenis_transaksi = 'REVERSAL' THEN -nominal ELSE 0 END) as pemasukan,
            SUM(CASE WHEN jenis_transaksi = 'PENGELUARAN' THEN nominal ELSE 0 END) as pengeluaran
     FROM kas_mutasi WHERE 1=1 ${taCond} ${unitCond}
     GROUP BY SUBSTR(tanggal, 1, 7) ORDER BY bulan ASC`,
    buildParams()
  );

  const penerimaanKasAktual = Number(kasIn?.v ?? 0);
  const pengeluaranDisetujui = Number(kasOut?.v ?? 0);

  res.json({
    kpi: {
      penerimaan_kas_aktual: penerimaanKasAktual,
      penggunaan_tabungan: Number(tabUsed?.v ?? 0),
      kewajiban_dialokasikan: Number(totalAllocated?.v ?? 0),
      pengeluaran_disetujui: pengeluaranDisetujui,
      saldo_kas: penerimaanKasAktual - pengeluaranDisetujui,
      total_piutang: Number(piutangAll?.v ?? 0),
      total_tabungan_siswa: totalTabungan,
      pembayaran_hari_ini: Number(payToday?.v ?? 0),
      pembayaran_bulan_ini: Number(payMonth?.v ?? 0),
      jumlah_siswa_aktif: Number(siswaAktif?.c ?? 0),
      jumlah_alumni: Number(siswaAlumni?.c ?? 0),
    },
    pending_transfers: pendingTransfers,
    pending_expenses: pendingExpenses,
    recent_transactions: recentTransactions,
    unit_summary: unitSummary,
    monthly_chart: monthlyRows,
  });
});

// ============================================================================
// MODUL LAPORAN (PRD §27 — 5 Report Types)
// ============================================================================
router.get('/laporan/piutang', requireAuth, requirePermission('laporan:view'), async (req: AuthedRequest, res) => {
  const db = await getDb();
  const { tahun_ajaran_id, status_siswa } = req.query as Record<string, string>;
  const unitId = resolveScopedUnit(req.user!, req.query.unit_id as string);
  const clauses = ["t.sisa_tagihan > 0", "t.status != 'DIBATALKAN'"];
  const params: any[] = [];
  if (tahun_ajaran_id && tahun_ajaran_id !== 'ALL') {
    clauses.push('t.tahun_ajaran_id = ?');
    params.push(tahun_ajaran_id);
  }
  if (unitId) {
    clauses.push('t.unit_id = ?');
    params.push(unitId);
  }
  if (status_siswa && status_siswa !== 'ALL') {
    clauses.push('s.status = ?');
    params.push(status_siswa);
  }
  const rows = await db.query<any>(
    `SELECT t.*, s.nis, s.nama_lengkap as siswa_nama, s.status as siswa_status,
            u.kode as unit_kode, u.nama as unit_nama, k.nama_kelas,
            ta.nama as tahun_ajaran, jp.nama as jenis_nama
     FROM tagihan t
     JOIN master_siswa s ON s.id = t.siswa_id
     JOIN master_unit u ON u.id = t.unit_id
     LEFT JOIN data_kelas k ON k.id = t.kelas_id
     JOIN master_tahun_ajaran ta ON ta.id = t.tahun_ajaran_id
     JOIN master_jenis_pembayaran jp ON jp.id = t.jenis_pembayaran_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY ta.tanggal_mulai ASC, t.jatuh_tempo ASC`,
    params
  );

  const nowMs = Date.now();
  const enriched = rows.map((r) => {
    const dueMs = new Date(r.jatuh_tempo).getTime();
    const umurHari = Math.max(0, Math.floor((nowMs - dueMs) / 86400000));
    const bucket = umurHari === 0 ? 'BELUM_JATUH_TEMPO' : umurHari <= 30 ? '1-30 Hari' : umurHari <= 90 ? '31-90 Hari' : '> 90 Hari';
    return { ...r, umur_hari: umurHari, kategori_umur: bucket };
  });

  const totalPiutang = enriched.reduce((s, r) => s + Number(r.sisa_tagihan), 0);
  const piutangAlumni = enriched.filter((r) => r.siswa_status === 'ALUMNI').reduce((s, r) => s + Number(r.sisa_tagihan), 0);
  res.json({ total_piutang: totalPiutang, piutang_alumni: piutangAlumni, rows: enriched });
});

// ============================================================================
// PORTAL ORANG TUA (PRD §25 — Strict Child Isolation + Alumni History)
// ============================================================================
router.get('/portal-ortu', requireAuth, requirePermission('portal_ortu:view'), async (req: AuthedRequest, res) => {
  const db = await getDb();
  const ortu = await db.get<any>(
    `SELECT ot.*, l.nama_level, l.grade, u.nama as unit_ref_nama
     FROM master_orang_tua ot
     LEFT JOIN master_level l ON l.id = ot.level_id
     LEFT JOIN master_unit u ON u.id = ot.unit_ref_id
     WHERE ot.user_id = ?`,
    [req.user!.id]
  );
  if (!ortu) {
    res.json({ orang_tua: null, anak: [] });
    return;
  }

  // Strictly ONLY linked children (active + alumni!) — PRD §13.6 & §25.3
  const children = await db.query<any>(
    `SELECT s.*, r.relasi, u.kode as unit_kode, u.nama as unit_nama, j.nama as jenjang_nama, k.nama_kelas
     FROM master_relasi_orang_tua r
     JOIN master_siswa s ON s.id = r.siswa_id
     JOIN master_unit u ON u.id = s.unit_id
     JOIN master_jenjang j ON j.id = s.jenjang_id
     LEFT JOIN data_kelas k ON k.id = s.kelas_id
     WHERE r.orang_tua_id = ?
     ORDER BY s.status ASC, s.nama_lengkap ASC`,
    [ortu.id]
  );

  const enrichedChildren = [];
  for (const c of children) {
    const tagihan = await db.query<any>(
      `SELECT t.*, ta.nama as tahun_ajaran, jp.nama as jenis_nama
       FROM tagihan t JOIN master_tahun_ajaran ta ON ta.id = t.tahun_ajaran_id JOIN master_jenis_pembayaran jp ON jp.id = t.jenis_pembayaran_id
       WHERE t.siswa_id = ? ORDER BY ta.tanggal_mulai ASC, t.jatuh_tempo ASC`,
      [c.id]
    );
    const transaksi = await db.query<any>(
      `SELECT tr.*, ta.nama as tahun_ajaran, kw.id as kwitansi_id, kw.no_kwitansi
       FROM transaksi tr JOIN master_tahun_ajaran ta ON ta.id = tr.tahun_ajaran_id LEFT JOIN kwitansi kw ON kw.transaksi_id = tr.id
       WHERE tr.siswa_id = ? ORDER BY tr.created_at DESC`,
      [c.id]
    );
    const cicilan = await db.query<any>(`SELECT * FROM jadwal_cicilan WHERE siswa_id = ? ORDER BY termin_ke ASC`, [c.id]);
    const tabungan = await db.query<any>(`SELECT * FROM tabungan_mutasi WHERE siswa_id = ? ORDER BY created_at DESC LIMIT 20`, [c.id]);
    const saldoTabungan = await getStudentSavingsBalance(db, c.id);
    const totalTunggakan = tagihan.filter((t) => t.status !== 'LUNAS' && t.status !== 'DIBATALKAN').reduce((sum, t) => sum + Number(t.sisa_tagihan), 0);

    enrichedChildren.push({
      ...c,
      saldo_tabungan: saldoTabungan,
      total_tunggakan: totalTunggakan,
      tagihan,
      transaksi,
      cicilan,
      tabungan,
    });
  }

  res.json({ orang_tua: ortu, anak: enrichedChildren });
});

export default router;
