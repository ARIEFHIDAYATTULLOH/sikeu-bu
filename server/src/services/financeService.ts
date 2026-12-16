import crypto from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import { DbAdapter, DbClient } from '../db/adapter.js';
import { AuthUser, assertYearEditable, writeAuditLog } from './authService.js';

const BULAN_INDO = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

function formatYearMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${BULAN_INDO[(m || 1) - 1]} ${y}`;
}

export function getAcademicMonths(startDate: string): Array<{ ym: string; label: string; due: string }> {
  const start = new Date(startDate);
  const startYear = start.getUTCFullYear();
  const startMonth = start.getUTCMonth() + 1; // 7 for July
  const result: Array<{ ym: string; label: string; due: string }> = [];
  for (let i = 0; i < 12; i++) {
    const mZero = (startMonth - 1 + i) % 12;
    const y = startYear + Math.floor((startMonth - 1 + i) / 12);
    const mStr = String(mZero + 1).padStart(2, '0');
    const ym = `${y}-${mStr}`;
    result.push({
      ym,
      label: `SPP ${formatYearMonthLabel(ym)}`,
      due: `${ym}-10`,
    });
  }
  return result;
}

export async function getStudentSavingsBalance(db: DbClient, siswaId: string): Promise<number> {
  const latest = await db.get<{ saldo_sesudah: number }>(
    `SELECT saldo_sesudah FROM tabungan_mutasi WHERE siswa_id = ? ORDER BY created_at DESC, no_mutasi DESC LIMIT 1`,
    [siswaId]
  );
  return latest ? Number(latest.saldo_sesudah) : 0;
}

export async function getStudentTotalArrears(db: DbClient, siswaId: string): Promise<number> {
  const row = await db.get<{ total: number }>(
    `SELECT COALESCE(SUM(sisa_tagihan), 0) as total FROM tagihan WHERE siswa_id = ? AND status != 'LUNAS' AND status != 'DIBATALKAN'`,
    [siswaId]
  );
  return Number(row?.total ?? 0);
}

async function nextSequence(db: DbClient, table: string, col: string, prefix: string): Promise<string> {
  const row = await db.get<{ cnt: number }>(
    `SELECT COUNT(*) as cnt FROM ${table} WHERE ${col} LIKE ?`,
    [`${prefix}%`]
  );
  let n = Number(row?.cnt ?? 0) + 1;
  while (true) {
    const candidate = `${prefix}${String(n).padStart(4, '0')}`;
    const exists = await db.get(`SELECT 1 as ok FROM ${table} WHERE ${col} = ?`, [candidate]);
    if (!exists) return candidate;
    n++;
  }
}

export async function generateReceiptNumber(
  db: DbClient,
  unitId: string,
  tanggal: string,
  tipe: 'PEMBAYARAN' | 'TABUNGAN' = 'PEMBAYARAN'
): Promise<string> {
  const unit = await db.get<{ kode: string }>(`SELECT kode FROM master_unit WHERE id = ?`, [unitId]);
  const settings = await db.get<{ format_no_kwitansi: string }>(`SELECT format_no_kwitansi FROM master_pengaturan LIMIT 1`);
  const [tahun, bulan] = tanggal.slice(0, 7).split('-');
  const unitCode = unit?.kode || 'YKM';

  let template =
    tipe === 'TABUNGAN'
      ? 'KWTAB/{UNIT}/{TAHUN}/{BULAN}/{URUTAN}'
      : settings?.format_no_kwitansi || 'KW/{UNIT}/{TAHUN}/{BULAN}/{URUTAN}';

  const basePrefix = template
    .replace('{UNIT}', unitCode)
    .replace('{TAHUN}', tahun)
    .replace('{BULAN}', bulan)
    .replace('{URUTAN}', '');

  const row = await db.get<{ cnt: number }>(
    `SELECT COUNT(*) as cnt FROM kwitansi WHERE no_kwitansi LIKE ?`,
    [`${basePrefix}%`]
  );
  let n = Number(row?.cnt ?? 0) + 1;
  while (true) {
    const candidate = `${basePrefix}${String(n).padStart(4, '0')}`;
    const exists = await db.get(`SELECT id FROM kwitansi WHERE no_kwitansi = ?`, [candidate]);
    if (!exists) return candidate;
    n++;
  }
}

export async function getActiveDiscountForStudent(
  db: DbClient,
  siswaId: string,
  tahunAjaranId: string
): Promise<{
  kategori: string;
  tipe_potongan: string;
  nilai_potongan: number;
  berlaku_spp: number;
  berlaku_bangunan: number;
} | null> {
  const row = await db.get<any>(
    `SELECT kategori, tipe_potongan, nilai_potongan, berlaku_spp, berlaku_bangunan
     FROM potongan_keringanan
     WHERE siswa_id = ? AND tahun_ajaran_id = ? AND status = 'APPROVED'
     ORDER BY created_at DESC LIMIT 1`,
    [siswaId, tahunAjaranId]
  );
  return row ?? null;
}

function calcDiscountAmount(base: number, disc: { tipe_potongan: string; nilai_potongan: number } | null): number {
  if (!disc || base <= 0) return 0;
  if (disc.tipe_potongan === 'PERSEN') {
    return Math.min(base, Math.round((base * Number(disc.nilai_potongan)) / 100));
  }
  return Math.min(base, Number(disc.nilai_potongan));
}

export async function generateMonthlySppBills(
  db: DbAdapter,
  user: AuthUser,
  params: {
    tahun_ajaran_id: string;
    siswa_id: string;
    bulan_mulai?: string; // YYYY-MM (defaults to student entry month if inside TA)
    bulan_selesai?: string; // YYYY-MM (defaults to TA end)
    nominal_spp?: number;
  }
) {
  await assertYearEditable(db, params.tahun_ajaran_id);

  const ta = await db.get<any>(`SELECT * FROM master_tahun_ajaran WHERE id = ?`, [params.tahun_ajaran_id]);
  const siswa = await db.get<any>(`SELECT * FROM master_siswa WHERE id = ?`, [params.siswa_id]);
  if (!siswa) throw new Error('Siswa tidak ditemukan.');

  // Resolve tariff from student parent level if nominal_spp not explicitly passed
  let sppNominal = Number(params.nominal_spp ?? 0);
  if (!sppNominal) {
    const parent = await db.get<any>(
      `SELECT ot.level_id FROM master_relasi_orang_tua r
       JOIN master_orang_tua ot ON ot.id = r.orang_tua_id
       WHERE r.siswa_id = ? ORDER BY r.is_primary DESC LIMIT 1`,
      [siswa.id]
    );
    if (parent?.level_id) {
      const tarif = await db.get<any>(
        `SELECT nominal FROM tarif_pendidikan
         WHERE tahun_ajaran_id = ? AND unit_id = ? AND jenjang_id = ? AND level_id = ? AND jenis_pembayaran_id = 'JP-SPP' AND is_active = 1
         ORDER BY tanggal_efektif DESC LIMIT 1`,
        [params.tahun_ajaran_id, siswa.unit_id, siswa.jenjang_id, parent.level_id]
      );
      sppNominal = Number(tarif?.nominal ?? 0);
    }
    if (!sppNominal) {
      const fallbackTarif = await db.get<any>(
        `SELECT nominal FROM tarif_pendidikan
         WHERE tahun_ajaran_id = ? AND unit_id = ? AND jenis_pembayaran_id = 'JP-SPP' AND is_active = 1
         ORDER BY tanggal_efektif DESC LIMIT 1`,
        [params.tahun_ajaran_id, siswa.unit_id]
      );
      sppNominal = Number(fallbackTarif?.nominal ?? 200000);
    }
  }

  const allMonths = getAcademicMonths(ta.tanggal_mulai);
  const entryYm = siswa.tanggal_masuk ? siswa.tanggal_masuk.slice(0, 7) : allMonths[0].ym;
  const startYm = params.bulan_mulai || (entryYm > allMonths[0].ym && entryYm <= allMonths[11].ym ? entryYm : allMonths[0].ym);
  const exitYm = siswa.tanggal_keluar ? siswa.tanggal_keluar.slice(0, 7) : allMonths[11].ym;
  const endYm = params.bulan_selesai || (exitYm < allMonths[11].ym && exitYm >= allMonths[0].ym ? exitYm : allMonths[11].ym);

  const disc = await getActiveDiscountForStudent(db, siswa.id, params.tahun_ajaran_id);
  const potPerMonth = disc && Number(disc.berlaku_spp) === 1 ? calcDiscountAmount(sppNominal, disc) : 0;
  const netPerMonth = Math.max(0, sppNominal - potPerMonth);

  const created: any[] = [];
  const now = new Date().toISOString();

  await db.transaction(async (tx) => {
    for (const m of allMonths) {
      if (m.ym < startYm || m.ym > endYm) continue;
      const existing = await tx.get(
        `SELECT id FROM tagihan WHERE tahun_ajaran_id = ? AND siswa_id = ? AND jenis_pembayaran_id = 'JP-SPP' AND periode_bulan = ? AND status != 'DIBATALKAN'`,
        [params.tahun_ajaran_id, siswa.id, m.ym]
      );
      if (existing) continue;

      const id = uuidv4();
      await tx.run(
        `INSERT INTO tagihan (id, tahun_ajaran_id, siswa_id, unit_id, kelas_id, jenis_pembayaran_id, skema, periode_bulan, periode_label, jatuh_tempo, nominal_awal, nominal_potongan, nominal_tagihan, nominal_terbayar, sisa_tagihan, status, is_piutang_lama, catatan, created_at)
         VALUES (?, ?, ?, ?, ?, 'JP-SPP', 'BULANAN', ?, ?, ?, ?, ?, ?, 0, ?, 'BELUM_LUNAS', 0, ?, ?)`,
        [
          id,
          params.tahun_ajaran_id,
          siswa.id,
          siswa.unit_id,
          siswa.kelas_id,
          m.ym,
          m.label,
          m.due,
          sppNominal,
          potPerMonth,
          netPerMonth,
          netPerMonth,
          disc ? `Potongan ${disc.kategori}` : null,
          now,
        ]
      );
      created.push({ id, periode_bulan: m.ym, periode_label: m.label, nominal_tagihan: netPerMonth });
    }

    await writeAuditLog(tx, {
      user,
      aksi: 'GENERATE_TAGIHAN_SPP',
      modul: 'TAGIHAN',
      record_id: siswa.id,
      data_sesudah: { count: created.length, startYm, endYm, sppNominal, potPerMonth },
      keterangan: `Penerbitan ${created.length} tagihan SPP bulanan untuk ${siswa.nama_lengkap}`,
    });
  });

  return { created_count: created.length, bills: created };
}

export function getStudentGradeCategory(jenjangNama?: string | null): 'KELAS_AWAL' | 'KELAS_LANJUT' {
  const raw = String(jenjangNama || '').trim().toUpperCase().replace(/^KELAS\s+|^TK\s+/i, '');
  if (raw === 'A' || raw === '1' || raw === '7' || raw === 'I' || raw === 'VII' || raw.startsWith('A')) {
    return 'KELAS_AWAL';
  }
  return 'KELAS_LANJUT';
}

async function resolveTariffNominal(
  db: DbClient,
  tahunAjaranId: string,
  siswa: any,
  jenisPembayaranId: string,
  fallback: number
): Promise<number> {
  const parent = await db.get<any>(
    `SELECT ot.level_id FROM master_relasi_orang_tua r
     JOIN master_orang_tua ot ON ot.id = r.orang_tua_id
     WHERE r.siswa_id = ? ORDER BY r.is_primary DESC LIMIT 1`,
    [siswa.id]
  );
  if (parent?.level_id) {
    const exact = await db.get<any>(
      `SELECT nominal FROM tarif_pendidikan
       WHERE tahun_ajaran_id = ? AND unit_id = ? AND jenjang_id = ? AND level_id = ? AND jenis_pembayaran_id = ? AND is_active = 1
       ORDER BY tanggal_efektif DESC LIMIT 1`,
      [tahunAjaranId, siswa.unit_id, siswa.jenjang_id, parent.level_id, jenisPembayaranId]
    );
    if (exact && Number(exact.nominal) > 0) return Number(exact.nominal);

    const byLevel = await db.get<any>(
      `SELECT nominal FROM tarif_pendidikan
       WHERE tahun_ajaran_id = ? AND unit_id = ? AND level_id = ? AND jenis_pembayaran_id = ? AND is_active = 1
       ORDER BY tanggal_efektif DESC LIMIT 1`,
      [tahunAjaranId, siswa.unit_id, parent.level_id, jenisPembayaranId]
    );
    if (byLevel && Number(byLevel.nominal) > 0) return Number(byLevel.nominal);
  }
  const byUnit = await db.get<any>(
    `SELECT nominal FROM tarif_pendidikan
     WHERE tahun_ajaran_id = ? AND unit_id = ? AND jenis_pembayaran_id = ? AND is_active = 1
     ORDER BY tanggal_efektif DESC LIMIT 1`,
    [tahunAjaranId, siswa.unit_id, jenisPembayaranId]
  );
  if (byUnit && Number(byUnit.nominal) > 0) return Number(byUnit.nominal);
  return fallback;
}

/**
 * Generates mandatory annual bills according to Bustanul Ulum grade rules:
 * - Kelas A, 1, 7 (KELAS_AWAL): SPP (12 bln) + Uang Pangkal + Uang Bangunan
 * - Kelas B, 2-6, 8-9 (KELAS_LANJUT): SPP (12 bln) + Daftar Ulang (Kenaikan Kelas)
 * Never creates duplicates for already existing bills.
 */
export async function generateMandatoryBillsForStudent(
  db: DbAdapter,
  user: AuthUser,
  params: {
    tahun_ajaran_id: string;
    siswa_id: string;
    bulan_mulai?: string;
    bulan_selesai?: string;
    override_spp?: number;
    override_uang_pangkal?: number;
    override_uang_bangunan?: number;
    override_daftar_ulang?: number;
  }
) {
  await assertYearEditable(db, params.tahun_ajaran_id);
  const ta = await db.get<any>(`SELECT * FROM master_tahun_ajaran WHERE id = ?`, [params.tahun_ajaran_id]);
  if (!ta) throw new Error('Tahun ajaran tidak ditemukan.');

  const siswa = await db.get<any>(
    `SELECT s.*, j.nama as jenjang_nama
     FROM master_siswa s
     LEFT JOIN master_jenjang j ON j.id = s.jenjang_id
     WHERE s.id = ?`,
    [params.siswa_id]
  );
  if (!siswa) throw new Error('Siswa tidak ditemukan.');

  const kategori = getStudentGradeCategory(siswa.jenjang_nama);
  const sppRes = await generateMonthlySppBills(db, user, {
    tahun_ajaran_id: params.tahun_ajaran_id,
    siswa_id: params.siswa_id,
    bulan_mulai: params.bulan_mulai,
    bulan_selesai: params.bulan_selesai,
    nominal_spp: params.override_spp,
  });

  const disc = await getActiveDiscountForStudent(db, siswa.id, params.tahun_ajaran_id);
  const now = new Date().toISOString();
  const dueDate = `${ta.tanggal_mulai.slice(0, 7)}-10`;
  const createdOther: any[] = [];

  await db.transaction(async (tx) => {
    const createAnnualIfMissing = async (
      jpId: string,
      label: string,
      nominal: number,
      eligibleSpecialDiscount: boolean
    ) => {
      if (nominal <= 0) return;
      const existing = await tx.get(
        `SELECT id FROM tagihan WHERE tahun_ajaran_id = ? AND siswa_id = ? AND jenis_pembayaran_id = ? AND status != 'DIBATALKAN'`,
        [params.tahun_ajaran_id, siswa.id, jpId]
      );
      if (existing) return;

      const pot =
        eligibleSpecialDiscount && disc && Number(disc.berlaku_bangunan) === 1
          ? calcDiscountAmount(nominal, disc)
          : 0;
      const net = Math.max(0, nominal - pot);
      const id = uuidv4();
      await tx.run(
        `INSERT INTO tagihan (id, tahun_ajaran_id, siswa_id, unit_id, kelas_id, jenis_pembayaran_id, skema, periode_bulan, periode_label, jatuh_tempo, nominal_awal, nominal_potongan, nominal_tagihan, nominal_terbayar, sisa_tagihan, status, is_piutang_lama, catatan, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'TAHUNAN', ?, ?, ?, ?, ?, ?, 0, ?, 'BELUM_LUNAS', 0, ?, ?)`,
        [
          id,
          params.tahun_ajaran_id,
          siswa.id,
          siswa.unit_id,
          siswa.kelas_id,
          jpId,
          ta.tanggal_mulai.slice(0, 7),
          label,
          dueDate,
          nominal,
          pot,
          net,
          net,
          pot > 0 && disc ? `Potongan ${disc.kategori}` : `Tagihan wajib ${kategori === 'KELAS_AWAL' ? 'Kelas Awal (A/1/7)' : 'Kenaikan Kelas (B/2-6/8-9)'}`,
          now,
        ]
      );
      createdOther.push({ id, jenis_pembayaran_id: jpId, periode_label: label, nominal_tagihan: net });
    };

    if (kategori === 'KELAS_AWAL') {
      const upNominal =
        params.override_uang_pangkal ?? (await resolveTariffNominal(tx, params.tahun_ajaran_id, siswa, 'JP-UP', 500000));
      const ubNominal =
        params.override_uang_bangunan ?? (await resolveTariffNominal(tx, params.tahun_ajaran_id, siswa, 'JP-UB', 2000000));
      await createAnnualIfMissing('JP-UP', `Uang Pangkal TA ${ta.nama}`, upNominal, false);
      await createAnnualIfMissing('JP-UB', `Uang Bangunan TA ${ta.nama}`, ubNominal, true);
    } else {
      const duNominal =
        params.override_daftar_ulang ?? (await resolveTariffNominal(tx, params.tahun_ajaran_id, siswa, 'JP-DU', 600000));
      await createAnnualIfMissing('JP-DU', `Daftar Ulang (Kenaikan Kelas) TA ${ta.nama}`, duNominal, true);
    }

    if (createdOther.length > 0) {
      await writeAuditLog(tx, {
        user,
        aksi: 'GENERATE_TAGIHAN_WAJIB',
        modul: 'TAGIHAN',
        record_id: siswa.id,
        data_sesudah: { kategori, created_spp: sppRes.created_count, created_other: createdOther },
        keterangan: `Generate tagihan wajib (${kategori}) untuk ${siswa.nama_lengkap}`,
      });
    }
  });

  return {
    kategori_kelas: kategori,
    jenjang_nama: siswa.jenjang_nama || '-',
    created_count: sppRes.created_count + createdOther.length,
    bills: [...sppRes.bills, ...createdOther],
  };
}

/**
 * Synchronizes jadwal_cicilan paid/remaining/status based on the real underlying component tagihan rows
 * linked by paket_id, ensuring 100% consistency whether paid via Termin mode, per-bill mode, edited, or reversed.
 */
export async function syncInstallmentSchedulesForStudent(
  tx: DbClient,
  siswaId: string,
  tahunAjaranId?: string
) {
  const packages = await tx.query<{ paket_id: string }>(
    `SELECT DISTINCT paket_id FROM jadwal_cicilan WHERE siswa_id = ? ${tahunAjaranId ? 'AND tahun_ajaran_id = ?' : ''}`,
    tahunAjaranId ? [siswaId, tahunAjaranId] : [siswaId]
  );

  for (const pkg of packages) {
    const rows = await tx.query<any>(
      `SELECT * FROM jadwal_cicilan WHERE paket_id = ? ORDER BY termin_ke ASC`,
      [pkg.paket_id]
    );
    if (rows.length === 0) continue;

    // Collect component bill IDs (prefer linked tagihan.paket_id, fallback to stored tagihan_ids_json)
    let linkedBills = await tx.query<any>(
      `SELECT id, nominal_tagihan, nominal_terbayar, sisa_tagihan FROM tagihan WHERE paket_id = ? AND status != 'DIBATALKAN'`,
      [pkg.paket_id]
    );
    if (linkedBills.length === 0 && rows[0].tagihan_ids_json) {
      try {
        const ids: string[] = JSON.parse(rows[0].tagihan_ids_json);
        if (ids.length > 0) {
          const placeholders = ids.map(() => '?').join(',');
          linkedBills = await tx.query<any>(
            `SELECT id, nominal_tagihan, nominal_terbayar, sisa_tagihan FROM tagihan WHERE id IN (${placeholders}) AND status != 'DIBATALKAN'`,
            ids
          );
        }
      } catch {
        linkedBills = [];
      }
    }
    if (linkedBills.length === 0) continue;

    const totalComponentTagihan = linkedBills.reduce((s, b) => s + Number(b.nominal_tagihan || 0), 0);
    const totalComponentPaid = linkedBills.reduce((s, b) => s + Number(b.nominal_terbayar || 0), 0);
    const totalSchedNominal = rows.reduce((s, r) => s + Number(r.nominal || 0), 0);

    // If component bill net total changed (e.g. via Edit Tagihan), proportionally adjust schedule totals while preserving termin count
    if (Math.abs(totalComponentTagihan - totalSchedNominal) > 1 && totalComponentTagihan >= 0) {
      const n = rows.length;
      const base = Math.floor(totalComponentTagihan / n);
      const rem = totalComponentTagihan - base * n;
      for (let i = 0; i < n; i++) {
        rows[i].nominal = i === n - 1 ? base + rem : base;
      }
    }

    let paidPool = totalComponentPaid;
    for (const r of rows) {
      const nom = Number(r.nominal || 0);
      const paidForRow = Math.min(nom, Math.max(0, paidPool));
      const sisa = Math.max(0, nom - paidForRow);
      const status = sisa === 0 && nom > 0 ? 'LUNAS' : paidForRow > 0 ? 'SEBAGIAN' : 'BELUM_LUNAS';
      paidPool = Math.max(0, paidPool - paidForRow);
      await tx.run(
        `UPDATE jadwal_cicilan SET nominal = ?, terbayar = ?, sisa = ?, status = ? WHERE id = ?`,
        [nom, paidForRow, sisa, status, r.id]
      );
    }
  }
}

/**
 * Pure Accumulation Termin 1–6 Package (NO DUPLICATE BILLS!)
 * - Accumulates student's existing real mandatory bills (Kelas A/1/7: SPP 12 bln + UP + UB; Kelas B/2-6/8-9: SPP 12 bln + Daftar Ulang)
 * - Optionally includes checked extra bills (Study Tour, Kelas Khusus, etc.)
 * - Full 1-year (termin=1, jumlah_tahun=1) or multi-year (jumlah_tahun>=2) payment applies tiered Diskon Pelunasan
 *   strictly to SPP + Bangunan + Daftar Ulang (NEVER Uang Pangkal!)
 * - Rounding remainder goes on the FINAL termin!
 */
export async function generateAnnualInstallmentPackage(
  db: DbAdapter,
  user: AuthUser,
  params: {
    tahun_ajaran_id: string;
    siswa_id: string;
    jumlah_cicilan: number; // 1..6
    jumlah_tahun?: number; // 1, 2, 3 (default 1)
    extra_tagihan_ids?: string[];
    apply_diskon_pelunasan?: boolean;
    tanggal_mulai_cicilan?: string;
    auto_generate_mandatory?: boolean;
    // Optional overrides (also keeps backward compatibility)
    spp_bulanan?: number;
    jumlah_bulan_spp?: number;
    uang_bangunan?: number;
    uang_pangkal?: number;
    daftar_ulang?: number;
  }
) {
  await assertYearEditable(db, params.tahun_ajaran_id);
  const termin = Math.min(6, Math.max(1, Math.floor(Number(params.jumlah_cicilan || 1))));
  const jumlahTahun = Math.min(6, Math.max(1, Math.floor(Number(params.jumlah_tahun || 1))));

  const siswa = await db.get<any>(
    `SELECT s.*, j.nama as jenjang_nama FROM master_siswa s LEFT JOIN master_jenjang j ON j.id = s.jenjang_id WHERE s.id = ?`,
    [params.siswa_id]
  );
  if (!siswa) throw new Error('Siswa tidak ditemukan.');

  const ta = await db.get<any>(`SELECT * FROM master_tahun_ajaran WHERE id = ?`, [params.tahun_ajaran_id]);
  if (!ta) throw new Error('Tahun ajaran tidak ditemukan.');

  // Ensure student has their real mandatory bills first (no duplicate bills!)
  if (params.auto_generate_mandatory !== false) {
    await generateMandatoryBillsForStudent(db, user, {
      tahun_ajaran_id: params.tahun_ajaran_id,
      siswa_id: params.siswa_id,
      override_spp: params.spp_bulanan,
      override_uang_bangunan: params.uang_bangunan,
      override_uang_pangkal: params.uang_pangkal,
      override_daftar_ulang: params.daftar_ulang,
    });
  }

  // Check if student already has an active package for this year
  const existingPkg = await db.query<any>(
    `SELECT * FROM jadwal_cicilan WHERE siswa_id = ? AND tahun_ajaran_id = ?`,
    [siswa.id, params.tahun_ajaran_id]
  );
  if (existingPkg.length > 0) {
    const anyPaid = existingPkg.some((p) => Number(p.terbayar || 0) > 0);
    if (anyPaid) {
      throw new Error('Siswa sudah memiliki paket termin aktif yang sebagian sudah dibayar. Batalkan/sesuaikan paket lama terlebih dahulu jika ingin mengganti.');
    }
    // Cleanly replace unpaid old package
    const oldPkgId = existingPkg[0].paket_id;
    await db.run(`UPDATE tagihan SET paket_id = NULL WHERE paket_id = ?`, [oldPkgId]);
    await db.run(`DELETE FROM jadwal_cicilan WHERE paket_id = ?`, [oldPkgId]);
  }

  const settings = await db.get<any>(
    `SELECT diskon_pelunasan_persen, diskon_pelunasan_multi_tahun_persen FROM master_pengaturan LIMIT 1`
  );
  const disc1YrPct = Number(settings?.diskon_pelunasan_persen ?? 5);
  const discMultiYrPct = Number(settings?.diskon_pelunasan_multi_tahun_persen ?? 10);

  // Fetch all active unpaid/partial bills for this student & academic year
  const allYearBills = await db.query<any>(
    `SELECT t.*, jp.kode as jenis_kode, jp.nama as jenis_nama, jp.is_wajib, jp.eligible_potongan_khusus
     FROM tagihan t
     JOIN master_jenis_pembayaran jp ON jp.id = t.jenis_pembayaran_id
     WHERE t.siswa_id = ? AND t.tahun_ajaran_id = ? AND t.status != 'DIBATALKAN' AND t.sisa_tagihan > 0
     ORDER BY t.jatuh_tempo ASC, t.created_at ASC`,
    [siswa.id, params.tahun_ajaran_id]
  );

  const extraSet = new Set(params.extra_tagihan_ids || []);
  const mandatoryCodes = new Set(['SPP', 'UANG_PANGKAL', 'UANG_BANGUNAN', 'DAFTAR_ULANG']);

  const componentBills = allYearBills.filter(
    (b) => mandatoryCodes.has(b.jenis_kode) || Number(b.is_wajib) === 1 || extraSet.has(b.id)
  );

  if (componentBills.length === 0) {
    throw new Error('Tidak ada tagihan belum lunas untuk diakumulasikan ke dalam paket termin.');
  }

  const paketId = `PKT-${Date.now().toString(36).toUpperCase()}`;
  const startDate = new Date(params.tanggal_mulai_cicilan || `${ta.tanggal_mulai.slice(0, 7)}-10`);
  const now = new Date().toISOString();

  // Optional multi-year prepayment (jumlah_tahun >= 2) creates explicit future-year component bill(s) for SPP 12 bln + Daftar Ulang
  const extraYearBillsToCreate: Array<{ id: string; label: string; nominal: number; jpId: string }> = [];
  if (jumlahTahun >= 2 && termin === 1) {
    const sppSample = componentBills.find((b) => b.jenis_kode === 'SPP');
    const sppPerMonth = Number(params.spp_bulanan || sppSample?.nominal_awal || 200000);
    const duNominal = Number(
      params.daftar_ulang || (await resolveTariffNominal(db, params.tahun_ajaran_id, siswa, 'JP-DU', 600000))
    );
    for (let yrIdx = 2; yrIdx <= jumlahTahun; yrIdx++) {
      extraYearBillsToCreate.push({
        id: uuidv4(),
        jpId: 'JP-SPP',
        label: `Pelunasan SPP 12 Bulan (Tahun ke-${yrIdx})`,
        nominal: sppPerMonth * 12,
      });
      if (duNominal > 0) {
        extraYearBillsToCreate.push({
          id: uuidv4(),
          jpId: 'JP-DU',
          label: `Pelunasan Daftar Ulang (Tahun ke-${yrIdx})`,
          nominal: duNominal,
        });
      }
    }
  }

  // Tiered full-payment discount: applies when termin === 1 (full 1 year or >1 year)
  // Strictly on SPP, Uang Bangunan, Daftar Ulang (NEVER Uang Pangkal!)
  const applyPelunasan = params.apply_diskon_pelunasan !== false && termin === 1;
  const diskonPersen = applyPelunasan ? (jumlahTahun >= 2 ? discMultiYrPct : disc1YrPct) : 0;

  let totalGross = 0;
  let totalPotonganSebelum = 0;
  let totalDiskonPelunasan = 0;
  let totalNet = 0;
  const includedIds: string[] = [];
  const schedule: any[] = [];

  await db.transaction(async (tx) => {
    // 1. Insert any multi-year prepayment bills (only when jumlahTahun >= 2)
    for (const eb of extraYearBillsToCreate) {
      const pelDisc = diskonPersen > 0 ? Math.round((eb.nominal * diskonPersen) / 100) : 0;
      const net = Math.max(0, eb.nominal - pelDisc);
      await tx.run(
        `INSERT INTO tagihan (id, tahun_ajaran_id, siswa_id, unit_id, kelas_id, jenis_pembayaran_id, skema, periode_bulan, periode_label, jatuh_tempo, nominal_awal, nominal_potongan, nominal_tagihan, nominal_terbayar, sisa_tagihan, status, is_piutang_lama, paket_id, catatan, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'CICILAN', ?, ?, ?, ?, ?, ?, 0, ?, 'BELUM_LUNAS', 0, ?, ?, ?)`,
        [
          eb.id,
          params.tahun_ajaran_id,
          siswa.id,
          siswa.unit_id,
          siswa.kelas_id,
          eb.jpId,
          ta.tanggal_mulai.slice(0, 7),
          eb.label,
          startDate.toISOString().slice(0, 10),
          eb.nominal,
          pelDisc,
          net,
          net,
          paketId,
          `Pelunasan ${jumlahTahun} Tahun | Diskon Pelunasan ${diskonPersen}%`,
          now,
        ]
      );
      totalGross += eb.nominal;
      totalDiskonPelunasan += pelDisc;
      totalNet += net;
      includedIds.push(eb.id);
    }

    // 2. Link existing real component bills to this paketId (NEVER duplicating!) and apply pelunasan discount if applicable
    for (const b of componentBills) {
      const nomAwal = Number(b.nominal_awal || 0);
      const nomPotExisting = Number(b.nominal_potongan || 0);
      const sisaExisting = Number(b.sisa_tagihan || 0);
      const paidExisting = Number(b.nominal_terbayar || 0);

      totalGross += nomAwal;
      totalPotonganSebelum += nomPotExisting;

      const isEligiblePelunasan =
        diskonPersen > 0 &&
        b.jenis_kode !== 'UANG_PANGKAL' &&
        (b.jenis_kode === 'SPP' || b.jenis_kode === 'UANG_BANGUNAN' || b.jenis_kode === 'DAFTAR_ULANG');

      let addDisc = 0;
      if (isEligiblePelunasan && sisaExisting > 0) {
        addDisc = Math.round((sisaExisting * diskonPersen) / 100);
      }

      const newPot = nomPotExisting + addDisc;
      const newTagihan = Math.max(paidExisting, nomAwal - newPot);
      const newSisa = Math.max(0, newTagihan - paidExisting);
      const newStatus = newSisa === 0 ? 'LUNAS' : paidExisting > 0 ? 'SEBAGIAN' : 'BELUM_LUNAS';
      const noteSuffix = addDisc > 0 ? ` | Diskon Pelunasan ${diskonPersen}% (-Rp${addDisc.toLocaleString('id-ID')})` : '';
      const newCatatan = `${b.catatan || ''}${noteSuffix}`.replace(/^\s*\|\s*/, '').trim() || null;

      await tx.run(
        `UPDATE tagihan SET paket_id = ?, skema = 'CICILAN', nominal_potongan = ?, nominal_tagihan = ?, sisa_tagihan = ?, status = ?, catatan = ? WHERE id = ?`,
        [paketId, newPot, newTagihan, newSisa, newStatus, newCatatan, b.id]
      );

      totalDiskonPelunasan += addDisc;
      totalNet += newSisa;
      includedIds.push(b.id);
    }

    // 3. Split accumulated remaining total into 1..6 termins (rounding remainder on LAST termin)
    const basePerTermin = Math.floor(totalNet / termin);
    const remainder = totalNet - basePerTermin * termin;

    for (let i = 1; i <= termin; i++) {
      const amount = i === termin ? basePerTermin + remainder : basePerTermin;
      const due = new Date(startDate);
      due.setUTCMonth(due.getUTCMonth() + (i - 1) * Math.max(1, Math.floor(12 / termin)));
      const dueStr = due.toISOString().slice(0, 10);

      const schedId = uuidv4();
      await tx.run(
        `INSERT INTO jadwal_cicilan (id, tahun_ajaran_id, siswa_id, paket_id, termin_ke, total_termin, jatuh_tempo, nominal, terbayar, sisa, status, tagihan_ids_json, diskon_pelunasan, jumlah_tahun, catatan, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'BELUM_LUNAS', ?, ?, ?, ?, ?)`,
        [
          schedId,
          params.tahun_ajaran_id,
          siswa.id,
          paketId,
          i,
          termin,
          dueStr,
          amount,
          amount,
          JSON.stringify(includedIds),
          i === 1 ? totalDiskonPelunasan : 0,
          jumlahTahun,
          `Akumulasi ${includedIds.length} komponen tagihan (${termin} termin${jumlahTahun > 1 ? `, ${jumlahTahun} tahun` : ''})`,
          now,
        ]
      );
      schedule.push({ id: schedId, termin_ke: i, total_termin: termin, jatuh_tempo: dueStr, nominal: amount });
    }

    await writeAuditLog(tx, {
      user,
      aksi: 'CREATE_PAKET_CICILAN',
      modul: 'TAGIHAN',
      record_id: paketId,
      data_sesudah: {
        siswa_id: siswa.id,
        totalGross,
        totalPotonganSebelum,
        totalDiskonPelunasan,
        diskonPersen,
        jumlahTahun,
        totalNet,
        termin,
        included_tagihan_count: includedIds.length,
      },
      keterangan: `Akumulasi paket termin (${termin} termin, ${jumlahTahun} thn, ${includedIds.length} komponen, diskon pelunasan ${diskonPersen}%) total Rp${totalNet.toLocaleString('id-ID')} untuk ${siswa.nama_lengkap}`,
    });
  });

  return {
    paket_id: paketId,
    total_gross: totalGross,
    total_potongan: totalPotonganSebelum + totalDiskonPelunasan,
    diskon_pelunasan: totalDiskonPelunasan,
    diskon_persen: diskonPersen,
    jumlah_tahun: jumlahTahun,
    total_net: totalNet,
    termin,
    component_count: includedIds.length,
    schedule,
  };
}

export async function cancelInstallmentPackage(db: DbAdapter, user: AuthUser, paketId: string) {
  const rows = await db.query<any>(`SELECT * FROM jadwal_cicilan WHERE paket_id = ? ORDER BY termin_ke ASC`, [paketId]);
  if (rows.length === 0) throw new Error('Paket termin tidak ditemukan.');
  await assertYearEditable(db, rows[0].tahun_ajaran_id);

  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE tagihan SET paket_id = NULL, skema = CASE WHEN jenis_pembayaran_id = 'JP-SPP' THEN 'BULANAN' ELSE 'TAHUNAN' END WHERE paket_id = ?`,
      [paketId]
    );
    await tx.run(`DELETE FROM jadwal_cicilan WHERE paket_id = ?`, [paketId]);
    await writeAuditLog(tx, {
      user,
      aksi: 'CANCEL_PAKET_CICILAN',
      modul: 'TAGIHAN',
      record_id: paketId,
      data_sebelum: rows,
      keterangan: `Pembatalan skema paket termin ${paketId} (tagihan komponen tetap utuh)`,
    });
  });

  return { cancelled: true, paket_id: paketId };
}

