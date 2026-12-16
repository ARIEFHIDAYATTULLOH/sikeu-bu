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

/**
 * PRD §17: Annual & Installment Package (1–6 termin)
 * Combines prorated SPP + Uang Bangunan + Uang Pangkal.
 * Special discount applies ONLY to SPP & Uang Bangunan (NOT Uang Pangkal).
 * Optional Diskon Pelunasan applies if 1-time full payment (SPP 12m + UB + UP).
 * Rounding remainder is placed on the FINAL installment!
 */
export async function generateAnnualInstallmentPackage(
  db: DbAdapter,
  user: AuthUser,
  params: {
    tahun_ajaran_id: string;
    siswa_id: string;
    spp_bulanan: number;
    jumlah_bulan_spp: number; // 1..12 (prorated for mid-year entrants)
    uang_bangunan: number;
    uang_pangkal: number;
    jumlah_cicilan: number; // 1..6
    apply_diskon_pelunasan?: boolean;
    tanggal_mulai_cicilan?: string;
  }
) {
  await assertYearEditable(db, params.tahun_ajaran_id);
  const termin = Math.min(6, Math.max(1, Math.floor(params.jumlah_cicilan)));
  const months = Math.min(12, Math.max(1, Math.floor(params.jumlah_bulan_spp)));

  const siswa = await db.get<any>(`SELECT * FROM master_siswa WHERE id = ?`, [params.siswa_id]);
  if (!siswa) throw new Error('Siswa tidak ditemukan.');

  const settings = await db.get<any>(`SELECT diskon_pelunasan_persen FROM master_pengaturan LIMIT 1`);
  const disc = await getActiveDiscountForStudent(db, siswa.id, params.tahun_ajaran_id);

  const sppGross = Number(params.spp_bulanan) * months;
  const ubGross = Number(params.uang_bangunan);
  const upGross = Number(params.uang_pangkal);

  let sppPot = disc && Number(disc.berlaku_spp) === 1 ? calcDiscountAmount(sppGross, disc) : 0;
  let ubPot = disc && Number(disc.berlaku_bangunan) === 1 ? calcDiscountAmount(ubGross, disc) : 0;

  // Diskon pelunasan ONLY if 12m SPP + UB + UP paid in 1 full payment
  let diskonPelunasan = 0;
  if (params.apply_diskon_pelunasan && termin === 1 && months === 12) {
    const pct = Number(settings?.diskon_pelunasan_persen ?? 5);
    const eligibleBase = (sppGross - sppPot) + (ubGross - ubPot);
    diskonPelunasan = Math.round((eligibleBase * pct) / 100);
  }

  const totalGross = sppGross + ubGross + upGross;
  const totalPotongan = sppPot + ubPot + diskonPelunasan;
  const totalNet = Math.max(0, totalGross - totalPotongan);

  // Split into 1..6 installments; rounding remainder goes on the LAST installment (PRD §17)
  const basePerTermin = Math.floor(totalNet / termin);
  const remainder = totalNet - basePerTermin * termin;

  const paketId = `PKT-${Date.now().toString(36).toUpperCase()}`;
  const startDate = new Date(params.tanggal_mulai_cicilan || '2026-07-10');
  const now = new Date().toISOString();
  const schedule: any[] = [];

  await db.transaction(async (tx) => {
    for (let i = 1; i <= termin; i++) {
      const amount = i === termin ? basePerTermin + remainder : basePerTermin;
      const due = new Date(startDate);
      due.setUTCMonth(due.getUTCMonth() + (i - 1) * Math.max(1, Math.floor(12 / termin)));
      const dueStr = due.toISOString().slice(0, 10);

      const schedId = uuidv4();
      await tx.run(
        `INSERT INTO jadwal_cicilan (id, tahun_ajaran_id, siswa_id, paket_id, termin_ke, total_termin, jatuh_tempo, nominal, terbayar, sisa, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'BELUM_LUNAS', ?)`,
        [schedId, params.tahun_ajaran_id, siswa.id, paketId, i, termin, dueStr, amount, amount, now]
      );

      // Also create a corresponding bill row so FIFO payment allocation seamlessly pays it!
      const tagihanId = uuidv4();
      const label =
        termin === 1
          ? `Paket Tahunan Lunas (SPP ${months} Bln + UB + UP)`
          : `Paket Cicilan Termin ${i}/${termin} (SPP ${months} Bln + UB + UP)`;
      await tx.run(
        `INSERT INTO tagihan (id, tahun_ajaran_id, siswa_id, unit_id, kelas_id, jenis_pembayaran_id, skema, periode_bulan, periode_label, jatuh_tempo, nominal_awal, nominal_potongan, nominal_tagihan, nominal_terbayar, sisa_tagihan, status, is_piutang_lama, catatan, created_at)
         VALUES (?, ?, ?, ?, ?, 'JP-SPP', 'CICILAN', ?, ?, ?, ?, ?, ?, 0, ?, 'BELUM_LUNAS', 0, ?, ?)`,
        [
          tagihanId,
          params.tahun_ajaran_id,
          siswa.id,
          siswa.unit_id,
          siswa.kelas_id,
          dueStr.slice(0, 7),
          label,
          dueStr,
          i === termin ? amount + totalPotongan : amount,
          i === termin ? totalPotongan : 0,
          amount,
          amount,
          `Paket ${paketId} | SPP:${sppGross} UB:${ubGross} UP:${upGross}${diskonPelunasan > 0 ? ` | Diskon Pelunasan:${diskonPelunasan}` : ''}`,
          now,
        ]
      );

      schedule.push({ termin_ke: i, total_termin: termin, jatuh_tempo: dueStr, nominal: amount, tagihan_id: tagihanId });
    }

    await writeAuditLog(tx, {
      user,
      aksi: 'CREATE_PAKET_CICILAN',
      modul: 'TAGIHAN',
      record_id: paketId,
      data_sesudah: { siswa_id: siswa.id, totalGross, totalPotongan, totalNet, termin, schedule },
      keterangan: `Pembuatan paket tahunan/cicilan (${termin} termin) total Rp${totalNet.toLocaleString('id-ID')} untuk ${siswa.nama_lengkap}`,
    });
  });

  return { paket_id: paketId, total_gross: totalGross, total_potongan: totalPotongan, total_net: totalNet, termin, schedule };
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

    const plannedAllocJson =
      params.custom_allocations && params.custom_allocations.length > 0
        ? JSON.stringify(params.custom_allocations)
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
        params.custom_allocations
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