/**
 * Priority allocation when paying a Termin (Akumulasi):
 * 1. Uang Pangkal / Daftar Ulang
 * 2. Uang Bangunan
 * 3. SPP bulanan berurutan (Juli -> Juni)
 * 4. Tagihan tambahan (Study Tour, Kelas Khusus, dll.)
 */
async function buildTerminComponentAllocations(
  tx: DbClient,
  siswaId: string,
  paketId: string,
  amountToPay: number
): Promise<CustomAllocationInput[]> {
  const bills = await tx.query<any>(
    `SELECT t.*, jp.kode as jenis_kode
     FROM tagihan t
     JOIN master_jenis_pembayaran jp ON jp.id = t.jenis_pembayaran_id
     WHERE t.siswa_id = ? AND t.paket_id = ? AND t.sisa_tagihan > 0 AND t.status != 'DIBATALKAN'`,
    [siswaId, paketId]
  );

  const priorityRank = (kode: string) => {
    if (kode === 'UANG_PANGKAL' || kode === 'DAFTAR_ULANG') return 1;
    if (kode === 'UANG_BANGUNAN') return 2;
    if (kode === 'SPP') return 3;
    return 4;
  };

  bills.sort((a, b) => {
    const pa = priorityRank(a.jenis_kode);
    const pb = priorityRank(b.jenis_kode);
    if (pa !== pb) return pa - pb;
    const perA = String(a.periode_bulan || a.jatuh_tempo || '');
    const perB = String(b.periode_bulan || b.jatuh_tempo || '');
    return perA.localeCompare(perB);
  });

  let rem = amountToPay;
  const allocs: CustomAllocationInput[] = [];
  for (const b of bills) {
    if (rem <= 0) break;
    const due = Number(b.sisa_tagihan || 0);
    if (due <= 0) continue;
    const take = Math.min(rem, due);
    allocs.push({ tagihan_id: b.id, nominal: take });
    rem -= take;
  }
  return allocs;
}

export interface PaymentMethodInput {
  metode: 'TUNAI' | 'TRANSFER' | 'TABUNGAN';
  nominal: number;
  bank_tujuan?: string;
  pengirim?: string;
  tanggal_transfer?: string;
  file_id?: string;
  auto_verify_transfer?: boolean;
}

export interface CustomAllocationInput {
  tagihan_id: string;
  nominal: number;
}

function normalizeWaPhone(raw?: string | null): string {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (digits.length < 9) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  return digits;
}

export async function prepareWhatsAppForTransaction(
  db: DbClient,
  user: AuthUser,
  trxId: string,
  baseUrl?: string
): Promise<{ id: string; no_whatsapp: string; parent_name: string; pesan: string; wa_url: string; status: string } | null> {
  const trx = await db.get<any>(
    `SELECT tr.*, s.nis, s.nama_lengkap as siswa_nama, u.nama as unit_nama, k.nama_kelas
     FROM transaksi tr
     JOIN master_siswa s ON s.id = tr.siswa_id
     JOIN master_unit u ON u.id = tr.unit_id
     LEFT JOIN data_kelas k ON k.id = tr.kelas_id
     WHERE tr.id = ?`,
    [trxId]
  );
  if (!trx) return null;

  // Strictly check parent with a registered WhatsApp number; if none -> skip silently (return null)
  const parent = await db.get<any>(
    `SELECT ot.nama_lengkap, ot.whatsapp FROM master_relasi_orang_tua r
     JOIN master_orang_tua ot ON ot.id = r.orang_tua_id
     WHERE r.siswa_id = ? AND TRIM(COALESCE(ot.whatsapp, '')) != ''
     ORDER BY r.is_primary DESC LIMIT 1`,
    [trx.siswa_id]
  );
  const phone = normalizeWaPhone(parent?.whatsapp);
  if (!phone) return null;

  const methods = await db.query<any>(`SELECT metode, nominal FROM transaksi_metode WHERE transaksi_id = ?`, [trx.id]);
  const kw = await db.get<any>(`SELECT * FROM kwitansi WHERE transaksi_id = ?`, [trx.id]);
  const allocations = await db.query<any>(
    `SELECT a.nominal_dialokasikan, t.periode_label, t.sisa_tagihan, t.status as tagihan_status
     FROM alokasi_pembayaran a JOIN tagihan t ON t.id = a.tagihan_id
     WHERE a.transaksi_id = ?`,
    [trx.id]
  );
  const sisaRow = await db.get<{ sisa: number }>(
    `SELECT COALESCE(SUM(sisa_tagihan),0) as sisa FROM tagihan WHERE siswa_id = ? AND status != 'LUNAS' AND status != 'DIBATALKAN'`,
    [trx.siswa_id]
  );

  const metodeStr = methods.map((m) => `${m.metode}: Rp${Number(m.nominal).toLocaleString('id-ID')}`).join(', ');
  const origin = baseUrl || process.env.PUBLIC_BASE_URL || 'http://localhost:4000';

  let pesan = '';
  if (trx.status === 'PENDING_VERIFICATION') {
    pesan = [
      `Assalamu'alaikum Bapak/Ibu ${parent.nama_lengkap},`,
      ``,
      `Kami informasikan bahwa *bukti transfer pembayaran* telah kami terima dan saat ini berstatus *MENUNGGU VERIFIKASI (PENDING)* oleh bagian keuangan:`,
      `• Nama Siswa: ${trx.siswa_nama} (NIS: ${trx.nis})`,
      `• Unit / Kelas: ${trx.unit_nama} / ${trx.nama_kelas || '-'}`,
      `• Tanggal: ${trx.tanggal}`,
      `• No. Referensi: ${trx.no_transaksi}`,
      `• Nominal Transfer: Rp${Number(trx.total_bayar).toLocaleString('id-ID')}`,
      ``,
      `Kwitansi resmi akan diterbitkan setelah mutasi bank selesai diverifikasi. Terima kasih.`,
      `— Bagian Keuangan Yayasan Keluarga Muslim (SIKEU-BU)`,
    ].join('\n');
  } else {
    const rincian = allocations
      .map((a) => {
        const sisaTxt = Number(a.sisa_tagihan) > 0 ? ` (Sisa: Rp${Number(a.sisa_tagihan).toLocaleString('id-ID')})` : ' (LUNAS)';
        return `  - ${a.periode_label}: Rp${Number(a.nominal_dialokasikan).toLocaleString('id-ID')}${sisaTxt}`;
      })
      .join('\n');
    const verifyLink = kw ? `${origin}/?verify=${kw.verify_token}` : '-';
    pesan = [
      `Assalamu'alaikum Bapak/Ibu ${parent.nama_lengkap},`,
      ``,
      `Terima kasih atas pembayaran pendidikan di *Yayasan Keluarga Muslim (Bustanul Ulum)*:`,
      `• Nama Siswa: ${trx.siswa_nama} (NIS: ${trx.nis})`,
      `• Unit / Kelas: ${trx.unit_nama} / ${trx.nama_kelas || '-'}`,
      `• Tanggal: ${trx.tanggal}`,
      `• No. Kwitansi: ${kw?.no_kwitansi || '-'}`,
      `• Rincian Pembayaran:`,
      rincian || `  - Total Pembayaran: Rp${Number(trx.total_bayar).toLocaleString('id-ID')}`,
      `• Metode: ${metodeStr}`,
      `• Total Dibayar: *Rp${Number(trx.total_bayar).toLocaleString('id-ID')}*`,
      `• Total Sisa Kewajiban: Rp${Number(sisaRow?.sisa ?? 0).toLocaleString('id-ID')}`,
      `• Bukti & Verifikasi QR: ${verifyLink}`,
      ``,
      `Jazakumullahu khairan katsiran.`,
      `— Bagian Keuangan SIKEU-BU`,
    ].join('\n');
  }

  const waUrl = `https://wa.me/${phone}?text=${encodeURIComponent(pesan)}`;
  const id = uuidv4();
  const now = new Date().toISOString();

  await db.run(
    `INSERT INTO whatsapp_logs (id, transaksi_id, kwitansi_id, siswa_id, no_whatsapp, pesan, status, operator_id, updated_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'PREPARED', ?, ?, ?)`,
    [id, trx.id, kw?.id || null, trx.siswa_id, phone, pesan, user.id, now, now]
  );

  return { id, no_whatsapp: phone, parent_name: parent.nama_lengkap, pesan, wa_url: waUrl, status: 'PREPARED' };
}

export async function prepareWhatsAppForSavings(
  db: DbClient,
  user: AuthUser,
  tabunganMutasiId: string,
  baseUrl?: string
): Promise<{ id: string; no_whatsapp: string; parent_name: string; pesan: string; wa_url: string; status: string } | null> {
  const mut = await db.get<any>(
    `SELECT tm.*, s.nis, s.nama_lengkap as siswa_nama, u.nama as unit_nama, k.nama_kelas
     FROM tabungan_mutasi tm
     JOIN master_siswa s ON s.id = tm.siswa_id
     JOIN master_unit u ON u.id = tm.unit_id
     LEFT JOIN data_kelas k ON k.id = s.kelas_id
     WHERE tm.id = ?`,
    [tabunganMutasiId]
  );
  if (!mut) return null;

  const parent = await db.get<any>(
    `SELECT ot.nama_lengkap, ot.whatsapp FROM master_relasi_orang_tua r
     JOIN master_orang_tua ot ON ot.id = r.orang_tua_id
     WHERE r.siswa_id = ? AND TRIM(COALESCE(ot.whatsapp, '')) != ''
     ORDER BY r.is_primary DESC LIMIT 1`,
    [mut.siswa_id]
  );
  const phone = normalizeWaPhone(parent?.whatsapp);
  if (!phone) return null;

  const kw = await db.get<any>(`SELECT * FROM kwitansi WHERE tabungan_mutasi_id = ?`, [mut.id]);
  const origin = baseUrl || process.env.PUBLIC_BASE_URL || 'http://localhost:4000';
  const verifyLink = kw ? `${origin}/?verify=${kw.verify_token}` : '-';
  const jenisLabel =
    mut.jenis_mutasi === 'SETORAN'
      ? 'SETORAN TABUNGAN'
      : mut.jenis_mutasi === 'PENARIKAN'
      ? 'PENARIKAN TABUNGAN'
      : mut.jenis_mutasi;

  const pesan = [
    `Assalamu'alaikum Bapak/Ibu ${parent.nama_lengkap},`,
    ``,
    `Kami informasikan transaksi *${jenisLabel}* di *Yayasan Keluarga Muslim (Bustanul Ulum)* telah berhasil dicatat:`,
    `• Nama Siswa: ${mut.siswa_nama} (NIS: ${mut.nis})`,
    `• Unit / Kelas: ${mut.unit_nama} / ${mut.nama_kelas || '-'}`,
    `• Tanggal: ${mut.tanggal}`,
    `• No. Bukti / Mutasi: ${kw?.no_kwitansi || mut.no_mutasi}`,
    `• Jenis Transaksi: *${jenisLabel}*`,
    `• Nominal: *Rp${Number(mut.nominal).toLocaleString('id-ID')}*`,
    `• Saldo Sebelum: Rp${Number(mut.saldo_sebelum).toLocaleString('id-ID')}`,
    `• Saldo Akhir Tabungan: *Rp${Number(mut.saldo_sesudah).toLocaleString('id-ID')}*`,
    ...(mut.keterangan ? [`• Keterangan: ${mut.keterangan}`] : []),
    `• Bukti & Verifikasi QR: ${verifyLink}`,
    ``,
    `Jazakumullahu khairan katsiran.`,
    `— Bagian Keuangan SIKEU-BU`,
  ].join('\n');

  const waUrl = `https://wa.me/${phone}?text=${encodeURIComponent(pesan)}`;
  const id = uuidv4();
  const now = new Date().toISOString();

  await db.run(
    `INSERT INTO whatsapp_logs (id, transaksi_id, kwitansi_id, siswa_id, no_whatsapp, pesan, status, operator_id, updated_at, created_at)
     VALUES (?, NULL, ?, ?, ?, ?, 'PREPARED', ?, ?, ?)`,
    [id, kw?.id || null, mut.siswa_id, phone, pesan, user.id, now, now]
  );

  return { id, no_whatsapp: phone, parent_name: parent.nama_lengkap, pesan, wa_url: waUrl, status: 'PREPARED' };
}

/**
 * PRD §19: Payment Transaction Engine
 * - Combination methods (TUNAI + TRANSFER + TABUNGAN) stored separately
 * - Idempotency key prevents double-click duplicates
 * - Pending Transfer DOES NOT mark bills paid, DOES NOT add to Kas Sekolah, DOES NOT issue final receipt
 * - FIFO Allocation: oldest academic year first, then oldest due date
 * - Savings payment deducts student savings ledger & obligation, NEVER double-counted as Kas Sekolah cash inflow!
 */
export async function createPaymentTransaction(
  db: DbAdapter,
  user: AuthUser,
  params: {
    tahun_ajaran_id: string;
    siswa_id: string;
    tanggal: string;
    methods: PaymentMethodInput[];
    selected_tagihan_ids?: string[];
    custom_allocations?: CustomAllocationInput[];
    paket_id?: string;
    idempotency_key?: string;
    catatan?: string;
    base_url?: string;
  }
) {
  await assertYearEditable(db, params.tahun_ajaran_id);

  if (!params.methods || params.methods.length === 0) {
    throw new Error('Minimal satu metode pembayaran harus diisi.');
  }

  if (params.idempotency_key) {
    const dup = await db.get<any>(`SELECT * FROM transaksi WHERE idempotency_key = ?`, [params.idempotency_key]);
    if (dup) {
      return { transaksi: dup, duplicate_prevented: true };
    }
  }

  const siswa = await db.get<any>(`SELECT * FROM master_siswa WHERE id = ?`, [params.siswa_id]);
  if (!siswa) throw new Error('Siswa tidak ditemukan.');

  const totalBayar = params.methods.reduce((sum, m) => sum + Number(m.nominal || 0), 0);
  if (totalBayar <= 0) throw new Error('Total nominal pembayaran harus lebih dari 0.');

  const tabunganPart = params.methods
    .filter((m) => m.metode === 'TABUNGAN')
    .reduce((sum, m) => sum + Number(m.nominal || 0), 0);

  if (tabunganPart > 0) {
    const saldoTabungan = await getStudentSavingsBalance(db, siswa.id);
    if (saldoTabungan < tabunganPart) {
      throw new Error(
        `Saldo tabungan siswa tidak mencukupi (Saldo: Rp${saldoTabungan.toLocaleString('id-ID')}, Dipakai: Rp${tabunganPart.toLocaleString('id-ID')}).`
      );
    }
  }

  const hasPendingTransfer = params.methods.some(
    (m) => m.metode === 'TRANSFER' && !m.auto_verify_transfer
  );

  const unit = await db.get<any>(`SELECT kode FROM master_unit WHERE id = ?`, [siswa.unit_id]);
  const [yr, mo] = params.tanggal.slice(0, 7).split('-');
  const trxPrefix = `TRX/${unit?.kode || 'YKM'}/${yr}/${mo}/`;
  const now = new Date().toISOString();

  return db.transaction(async (tx) => {
    const noTransaksi = await nextSequence(tx, 'transaksi', 'no_transaksi', trxPrefix);
    const trxId = uuidv4();
    const status = hasPendingTransfer ? 'PENDING_VERIFICATION' : 'SUCCESS';

    let effectiveCustomAllocations = params.custom_allocations;
    if (params.paket_id && (!effectiveCustomAllocations || effectiveCustomAllocations.length === 0)) {
      effectiveCustomAllocations = await buildTerminComponentAllocations(tx, siswa.id, params.paket_id, totalBayar);
    }

    const plannedAllocJson =
      effectiveCustomAllocations && effectiveCustomAllocations.length > 0
        ? JSON.stringify(effectiveCustomAllocations)
        : null;

    await tx.run(
      `INSERT INTO transaksi (id, no_transaksi, tahun_ajaran_id, siswa_id, unit_id, kelas_id, tanggal, total_bayar, total_dialokasikan, kelebihan_bayar, status, operator_id, is_reversal, idempotency_key, catatan, planned_allocations_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, 0, ?, ?, ?, ?)`,
      [
        trxId,
        noTransaksi,
        params.tahun_ajaran_id,
        siswa.id,
        siswa.unit_id,
        siswa.kelas_id,
        params.tanggal,
        totalBayar,
        status,
        user.id,
        params.idempotency_key || null,
        params.catatan || null,
        plannedAllocJson,
        now,
      ]
    );

    for (const m of params.methods) {
      const verifStatus =
        m.metode === 'TRANSFER' && !m.auto_verify_transfer ? 'PENDING_VERIFICATION' : 'VERIFIED';
      await tx.run(
        `INSERT INTO transaksi_metode (id, transaksi_id, metode, nominal, bank_tujuan, pengirim, tanggal_transfer, file_id, verification_status, verified_by, verified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          uuidv4(),
          trxId,
          m.metode,
          Number(m.nominal),
          m.bank_tujuan || null,
          m.pengirim || null,
          m.tanggal_transfer || (m.metode === 'TRANSFER' ? params.tanggal : null),
          m.file_id || null,
          verifStatus,
          verifStatus === 'VERIFIED' ? user.id : null,
          verifStatus === 'VERIFIED' ? now : null,
        ]
      );
    }

    let allocationSummary: any = { allocated: 0, overpayment: 0, details: [], kwitansi: null };

    if (!hasPendingTransfer) {
      allocationSummary = await finalizeVerifiedPayment(
        tx,
        user,
        trxId,
        noTransaksi,
        params.tahun_ajaran_id,
        siswa,
        params.tanggal,
        totalBayar,
        params.methods,
        params.selected_tagihan_ids,
        effectiveCustomAllocations
      );
    }

    await writeAuditLog(tx, {
      user,
      aksi: hasPendingTransfer ? 'CREATE_PAYMENT_PENDING_TRANSFER' : 'CREATE_PAYMENT_SUCCESS',
      modul: 'TRANSAKSI',
      record_id: trxId,
      data_sesudah: { no_transaksi: noTransaksi, total_bayar: totalBayar, status, methods: params.methods, custom_allocations: params.custom_allocations },
      keterangan: hasPendingTransfer
        ? `Input transfer pending ${noTransaksi} menunggu verifikasi`
        : `Pembayaran berhasil ${noTransaksi} Rp${totalBayar.toLocaleString('id-ID')}`,
    });

    // Auto-prepare WhatsApp notification if parent has a registered WhatsApp number (else null -> silently ignored)
    const whatsapp_ready = await prepareWhatsAppForTransaction(tx, user, trxId, params.base_url);

    const savedTrx = await tx.get(`SELECT * FROM transaksi WHERE id = ?`, [trxId]);
    return { transaksi: savedTrx, ...allocationSummary, whatsapp_ready };
  });
}

async function finalizeVerifiedPayment(
  tx: DbClient,
  user: AuthUser,
  trxId: string,
  noTransaksi: string,
  tahunAjaranId: string,
  siswa: any,
  tanggal: string,
  totalBayar: number,
  methods: Array<{ metode: string; nominal: number }>,
  selectedTagihanIds?: string[],
  customAllocations?: CustomAllocationInput[]
) {
  const now = new Date().toISOString();

  // Fetch unpaid bills for student ordered strictly by OLDEST academic year, then OLDEST due date (PRD §18 & §19.3)
  let unpaidBills = await tx.query<any>(
    `SELECT t.*, ta.tanggal_mulai as ta_mulai
     FROM tagihan t
     JOIN master_tahun_ajaran ta ON ta.id = t.tahun_ajaran_id
     WHERE t.siswa_id = ? AND t.sisa_tagihan > 0 AND t.status != 'DIBATALKAN'
     ORDER BY ta.tanggal_mulai ASC, t.jatuh_tempo ASC, t.created_at ASC`,
    [siswa.id]
  );

  let remaining = totalBayar;
  let totalAllocated = 0;
  const details: any[] = [];
  const billById = new Map(unpaidBills.map((b) => [b.id, b]));
  const updatedSisaMap = new Map<string, number>();

  // Step 1: Execute explicit per-bill partial/custom allocations first (e.g., Bangunan 1jt + SPP Agustus 200rb)
  if (customAllocations && customAllocations.length > 0) {
    for (const ca of customAllocations) {
      if (remaining <= 0) break;
      const reqAmt = Number(ca.nominal || 0);
      if (reqAmt <= 0) continue;
      const bill = billById.get(ca.tagihan_id);
      if (!bill) continue;
      const currentDue = updatedSisaMap.has(bill.id) ? updatedSisaMap.get(bill.id)! : Number(bill.sisa_tagihan);
      if (currentDue <= 0) continue;

      const alloc = Math.min(remaining, currentDue, reqAmt);
      if (alloc <= 0) continue;

      const newSisa = Math.max(0, currentDue - alloc);
      const newPaid = Math.max(0, Number(bill.nominal_tagihan) - newSisa);
      const newStatus = newSisa === 0 ? 'LUNAS' : 'SEBAGIAN';

      await tx.run(
        `UPDATE tagihan SET nominal_terbayar = ?, sisa_tagihan = ?, status = ? WHERE id = ?`,
        [newPaid, newSisa, newStatus, bill.id]
      );
      await tx.run(
        `INSERT INTO alokasi_pembayaran (id, transaksi_id, tagihan_id, tahun_ajaran_tagihan_id, nominal_dialokasikan, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [uuidv4(), trxId, bill.id, bill.tahun_ajaran_id, alloc, now]
      );

      updatedSisaMap.set(bill.id, newSisa);
      remaining -= alloc;
      totalAllocated += alloc;
      details.push({ tagihan_id: bill.id, periode_label: bill.periode_label, nominal_dialokasikan: alloc, sisa_tagihan: newSisa });
    }
  }

  // Step 2: Allocate any remaining amount FIFO (prioritizing selectedTagihanIds if specified)
  if (remaining > 0) {
    if (selectedTagihanIds && selectedTagihanIds.length > 0) {
      const selectedSet = new Set(selectedTagihanIds);
      const chosen = unpaidBills.filter((b) => selectedSet.has(b.id));
      const rest = unpaidBills.filter((b) => !selectedSet.has(b.id));
      unpaidBills = [...chosen, ...rest];
    }

    for (const bill of unpaidBills) {
      if (remaining <= 0) break;
      const currentDue = updatedSisaMap.has(bill.id) ? updatedSisaMap.get(bill.id)! : Number(bill.sisa_tagihan);
      if (currentDue <= 0) continue;

      const alloc = Math.min(remaining, currentDue);
      const newSisa = Math.max(0, currentDue - alloc);
      const newPaid = Math.max(0, Number(bill.nominal_tagihan) - newSisa);
      const newStatus = newSisa === 0 ? 'LUNAS' : 'SEBAGIAN';

      await tx.run(
        `UPDATE tagihan SET nominal_terbayar = ?, sisa_tagihan = ?, status = ? WHERE id = ?`,
        [newPaid, newSisa, newStatus, bill.id]
      );
      await tx.run(
        `INSERT INTO alokasi_pembayaran (id, transaksi_id, tagihan_id, tahun_ajaran_tagihan_id, nominal_dialokasikan, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [uuidv4(), trxId, bill.id, bill.tahun_ajaran_id, alloc, now]
      );

      updatedSisaMap.set(bill.id, newSisa);
      remaining -= alloc;
      totalAllocated += alloc;
      details.push({ tagihan_id: bill.id, periode_label: bill.periode_label, nominal_dialokasikan: alloc, sisa_tagihan: newSisa });
    }
  }

  const overpayment = Math.max(0, remaining);

  await tx.run(
    `UPDATE transaksi SET total_dialokasikan = ?, kelebihan_bayar = ?, status = 'SUCCESS' WHERE id = ?`,
    [totalAllocated, overpayment, trxId]
  );

  const [yr, mo] = tanggal.slice(0, 7).split('-');

  // Process each payment method ledger properly:
  // - TABUNGAN -> deducts student savings ledger ONLY (NOT Kas Sekolah!)
  // - TUNAI / TRANSFER -> adds to Kas Sekolah ledger!
  for (const m of methods) {
    const amt = Number(m.nominal);
    if (amt <= 0) continue;
    if (m.metode === 'TABUNGAN') {
      const saldoSebelum = await getStudentSavingsBalance(tx, siswa.id);
      if (saldoSebelum < amt) {
        throw new Error('Saldo tabungan siswa tidak mencukupi saat finalisasi pembayaran.');
      }
      const saldoSesudah = saldoSebelum - amt;
      const noMutasiTab = await nextSequence(tx, 'tabungan_mutasi', 'no_mutasi', `TAB/${yr}/${mo}/`);
      await tx.run(
        `INSERT INTO tabungan_mutasi (id, no_mutasi, tahun_ajaran_id, siswa_id, unit_id, tanggal, jenis_mutasi, nominal, saldo_sebelum, saldo_sesudah, transaksi_ref_id, operator_id, is_reversal, keterangan, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'PEMBAYARAN', ?, ?, ?, ?, ?, 0, ?, ?)`,
        [
          uuidv4(),
          noMutasiTab,
          tahunAjaranId,
          siswa.id,
          siswa.unit_id,
          tanggal,
          amt,
          saldoSebelum,
          saldoSesudah,
          trxId,
          user.id,
          `Pemotongan tabungan untuk pembayaran ${noTransaksi}`,
          now,
        ]
      );
    } else {
      // TUNAI or Verified TRANSFER -> enters KAS SEKOLAH
      const noMutasiKas = await nextSequence(tx, 'kas_mutasi', 'no_mutasi', `KAS/${yr}/${mo}/`);
      await tx.run(
        `INSERT INTO kas_mutasi (id, no_mutasi, tahun_ajaran_id, tanggal, jenis_transaksi, sumber, tujuan, kategori, nominal, metode, unit_id, operator_id, referensi_id, referensi_tipe, is_reversal, keterangan, created_at)
         VALUES (?, ?, ?, ?, 'PENERIMAAN', ?, 'KAS SEKOLAH', 'Pembayaran Pendidikan', ?, ?, ?, ?, ?, 'TRANSAKSI', 0, ?, ?)`,
        [
          uuidv4(),
          noMutasiKas,
          tahunAjaranId,
          tanggal,
          siswa.nama_lengkap,
          amt,
          m.metode,
          siswa.unit_id,
          user.id,
          trxId,
          `Pembayaran ${m.metode} (${noTransaksi})`,
          now,
        ]
      );
    }
  }

  // Sync any linked Termin 1–6 installment schedules with updated component bill progress
  await syncInstallmentSchedulesForStudent(tx, siswa.id);

  // Issue final unique receipt (KWITANSI) with QR verification token
  const sisaKewajiban = await getStudentTotalArrears(tx, siswa.id);
  const noKwitansi = await generateReceiptNumber(tx, siswa.unit_id, tanggal, 'PEMBAYARAN');
  const verifyToken = `vrf-${crypto.randomBytes(8).toString('hex')}`;
  const kwitansiId = uuidv4();

  await tx.run(
    `INSERT INTO kwitansi (id, no_kwitansi, verify_token, tahun_ajaran_id, transaksi_id, tipe, siswa_id, unit_id, tanggal, total_nominal, sisa_kewajiban, status, cetak_count, diterbitkan_oleh, created_at)
     VALUES (?, ?, ?, ?, ?, 'PEMBAYARAN', ?, ?, ?, ?, ?, 'VALID', 1, ?, ?)`,
    [
      kwitansiId,
      noKwitansi,
      verifyToken,
      tahunAjaranId,
      trxId,
      siswa.id,
      siswa.unit_id,
      tanggal,
      totalBayar,
      sisaKewajiban,
      user.id,
      now,
    ]
  );

  const kwitansi = await tx.get(`SELECT * FROM kwitansi WHERE id = ?`, [kwitansiId]);
  return { allocated: totalAllocated, overpayment, details, kwitansi };
}

export async function verifyTransferTransaction(
  db: DbAdapter,
  user: AuthUser,
  trxId: string,
  decision: 'VERIFIED' | 'REJECTED',
  rejectReason?: string,
  baseUrl?: string
) {
  const trx = await db.get<any>(`SELECT * FROM transaksi WHERE id = ?`, [trxId]);
  if (!trx) throw new Error('Transaksi tidak ditemukan.');
  if (trx.status !== 'PENDING_VERIFICATION') {
    throw new Error(`Transaksi ${trx.no_transaksi} tidak dalam status Pending Verification.`);
  }
  await assertYearEditable(db, trx.tahun_ajaran_id);

  const siswa = await db.get<any>(`SELECT * FROM master_siswa WHERE id = ?`, [trx.siswa_id]);
  const methods = await db.query<any>(`SELECT * FROM transaksi_metode WHERE transaksi_id = ?`, [trxId]);
  const now = new Date().toISOString();

  return db.transaction(async (tx) => {
    if (decision === 'REJECTED') {
      await tx.run(`UPDATE transaksi SET status = 'REJECTED' WHERE id = ?`, [trxId]);
      await tx.run(
        `UPDATE transaksi_metode SET verification_status = 'REJECTED', verified_by = ?, verified_at = ?, reject_reason = ? WHERE transaksi_id = ? AND metode = 'TRANSFER'`,
        [user.id, now, rejectReason || 'Bukti transfer tidak valid', trxId]
      );
      await writeAuditLog(tx, {
        user,
        aksi: 'REJECT_TRANSFER',
        modul: 'TRANSAKSI',
        record_id: trxId,
        data_sesudah: { status: 'REJECTED', reason: rejectReason },
        keterangan: `Transfer ${trx.no_transaksi} ditolak: ${rejectReason || '-'}`,
      });
      return { status: 'REJECTED', transaksi_id: trxId };
    }

    await tx.run(
      `UPDATE transaksi_metode SET verification_status = 'VERIFIED', verified_by = ?, verified_at = ? WHERE transaksi_id = ? AND metode = 'TRANSFER'`,
      [user.id, now, trxId]
    );

    let plannedAllocs: CustomAllocationInput[] | undefined;
    if (trx.planned_allocations_json) {
      try {
        plannedAllocs = JSON.parse(trx.planned_allocations_json);
      } catch {
        plannedAllocs = undefined;
      }
    }

    const res = await finalizeVerifiedPayment(
      tx,
      user,
      trxId,
      trx.no_transaksi,
      trx.tahun_ajaran_id,
      siswa,
      trx.tanggal,
      Number(trx.total_bayar),
      methods,
      undefined,
      plannedAllocs
    );

    await writeAuditLog(tx, {
      user,
      aksi: 'VERIFY_TRANSFER',
      modul: 'TRANSAKSI',
      record_id: trxId,
      data_sesudah: { status: 'SUCCESS', kwitansi: res.kwitansi?.no_kwitansi },
      keterangan: `Transfer ${trx.no_transaksi} diverifikasi dan dialokasikan. Kwitansi: ${res.kwitansi?.no_kwitansi}`,
    });

    const whatsapp_ready = await prepareWhatsAppForTransaction(tx, user, trxId, baseUrl);
    return { status: 'SUCCESS', transaksi_id: trxId, ...res, whatsapp_ready };
  });
}

/**
 * PRD §19.6: Reversal / Transaksi Pembalik
 * Original transaction is NEVER deleted — a reversal record is created, allocations restored,
 * Kas/Tabungan reversed, and Kwitansi marked CANCELLED.
 */
export async function reverseTransaction(
  db: DbAdapter,
  user: AuthUser,
  trxId: string,
  alasan: string
) {
  if (!alasan || !alasan.trim()) throw new Error('Alasan reversal wajib diisi.');
  const trx = await db.get<any>(`SELECT * FROM transaksi WHERE id = ?`, [trxId]);
  if (!trx) throw new Error('Transaksi tidak ditemukan.');
  if (trx.status !== 'SUCCESS' || Number(trx.is_reversal) === 1) {
    throw new Error('Hanya transaksi berstatus SUCCESS (bukan reversal) yang dapat dibatalkan melalui reversal.');
  }
  await assertYearEditable(db, trx.tahun_ajaran_id);

  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const [yr, mo] = today.slice(0, 7).split('-');

  return db.transaction(async (tx) => {
    const revId = uuidv4();
    const revNo = `REV-${trx.no_transaksi}`;

    await tx.run(`UPDATE transaksi SET status = 'REVERSED' WHERE id = ?`, [trxId]);
    await tx.run(
      `INSERT INTO transaksi (id, no_transaksi, tahun_ajaran_id, siswa_id, unit_id, kelas_id, tanggal, total_bayar, total_dialokasikan, kelebihan_bayar, status, operator_id, is_reversal, reversal_of_id, catatan, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'REVERSAL', ?, 1, ?, ?, ?)`,
      [
        revId,
        revNo,
        trx.tahun_ajaran_id,
        trx.siswa_id,
        trx.unit_id,
        trx.kelas_id,
        today,
        -Number(trx.total_bayar),
        -Number(trx.total_dialokasikan),
        -Number(trx.kelebihan_bayar),
        user.id,
        trxId,
        `Reversal dari ${trx.no_transaksi}: ${alasan}`,
        now,
      ]
    );

    // Restore allocated bills
    const allocations = await tx.query<any>(`SELECT * FROM alokasi_pembayaran WHERE transaksi_id = ?`, [trxId]);
    for (const a of allocations) {
      const bill = await tx.get<any>(`SELECT * FROM tagihan WHERE id = ?`, [a.tagihan_id]);
      if (bill) {
        const newPaid = Math.max(0, Number(bill.nominal_terbayar) - Number(a.nominal_dialokasikan));
        const newSisa = Math.max(0, Number(bill.nominal_tagihan) - newPaid);
        const newStatus = newPaid === 0 ? 'BELUM_LUNAS' : 'SEBAGIAN';
        await tx.run(
          `UPDATE tagihan SET nominal_terbayar = ?, sisa_tagihan = ?, status = ? WHERE id = ?`,
          [newPaid, newSisa, newStatus, bill.id]
        );
      }
    }

    // Reverse Kas Sekolah mutations tied to this transaction
    const kasRows = await tx.query<any>(
      `SELECT * FROM kas_mutasi WHERE referensi_id = ? AND referensi_tipe = 'TRANSAKSI' AND is_reversal = 0`,
      [trxId]
    );
    for (const k of kasRows) {
      const noKas = await nextSequence(tx, 'kas_mutasi', 'no_mutasi', `KAS/${yr}/${mo}/`);
      await tx.run(
        `INSERT INTO kas_mutasi (id, no_mutasi, tahun_ajaran_id, tanggal, jenis_transaksi, sumber, tujuan, kategori, nominal, metode, unit_id, operator_id, referensi_id, referensi_tipe, is_reversal, reversal_of_id, keterangan, created_at)
         VALUES (?, ?, ?, ?, 'REVERSAL', 'KAS SEKOLAH', ?, 'Reversal Pembayaran', ?, ?, ?, ?, ?, 'TRANSAKSI', 1, ?, ?, ?)`,
        [
          uuidv4(),
          noKas,
          trx.tahun_ajaran_id,
          today,
          k.sumber,
          Number(k.nominal),
          k.metode,
          k.unit_id,
          user.id,
          revId,
          k.id,
          `Pembalik ${k.no_mutasi}: ${alasan}`,
          now,
        ]
      );
    }

    // Reverse Student Savings deductions tied to this transaction
    const tabRows = await tx.query<any>(
      `SELECT * FROM tabungan_mutasi WHERE transaksi_ref_id = ? AND is_reversal = 0`,
      [trxId]
    );
    for (const tb of tabRows) {
      const saldoSebelum = await getStudentSavingsBalance(tx, trx.siswa_id);
      const saldoSesudah = saldoSebelum + Number(tb.nominal);
      const noTab = await nextSequence(tx, 'tabungan_mutasi', 'no_mutasi', `TAB/${yr}/${mo}/`);
      await tx.run(
        `INSERT INTO tabungan_mutasi (id, no_mutasi, tahun_ajaran_id, siswa_id, unit_id, tanggal, jenis_mutasi, nominal, saldo_sebelum, saldo_sesudah, transaksi_ref_id, operator_id, is_reversal, reversal_of_id, keterangan, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'REVERSAL', ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        [
          uuidv4(),
          noTab,
          trx.tahun_ajaran_id,
          trx.siswa_id,
          trx.unit_id,
          today,
          Number(tb.nominal),
          saldoSebelum,
          saldoSesudah,
          revId,
          user.id,
          tb.id,
          `Pengembalian tabungan dari reversal ${trx.no_transaksi}: ${alasan}`,
          now,
        ]
      );
    }

    // Sync installment schedules after reversal
    await syncInstallmentSchedulesForStudent(tx, trx.siswa_id);

    // Mark receipt as CANCELLED (QR public verification will now show CANCELLED)
    await tx.run(`UPDATE kwitansi SET status = 'CANCELLED' WHERE transaksi_id = ?`, [trxId]);

    await writeAuditLog(tx, {
      user,
      aksi: 'REVERSE_TRANSAKSI',
      modul: 'TRANSAKSI',
      record_id: trxId,
      data_sebelum: trx,
      data_sesudah: { reversal_id: revId, reversal_no: revNo, alasan },
      keterangan: `Reversal transaksi ${trx.no_transaksi}: ${alasan}`,
    });

    return { reversal_id: revId, no_reversal: revNo, original_id: trxId };
  });
}

export async function createSavingsMutation(
  db: DbAdapter,
  user: AuthUser,
  params: {
    tahun_ajaran_id: string;
    siswa_id: string;
    tanggal: string;
    jenis_mutasi: 'SALDO_AWAL' | 'SETORAN' | 'PENARIKAN' | 'KOREKSI';
    nominal: number;
    keterangan?: string;
    base_url?: string;
  }
) {
  await assertYearEditable(db, params.tahun_ajaran_id);
  const amt = Number(params.nominal);
  if (amt <= 0) throw new Error('Nominal tabungan harus lebih dari 0.');

  const siswa = await db.get<any>(`SELECT * FROM master_siswa WHERE id = ?`, [params.siswa_id]);
  if (!siswa) throw new Error('Siswa tidak ditemukan.');

  const [yr, mo] = params.tanggal.slice(0, 7).split('-');
  const now = new Date().toISOString();

  return db.transaction(async (tx) => {
    const saldoSebelum = await getStudentSavingsBalance(tx, siswa.id);
    const isDebit = params.jenis_mutasi === 'PENARIKAN';
    if (isDebit && saldoSebelum < amt) {
      throw new Error(`Saldo tabungan tidak cukup (Saldo: Rp${saldoSebelum.toLocaleString('id-ID')}).`);
    }
    const saldoSesudah = isDebit ? saldoSebelum - amt : saldoSebelum + amt;
    const noMutasi = await nextSequence(tx, 'tabungan_mutasi', 'no_mutasi', `TAB/${yr}/${mo}/`);
    const id = uuidv4();

    await tx.run(
      `INSERT INTO tabungan_mutasi (id, no_mutasi, tahun_ajaran_id, siswa_id, unit_id, tanggal, jenis_mutasi, nominal, saldo_sebelum, saldo_sesudah, operator_id, is_reversal, keterangan, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [id, noMutasi, params.tahun_ajaran_id, siswa.id, siswa.unit_id, params.tanggal, params.jenis_mutasi, amt, saldoSebelum, saldoSesudah, user.id, params.keterangan || null, now]
    );

    let kwitansi = null;
    if (params.jenis_mutasi === 'PENARIKAN' || params.jenis_mutasi === 'SETORAN') {
      const noKw = await generateReceiptNumber(tx, siswa.unit_id, params.tanggal, 'TABUNGAN');
      const kwId = uuidv4();
      const verifyToken = `vrftab-${crypto.randomBytes(8).toString('hex')}`;
      await tx.run(
        `INSERT INTO kwitansi (id, no_kwitansi, verify_token, tahun_ajaran_id, tabungan_mutasi_id, tipe, siswa_id, unit_id, tanggal, total_nominal, sisa_kewajiban, status, cetak_count, diterbitkan_oleh, created_at)
         VALUES (?, ?, ?, ?, ?, 'TABUNGAN', ?, ?, ?, ?, ?, 'VALID', 1, ?, ?)`,
        [kwId, noKw, verifyToken, params.tahun_ajaran_id, id, siswa.id, siswa.unit_id, params.tanggal, amt, saldoSesudah, user.id, now]
      );
      kwitansi = await tx.get(`SELECT * FROM kwitansi WHERE id = ?`, [kwId]);
    }

    await writeAuditLog(tx, {
      user,
      aksi: `TABUNGAN_${params.jenis_mutasi}`,
      modul: 'TABUNGAN',
      record_id: id,
      data_sesudah: { no_mutasi: noMutasi, nominal: amt, saldo_sebelum: saldoSebelum, saldo_sesudah: saldoSesudah },
      keterangan: `${params.jenis_mutasi} tabungan ${siswa.nama_lengkap} sebesar Rp${amt.toLocaleString('id-ID')}`,
    });

    // Auto-prepare WhatsApp notification for Setoran & Penarikan if parent has registered WhatsApp (else null -> silently ignored)
    let whatsapp_ready = null;
    if (params.jenis_mutasi === 'SETORAN' || params.jenis_mutasi === 'PENARIKAN') {
      whatsapp_ready = await prepareWhatsAppForSavings(tx, user, id, params.base_url);
    }

    const mutasi = await tx.get(`SELECT * FROM tabungan_mutasi WHERE id = ?`, [id]);
    return { mutasi, kwitansi, whatsapp_ready };
  });
}

/**
 * PRD §22: Expense Approval with Strict Self-Approval Prevention
 */
export async function decideExpense(
  db: DbAdapter,
  user: AuthUser,
  expenseId: string,
  decision: 'APPROVED' | 'REJECTED',
  alasanPenolakan?: string
) {
  const exp = await db.get<any>(`SELECT * FROM pengeluaran WHERE id = ?`, [expenseId]);
  if (!exp) throw new Error('Pengajuan pengeluaran tidak ditemukan.');
  if (exp.status !== 'PENDING_APPROVAL') {
    throw new Error('Hanya pengajuan berstatus PENDING_APPROVAL yang dapat diproses.');
  }
  await assertYearEditable(db, exp.tahun_ajaran_id);

  // PRD §22.4: Pencegahan Persetujuan Sendiri!
  if (exp.pengaju_id === user.id) {
    throw new Error(
      'Pencegahan Persetujuan Sendiri (PRD §22.4): Pengguna tidak diperbolehkan menyetujui atau menolak pengajuan pengeluaran miliknya sendiri. Harus diproses oleh pejabat alternatif yang berwenang.'
    );
  }

  const now = new Date().toISOString();
  const [yr, mo] = exp.tanggal.slice(0, 7).split('-');

  return db.transaction(async (tx) => {
    if (decision === 'REJECTED') {
      await tx.run(
        `UPDATE pengeluaran SET status = 'REJECTED', penyetuju_id = ?, alasan_penolakan = ?, waktu_persetujuan = ? WHERE id = ?`,
        [user.id, alasanPenolakan || 'Ditolak oleh penyetuju', now, expenseId]
      );
      await writeAuditLog(tx, {
        user,
        aksi: 'REJECT_PENGELUARAN',
        modul: 'PENGELUARAN',
        record_id: expenseId,
        data_sesudah: { status: 'REJECTED', alasan: alasanPenolakan },
        keterangan: `Penolakan pengeluaran ${exp.no_pengajuan}: ${alasanPenolakan || '-'}`,
      });
      return tx.get(`SELECT * FROM pengeluaran WHERE id = ?`, [expenseId]);
    }

    // Approved -> record Kas Sekolah outflow
    const noKas = await nextSequence(tx, 'kas_mutasi', 'no_mutasi', `KAS/${yr}/${mo}/`);
    const kasId = uuidv4();
    await tx.run(
      `INSERT INTO kas_mutasi (id, no_mutasi, tahun_ajaran_id, tanggal, jenis_transaksi, sumber, tujuan, kategori, nominal, metode, unit_id, operator_id, referensi_id, referensi_tipe, is_reversal, keterangan, created_at)
       VALUES (?, ?, ?, ?, 'PENGELUARAN', 'KAS SEKOLAH', ?, ?, ?, ?, ?, ?, ?, 'PENGELUARAN', 0, ?, ?)`,
      [
        kasId,
        noKas,
        exp.tahun_ajaran_id,
        exp.tanggal,
        exp.penerima,
        exp.kategori,
        Number(exp.nominal),
        exp.metode_pembayaran,
        exp.unit_id,
        user.id,
        expenseId,
        `${exp.no_pengajuan} — ${exp.deskripsi}`,
        now,
      ]
    );

    await tx.run(
      `UPDATE pengeluaran SET status = 'APPROVED', penyetuju_id = ?, waktu_persetujuan = ?, kas_mutasi_id = ? WHERE id = ?`,
      [user.id, now, kasId, expenseId]
    );

    await writeAuditLog(tx, {
      user,
      aksi: 'APPROVE_PENGELUARAN',
      modul: 'PENGELUARAN',
      record_id: expenseId,
      data_sesudah: { status: 'APPROVED', kas_mutasi_id: kasId, nominal: exp.nominal },
      keterangan: `Persetujuan pengeluaran ${exp.no_pengajuan} Rp${Number(exp.nominal).toLocaleString('id-ID')} masuk ke KAS SEKOLAH`,
    });

    return tx.get(`SELECT * FROM pengeluaran WHERE id = ?`, [expenseId]);
  });
}

// ============================================================================
// EDIT TAGIHAN SISWA & EDIT TRANSAKSI PEMBAYARAN (Dengan Sinkronisasi Penuh & Audit Log)
// ============================================================================
export async function editBill(
  db: DbAdapter,
  user: AuthUser,
  tagihanId: string,
  params: {
    jenis_pembayaran_id?: string;
    periode_label?: string;
    jatuh_tempo?: string;
    nominal_awal?: number;
    nominal_potongan?: number;
    catatan?: string;
    alasan_edit?: string;
  }
) {
  const bill = await db.get<any>(`SELECT * FROM tagihan WHERE id = ?`, [tagihanId]);
  if (!bill) throw new Error('Tagihan tidak ditemukan.');
  if (bill.status === 'DIBATALKAN') throw new Error('Tagihan yang sudah dibatalkan tidak dapat diedit.');
  if (!bill.is_piutang_lama) {
    await assertYearEditable(db, bill.tahun_ajaran_id);
  }

  const newJenisId = params.jenis_pembayaran_id || bill.jenis_pembayaran_id;
  const newLabel = params.periode_label !== undefined ? String(params.periode_label).trim() : bill.periode_label;
  const newDue = params.jatuh_tempo || bill.jatuh_tempo;
  const newAwal = params.nominal_awal !== undefined ? Number(params.nominal_awal) : Number(bill.nominal_awal);
  const newPot = params.nominal_potongan !== undefined ? Number(params.nominal_potongan) : Number(bill.nominal_potongan);
  if (newAwal < 0 || newPot < 0) throw new Error('Nominal dan potongan tidak boleh negatif.');

  const newNet = Math.max(0, newAwal - newPot);
  const paid = Number(bill.nominal_terbayar || 0);
  if (newNet < paid) {
    throw new Error(
      `Nominal tagihan baru (Rp${newNet.toLocaleString('id-ID')}) tidak boleh lebih kecil dari nominal yang sudah dibayar (Rp${paid.toLocaleString('id-ID')}). Edit transaksi pembayarannya terlebih dahulu.`
    );
  }

  const newSisa = Math.max(0, newNet - paid);
  const newStatus = newSisa === 0 ? 'LUNAS' : paid > 0 ? 'SEBAGIAN' : 'BELUM_LUNAS';
  const newCatatan = params.catatan !== undefined ? params.catatan : bill.catatan;

  return db.transaction(async (tx) => {
    await tx.run(
      `UPDATE tagihan
       SET jenis_pembayaran_id = ?, periode_label = ?, jatuh_tempo = ?, nominal_awal = ?, nominal_potongan = ?, nominal_tagihan = ?, sisa_tagihan = ?, status = ?, catatan = ?
       WHERE id = ?`,
      [newJenisId, newLabel, newDue, newAwal, newPot, newNet, newSisa, newStatus, newCatatan, tagihanId]
    );

    await syncInstallmentSchedulesForStudent(tx, bill.siswa_id, bill.tahun_ajaran_id);

    const updated = await tx.get<any>(`SELECT * FROM tagihan WHERE id = ?`, [tagihanId]);
    await writeAuditLog(tx, {
      user,
      aksi: 'EDIT_TAGIHAN',
      modul: 'TAGIHAN',
      record_id: tagihanId,
      data_sebelum: bill,
      data_sesudah: updated,
      keterangan: `Edit tagihan "${bill.periode_label}": Rp${Number(bill.nominal_tagihan).toLocaleString('id-ID')} -> Rp${newNet.toLocaleString('id-ID')}${params.alasan_edit ? ` (${params.alasan_edit})` : ''}`,
    });
    return updated;
  });
}

export async function deleteBill(db: DbAdapter, user: AuthUser, tagihanId: string, alasan?: string) {
  const bill = await db.get<any>(`SELECT * FROM tagihan WHERE id = ?`, [tagihanId]);
  if (!bill) throw new Error('Tagihan tidak ditemukan.');
  if (!bill.is_piutang_lama) {
    await assertYearEditable(db, bill.tahun_ajaran_id);
  }
  if (Number(bill.nominal_terbayar || 0) > 0) {
    throw new Error('Tagihan yang sudah memiliki pembayaran tidak dapat dihapus. Edit atau batalkan transaksi pembayarannya terlebih dahulu.');
  }

  return db.transaction(async (tx) => {
    await tx.run(`DELETE FROM tagihan WHERE id = ?`, [tagihanId]);
    await syncInstallmentSchedulesForStudent(tx, bill.siswa_id, bill.tahun_ajaran_id);
    await writeAuditLog(tx, {
      user,
      aksi: 'DELETE_TAGIHAN',
      modul: 'TAGIHAN',
      record_id: tagihanId,
      data_sebelum: bill,
      keterangan: `Hapus tagihan "${bill.periode_label}" Rp${Number(bill.nominal_tagihan).toLocaleString('id-ID')}${alasan ? ` — ${alasan}` : ''}`,
    });
    return { deleted: true, id: tagihanId };
  });
}

export async function editPaymentTransaction(
  db: DbAdapter,
  user: AuthUser,
  trxId: string,
  params: {
    tanggal: string;
    methods: PaymentMethodInput[];
    custom_allocations?: CustomAllocationInput[];
    catatan?: string;
    alasan_edit: string;
  }
) {
  if (!params.alasan_edit || !params.alasan_edit.trim()) {
    throw new Error('Alasan koreksi/edit pembayaran wajib diisi untuk jejak Audit Log.');
  }
  if (!params.methods || params.methods.length === 0) {
    throw new Error('Minimal satu metode pembayaran wajib diisi.');
  }

  const trx = await db.get<any>(`SELECT * FROM transaksi WHERE id = ?`, [trxId]);
  if (!trx) throw new Error('Transaksi pembayaran tidak ditemukan.');
  if (Number(trx.is_reversal) === 1 || trx.status === 'REVERSED') {
    throw new Error('Transaksi reversal atau yang sudah dibatalkan tidak dapat diedit.');
  }
  await assertYearEditable(db, trx.tahun_ajaran_id);

  const siswa = await db.get<any>(`SELECT * FROM master_siswa WHERE id = ?`, [trx.siswa_id]);
  if (!siswa) throw new Error('Data siswa tidak ditemukan.');

  const totalBayar = params.methods.reduce((s, m) => s + Number(m.nominal || 0), 0);
  if (totalBayar <= 0) throw new Error('Total nominal pembayaran harus lebih dari 0.');

  const hasPendingTransfer = params.methods.some((m) => m.metode === 'TRANSFER' && !m.auto_verify_transfer);
  const newTanggal = params.tanggal || trx.tanggal;
  const [yr, mo] = newTanggal.slice(0, 7).split('-');
  const now = new Date().toISOString();

  return db.transaction(async (tx) => {
    const oldMethods = await tx.query<any>(`SELECT * FROM transaksi_metode WHERE transaksi_id = ?`, [trxId]);
    const oldAllocations = await tx.query<any>(`SELECT * FROM alokasi_pembayaran WHERE transaksi_id = ?`, [trxId]);

    const oldTabunganUsed =
      trx.status === 'SUCCESS'
        ? oldMethods.filter((m) => m.metode === 'TABUNGAN').reduce((s, m) => s + Number(m.nominal || 0), 0)
        : 0;
    const newTabunganUsed = !hasPendingTransfer
      ? params.methods.filter((m) => m.metode === 'TABUNGAN').reduce((s, m) => s + Number(m.nominal || 0), 0)
      : 0;

    // Validate savings balance delta before touching anything
    if (newTabunganUsed > oldTabunganUsed) {
      const currentSaldo = await getStudentSavingsBalance(tx, siswa.id);
      const extraNeeded = newTabunganUsed - oldTabunganUsed;
      if (currentSaldo < extraNeeded) {
        throw new Error(
          `Saldo tabungan siswa tidak mencukupi untuk tambahan potong tabungan sebesar Rp${extraNeeded.toLocaleString('id-ID')} (Saldo saat ini: Rp${currentSaldo.toLocaleString('id-ID')}).`
        );
      }
    }

    // 1. Rollback old allocations on tagihan if previously SUCCESS
    if (trx.status === 'SUCCESS') {
      for (const a of oldAllocations) {
        const bill = await tx.get<any>(`SELECT * FROM tagihan WHERE id = ?`, [a.tagihan_id]);
        if (!bill) continue;
        const rolledPaid = Math.max(0, Number(bill.nominal_terbayar) - Number(a.nominal_dialokasikan));
        const rolledSisa = Math.max(0, Number(bill.nominal_tagihan) - rolledPaid);
        const rolledStatus = rolledPaid === 0 ? 'BELUM_LUNAS' : rolledSisa === 0 ? 'LUNAS' : 'SEBAGIAN';
        await tx.run(
          `UPDATE tagihan SET nominal_terbayar = ?, sisa_tagihan = ?, status = ? WHERE id = ?`,
          [rolledPaid, rolledSisa, rolledStatus, bill.id]
        );
      }
      await tx.run(`DELETE FROM alokasi_pembayaran WHERE transaksi_id = ?`, [trxId]);
      await tx.run(`DELETE FROM kas_mutasi WHERE referensi_id = ? AND referensi_tipe = 'TRANSAKSI' AND is_reversal = 0`, [trxId]);
    }

    // 2. Record net savings adjustment if TABUNGAN amount changed
    if (newTabunganUsed !== oldTabunganUsed) {
      const saldoSebelum = await getStudentSavingsBalance(tx, siswa.id);
      const delta = oldTabunganUsed - newTabunganUsed; // positive = refund to savings, negative = additional deduction
      const saldoSesudah = saldoSebelum + delta;
      const noTab = await nextSequence(tx, 'tabungan_mutasi', 'no_mutasi', `TAB/${yr}/${mo}/`);
      await tx.run(
        `INSERT INTO tabungan_mutasi (id, no_mutasi, tahun_ajaran_id, siswa_id, unit_id, tanggal, jenis_mutasi, nominal, saldo_sebelum, saldo_sesudah, transaksi_ref_id, operator_id, is_reversal, keterangan, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        [
          uuidv4(),
          noTab,
          trx.tahun_ajaran_id,
          siswa.id,
          siswa.unit_id,
          newTanggal,
          delta > 0 ? 'KOREKSI' : 'PEMBAYARAN',
          Math.abs(delta),
          saldoSebelum,
          saldoSesudah,
          trxId,
          user.id,
          `Koreksi edit pembayaran ${trx.no_transaksi}: ${params.alasan_edit}`,
          now,
        ]
      );
    }

    // 3. Replace transaksi_metode
    await tx.run(`DELETE FROM transaksi_metode WHERE transaksi_id = ?`, [trxId]);
    for (const m of params.methods) {
      const verifStatus = m.metode === 'TRANSFER' && !m.auto_verify_transfer ? 'PENDING_VERIFICATION' : 'VERIFIED';
      await tx.run(
        `INSERT INTO transaksi_metode (id, transaksi_id, metode, nominal, bank_tujuan, pengirim, tanggal_transfer, file_id, verification_status, verified_by, verified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          uuidv4(),
          trxId,
          m.metode,
          Number(m.nominal),
          m.bank_tujuan || null,
          m.pengirim || null,
          m.tanggal_transfer || (m.metode === 'TRANSFER' ? newTanggal : null),
          m.file_id || null,
          verifStatus,
          verifStatus === 'VERIFIED' ? user.id : null,
          verifStatus === 'VERIFIED' ? now : null,
        ]
      );
    }

    const plannedAllocJson =
      params.custom_allocations && params.custom_allocations.length > 0
        ? JSON.stringify(params.custom_allocations)
        : null;

    let totalAllocated = 0;
    let overpayment = 0;
    const newDetails: any[] = [];
    let kwitansi: any = await tx.get(`SELECT * FROM kwitansi WHERE transaksi_id = ?`, [trxId]);

    if (!hasPendingTransfer) {
      // 4. Re-allocate onto rolled-back tagihan
      const unpaidBills = await tx.query<any>(
        `SELECT t.*, ta.tanggal_mulai as ta_mulai
         FROM tagihan t
         JOIN master_tahun_ajaran ta ON ta.id = t.tahun_ajaran_id
         WHERE t.siswa_id = ? AND t.sisa_tagihan > 0 AND t.status != 'DIBATALKAN'
         ORDER BY ta.tanggal_mulai ASC, t.jatuh_tempo ASC, t.created_at ASC`,
        [siswa.id]
      );
      const billById = new Map(unpaidBills.map((b) => [b.id, b]));
      const updatedSisaMap = new Map<string, number>();
      let remaining = totalBayar;

      if (params.custom_allocations && params.custom_allocations.length > 0) {
        for (const ca of params.custom_allocations) {
          if (remaining <= 0) break;
          const reqAmt = Number(ca.nominal || 0);
          if (reqAmt <= 0) continue;
          const bill = billById.get(ca.tagihan_id);
          if (!bill) continue;
          const curDue = updatedSisaMap.has(bill.id) ? updatedSisaMap.get(bill.id)! : Number(bill.sisa_tagihan);
          if (curDue <= 0) continue;
          const alloc = Math.min(remaining, curDue, reqAmt);
          if (alloc <= 0) continue;

          const newSisa = Math.max(0, curDue - alloc);
          const newPaid = Math.max(0, Number(bill.nominal_tagihan) - newSisa);
          const newStatus = newSisa === 0 ? 'LUNAS' : 'SEBAGIAN';
          await tx.run(`UPDATE tagihan SET nominal_terbayar = ?, sisa_tagihan = ?, status = ? WHERE id = ?`, [
            newPaid,
            newSisa,
            newStatus,
            bill.id,
          ]);
          await tx.run(
            `INSERT INTO alokasi_pembayaran (id, transaksi_id, tagihan_id, tahun_ajaran_tagihan_id, nominal_dialokasikan, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [uuidv4(), trxId, bill.id, bill.tahun_ajaran_id, alloc, now]
          );
          updatedSisaMap.set(bill.id, newSisa);
          remaining -= alloc;
          totalAllocated += alloc;
          newDetails.push({ tagihan_id: bill.id, periode_label: bill.periode_label, nominal_dialokasikan: alloc, sisa_tagihan: newSisa });
        }
      }

      // Allocate any leftover FIFO
      for (const bill of unpaidBills) {
        if (remaining <= 0) break;
        const curDue = updatedSisaMap.has(bill.id) ? updatedSisaMap.get(bill.id)! : Number(bill.sisa_tagihan);
        if (curDue <= 0) continue;
        const alloc = Math.min(remaining, curDue);
        const newSisa = Math.max(0, curDue - alloc);
        const newPaid = Math.max(0, Number(bill.nominal_tagihan) - newSisa);
        const newStatus = newSisa === 0 ? 'LUNAS' : 'SEBAGIAN';
        await tx.run(`UPDATE tagihan SET nominal_terbayar = ?, sisa_tagihan = ?, status = ? WHERE id = ?`, [
          newPaid,
          newSisa,
          newStatus,
          bill.id,
        ]);
        await tx.run(
          `INSERT INTO alokasi_pembayaran (id, transaksi_id, tagihan_id, tahun_ajaran_tagihan_id, nominal_dialokasikan, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [uuidv4(), trxId, bill.id, bill.tahun_ajaran_id, alloc, now]
        );
        updatedSisaMap.set(bill.id, newSisa);
        remaining -= alloc;
        totalAllocated += alloc;
        newDetails.push({ tagihan_id: bill.id, periode_label: bill.periode_label, nominal_dialokasikan: alloc, sisa_tagihan: newSisa });
      }

      overpayment = Math.max(0, remaining);

      // 5. Re-record Kas Sekolah for TUNAI / TRANSFER
      for (const m of params.methods) {
        const amt = Number(m.nominal || 0);
        if (amt <= 0 || m.metode === 'TABUNGAN') continue;
        const noKas = await nextSequence(tx, 'kas_mutasi', 'no_mutasi', `KAS/${yr}/${mo}/`);
        await tx.run(
          `INSERT INTO kas_mutasi (id, no_mutasi, tahun_ajaran_id, tanggal, jenis_transaksi, sumber, tujuan, kategori, nominal, metode, unit_id, operator_id, referensi_id, referensi_tipe, is_reversal, keterangan, created_at)
           VALUES (?, ?, ?, ?, 'PENERIMAAN', ?, 'KAS SEKOLAH', 'Pembayaran Pendidikan', ?, ?, ?, ?, ?, 'TRANSAKSI', 0, ?, ?)`,
          [
            uuidv4(),
            noKas,
            trx.tahun_ajaran_id,
            newTanggal,
            siswa.nama_lengkap,
            amt,
            m.metode,
            siswa.unit_id,
            user.id,
            trxId,
            `Pembayaran ${m.metode} (${trx.no_transaksi} — dikoreksi)`,
            now,
          ]
        );
      }

      await tx.run(
        `UPDATE transaksi
         SET tanggal = ?, total_bayar = ?, total_dialokasikan = ?, kelebihan_bayar = ?, status = 'SUCCESS', catatan = ?, planned_allocations_json = ?
         WHERE id = ?`,
        [newTanggal, totalBayar, totalAllocated, overpayment, params.catatan ?? trx.catatan, plannedAllocJson, trxId]
      );

      // 6. Sync receipt (kwitansi)
      const sisaKewajiban = await getStudentTotalArrears(tx, siswa.id);
      if (kwitansi) {
        await tx.run(
          `UPDATE kwitansi SET tanggal = ?, total_nominal = ?, sisa_kewajiban = ?, status = 'VALID' WHERE id = ?`,
          [newTanggal, totalBayar, sisaKewajiban, kwitansi.id]
        );
        kwitansi = await tx.get(`SELECT * FROM kwitansi WHERE id = ?`, [kwitansi.id]);
      } else {
        const noKwitansi = await generateReceiptNumber(tx, siswa.unit_id, newTanggal, 'PEMBAYARAN');
        const verifyToken = `vrf-${crypto.randomBytes(8).toString('hex')}`;
        const kwId = uuidv4();
        await tx.run(
          `INSERT INTO kwitansi (id, no_kwitansi, verify_token, tahun_ajaran_id, transaksi_id, tipe, siswa_id, unit_id, tanggal, total_nominal, sisa_kewajiban, status, cetak_count, diterbitkan_oleh, created_at)
           VALUES (?, ?, ?, ?, ?, 'PEMBAYARAN', ?, ?, ?, ?, ?, 'VALID', 1, ?, ?)`,
          [kwId, noKwitansi, verifyToken, trx.tahun_ajaran_id, trxId, siswa.id, siswa.unit_id, newTanggal, totalBayar, sisaKewajiban, user.id, now]
        );
        kwitansi = await tx.get(`SELECT * FROM kwitansi WHERE id = ?`, [kwId]);
      }
    } else {
      await tx.run(
        `UPDATE transaksi
         SET tanggal = ?, total_bayar = ?, total_dialokasikan = 0, kelebihan_bayar = 0, status = 'PENDING_VERIFICATION', catatan = ?, planned_allocations_json = ?
         WHERE id = ?`,
        [newTanggal, totalBayar, params.catatan ?? trx.catatan, plannedAllocJson, trxId]
      );
    }

    await syncInstallmentSchedulesForStudent(tx, siswa.id);

    const updatedTrx = await tx.get(`SELECT * FROM transaksi WHERE id = ?`, [trxId]);
    await writeAuditLog(tx, {
      user,
      aksi: 'EDIT_TRANSAKSI',
      modul: 'TRANSAKSI',
      record_id: trxId,
      data_sebelum: { transaksi: trx, methods: oldMethods, allocations: oldAllocations },
      data_sesudah: { transaksi: updatedTrx, methods: params.methods, allocations: newDetails, alasan_edit: params.alasan_edit },
      keterangan: `Edit transaksi ${trx.no_transaksi}: Rp${Number(trx.total_bayar).toLocaleString('id-ID')} -> Rp${totalBayar.toLocaleString('id-ID')} | Alasan: ${params.alasan_edit}`,
    });

    return { transaksi: updatedTrx, kwitansi, details: newDetails };
  });
}
