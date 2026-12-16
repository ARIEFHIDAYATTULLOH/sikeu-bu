import ExcelJS from 'exceljs';
import { v4 as uuidv4 } from 'uuid';
import { DbAdapter } from '../db/adapter.js';
import { AuthUser, assertYearEditable, writeAuditLog } from './authService.js';

const INPUT_ROWS = 500;
const HEADER_FILL = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FF14532D' } };
const HEADER_FONT = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Calibri', size: 11 };

type TemplateEntity = 'jenjang' | 'level' | 'kelas' | 'siswa' | 'orang_tua' | 'piutang';

interface ColumnDef {
  header: string;
  key: string;
  width: number;
  dropdownFormula?: string;
  formulaForRow?: (rowNum: number) => string; // Auto-filled locked+hidden column
}

function styleHeaderOnly(sheet: ExcelJS.Worksheet, cols: ColumnDef[]) {
  sheet.columns = cols.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: cols.length },
  };

  const headerRow = sheet.getRow(1);
  headerRow.height = 24;
  headerRow.eachCell((cell) => {
    cell.fill = HEADER_FILL;
    cell.font = HEADER_FONT;
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.protection = { locked: true, hidden: false };
  });

  // Apply dropdowns & auto-formulas across ALL 500 input rows (PRD §10.2 & §10.3)
  // Row 2+ keeps standard unstyled Excel look!
  for (let r = 2; r <= INPUT_ROWS + 1; r++) {
    const row = sheet.getRow(r);
    cols.forEach((col, idx) => {
      const cell = row.getCell(idx + 1);
      if (col.formulaForRow) {
        cell.value = { formula: col.formulaForRow(r) };
        cell.protection = { locked: true, hidden: true };
      } else {
        cell.protection = { locked: false, hidden: false };
        if (col.dropdownFormula) {
          cell.dataValidation = {
            type: 'list',
            allowBlank: true,
            formulae: [col.dropdownFormula],
            showErrorMessage: true,
            errorTitle: 'Nilai Tidak Valid',
            error: `Pilih nilai dari daftar dropdown (${col.header}).`,
          };
        }
      }
    });
  }
}

export async function generateExcelTemplate(
  db: DbAdapter,
  entity: TemplateEntity,
  tahunAjaranId?: string
): Promise<{ buffer: Buffer; filename: string }> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SIKEU-BU — Yayasan Keluarga Muslim';
  wb.created = new Date();

  const units = await db.query<any>(`SELECT kode, nama FROM master_unit WHERE is_active = 1 ORDER BY kode`);
  const jenjangs = await db.query<any>(
    `SELECT j.nama, u.kode as unit_kode, u.nama as unit_nama
     FROM master_jenjang j JOIN master_unit u ON u.id = j.unit_id
     WHERE j.is_active = 1 ORDER BY u.kode, j.urutan`
  );
  const levels = await db.query<any>(
    `SELECT DISTINCT nama_level FROM master_level WHERE is_active = 1 ORDER BY nama_level`
  );
  const kelasList = await db.query<any>(
    `SELECT k.nama_kelas, u.kode as unit_kode, j.nama as jenjang_nama
     FROM data_kelas k
     JOIN master_unit u ON u.id = k.unit_id
     JOIN master_jenjang j ON j.id = k.jenjang_id
     WHERE k.is_active = 1 ${tahunAjaranId ? 'AND k.tahun_ajaran_id = ?' : ''}
     ORDER BY u.kode, j.urutan, k.nama_kelas`,
    tahunAjaranId ? [tahunAjaranId] : []
  );
  const jenisPembayaran = await db.query<any>(`SELECT kode, nama FROM master_jenis_pembayaran WHERE is_active = 1 ORDER BY kode`);
  const tahunAjarans = await db.query<any>(`SELECT nama FROM master_tahun_ajaran ORDER BY tanggal_mulai DESC`);
  const siswaList = await db.query<any>(`SELECT nis, nama_lengkap FROM master_siswa ORDER BY nis`);

  const tplSheet = wb.addWorksheet('TEMPLATE');
  const refSheet = wb.addWorksheet('REFERENSI');
  const helpSheet = wb.addWorksheet('PETUNJUK');

  // Populate REFERENSI sheet from live DB
  refSheet.columns = [
    { header: 'KODE_UNIT', key: 'uk', width: 14 },
    { header: 'NAMA_UNIT', key: 'un', width: 38 },
    { header: 'LEVEL_ORANG_TUA', key: 'lv', width: 22 },
    { header: 'GRADE', key: 'gr', width: 10 },
    { header: 'STATUS', key: 'st', width: 14 },
    { header: 'JENIS_KELAMIN', key: 'jk', width: 14 },
    { header: 'KODE_JENIS_BAYAR', key: 'jb', width: 20 },
    { header: 'TAHUN_AJARAN', key: 'ta', width: 16 },
    { header: 'NIS_SISWA', key: 'nis', width: 16 },
    { header: 'NAMA_SISWA', key: 'ns', width: 30 },
    { header: 'JENJANG_LIST', key: 'jl', width: 16 },
    { header: 'KELAS_LIST', key: 'kl', width: 16 },
  ];
  const refHeader = refSheet.getRow(1);
  refHeader.eachCell((c) => {
    c.fill = HEADER_FILL;
    c.font = HEADER_FONT;
  });

  const grades = ['1', 'A', 'B', 'C'];
  const statuses = ['AKTIF', 'NONAKTIF'];
  const jks = ['L', 'P'];
  const uniqueJenjang = Array.from(new Set(jenjangs.map((j) => j.nama)));
  const uniqueKelas = Array.from(new Set(kelasList.map((k) => k.nama_kelas)));

  const maxRows = Math.max(
    units.length,
    levels.length,
    grades.length,
    statuses.length,
    jenisPembayaran.length,
    tahunAjarans.length,
    siswaList.length,
    uniqueJenjang.length,
    uniqueKelas.length,
    2
  );

  for (let i = 0; i < maxRows; i++) {
    refSheet.addRow({
      uk: units[i]?.kode ?? '',
      un: units[i]?.nama ?? '',
      lv: levels[i]?.nama_level ?? '',
      gr: grades[i] ?? '',
      st: statuses[i] ?? '',
      jk: jks[i] ?? '',
      jb: jenisPembayaran[i]?.kode ?? '',
      ta: tahunAjarans[i]?.nama ?? '',
      nis: siswaList[i]?.nis ?? '',
      ns: siswaList[i]?.nama_lengkap ?? '',
      jl: uniqueJenjang[i] ?? '',
      kl: uniqueKelas[i] ?? '',
    });
  }

  const unitEnd = Math.max(2, units.length + 1);
  const lvlEnd = Math.max(2, levels.length + 1);
  const gradeEnd = 5;
  const statusEnd = 3;
  const jkEnd = 3;
  const jbEnd = Math.max(2, jenisPembayaran.length + 1);
  const taEnd = Math.max(2, tahunAjarans.length + 1);
  const nisEnd = Math.max(2, siswaList.length + 1);
  const jenjEnd = Math.max(2, uniqueJenjang.length + 1);
  const kelasEnd = Math.max(2, uniqueKelas.length + 1);

  let cols: ColumnDef[] = [];
  let instructions: string[][] = [];

  if (entity === 'jenjang') {
    cols = [
      { header: 'KODE_UNIT', key: 'kode_unit', width: 16, dropdownFormula: `REFERENSI!$A$2:$A$${unitEnd}` },
      {
        header: 'NAMA_UNIT (OTOMATIS)',
        key: 'nama_unit',
        width: 38,
        formulaForRow: (r) => `IFERROR(INDEX(REFERENSI!$B$2:$B$${unitEnd},MATCH(A${r},REFERENSI!$A$2:$A$${unitEnd},0)),"")`,
      },
      { header: 'NAMA_JENJANG', key: 'nama_jenjang', width: 18 },
      { header: 'URUTAN', key: 'urutan', width: 12 },
      { header: 'STATUS', key: 'status', width: 14, dropdownFormula: `REFERENSI!$E$2:$E$${statusEnd}` },
    ];
    instructions = [
      ['KODE_UNIT', 'Wajib dipilih dari dropdown (contoh: TK-TB, SD1-TB, SMP-TB).'],
      ['NAMA_UNIT (OTOMATIS)', 'Terisi otomatis oleh rumus terkunci. Jangan diubah.'],
      ['NAMA_JENJANG', 'Isi nama jenjang sesuai unit (TK: A/B, SD: 1-6, SMP: 7-9). Kombinasi unit + jenjang harus unik.'],
      ['URUTAN', 'Angka urutan tampilan jenjang (contoh: 1, 2, 3).'],
      ['STATUS', 'Pilih AKTIF atau NONAKTIF.'],
    ];
  } else if (entity === 'level') {
    cols = [
      { header: 'KODE_UNIT', key: 'kode_unit', width: 16, dropdownFormula: `REFERENSI!$A$2:$A$${unitEnd}` },
      {
        header: 'NAMA_UNIT (OTOMATIS)',
        key: 'nama_unit',
        width: 38,
        formulaForRow: (r) => `IFERROR(INDEX(REFERENSI!$B$2:$B$${unitEnd},MATCH(A${r},REFERENSI!$A$2:$A$${unitEnd},0)),"")`,
      },
      { header: 'NAMA_LEVEL', key: 'nama_level', width: 24, dropdownFormula: `REFERENSI!$C$2:$C$${lvlEnd}` },
      { header: 'GRADE', key: 'grade', width: 12, dropdownFormula: `REFERENSI!$D$2:$D$${gradeEnd}` },
      { header: 'STATUS', key: 'status', width: 14, dropdownFormula: `REFERENSI!$E$2:$E$${statusEnd}` },
    ];
    instructions = [
      ['KODE_UNIT', 'Wajib dipilih dari dropdown. Setiap unit memiliki daftar level sendiri.'],
      ['NAMA_UNIT (OTOMATIS)', 'Terisi otomatis dan terkunci.'],
      ['NAMA_LEVEL', 'Pilih dari 8 level standar: Guru/Staff BU, Pelaksana, Staff/Kasie, Kabag/Officer, Asisten Manager, Manager, Senior Manager, Umum.'],
      ['GRADE', 'ATURAN WAJIB: Guru/Staff BU wajib Grade 1; selain itu wajib Grade A, B, atau C.'],
      ['STATUS', 'Pilih AKTIF atau NONAKTIF.'],
    ];
  } else if (entity === 'kelas') {
    cols = [
      { header: 'KODE_UNIT', key: 'kode_unit', width: 16, dropdownFormula: `REFERENSI!$A$2:$A$${unitEnd}` },
      {
        header: 'NAMA_UNIT (OTOMATIS)',
        key: 'nama_unit',
        width: 38,
        formulaForRow: (r) => `IFERROR(INDEX(REFERENSI!$B$2:$B$${unitEnd},MATCH(A${r},REFERENSI!$A$2:$A$${unitEnd},0)),"")`,
      },
      { header: 'JENJANG', key: 'jenjang', width: 14, dropdownFormula: `REFERENSI!$K$2:$K$${jenjEnd}` },
      { header: 'NAMA_KELAS', key: 'nama_kelas', width: 16 },
      { header: 'WALI_KELAS', key: 'wali_kelas', width: 28 },
      { header: 'STATUS', key: 'status', width: 14, dropdownFormula: `REFERENSI!$E$2:$E$${statusEnd}` },
    ];
    instructions = [
      ['KODE_UNIT', 'Pilih kode unit dari dropdown.'],
      ['NAMA_UNIT (OTOMATIS)', 'Terisi otomatis berdasarkan kode unit.'],
      ['JENJANG', 'Pilih jenjang yang valid untuk unit tersebut (TK: A/B, SD: 1-6, SMP: 7-9).'],
      ['NAMA_KELAS', 'Contoh: 1A, 1B, 2A, 7A. Tidak boleh duplikat dalam tahun ajaran & unit yang sama.'],
      ['WALI_KELAS', 'Nama lengkap guru wali kelas.'],
    ];
  } else if (entity === 'siswa') {
    cols = [
      { header: 'NIS', key: 'nis', width: 16 },
      { header: 'NISN', key: 'nisn', width: 16 },
      { header: 'NAMA_LENGKAP', key: 'nama_lengkap', width: 30 },
      { header: 'JENIS_KELAMIN', key: 'jenis_kelamin', width: 16, dropdownFormula: `REFERENSI!$F$2:$F$${jkEnd}` },
      { header: 'KODE_UNIT', key: 'kode_unit', width: 16, dropdownFormula: `REFERENSI!$A$2:$A$${unitEnd}` },
      {
        header: 'NAMA_UNIT (OTOMATIS)',
        key: 'nama_unit',
        width: 36,
        formulaForRow: (r) => `IFERROR(INDEX(REFERENSI!$B$2:$B$${unitEnd},MATCH(E${r},REFERENSI!$A$2:$A$${unitEnd},0)),"")`,
      },
      { header: 'JENJANG', key: 'jenjang', width: 14, dropdownFormula: `REFERENSI!$K$2:$K$${jenjEnd}` },
      { header: 'NAMA_KELAS', key: 'nama_kelas', width: 14, dropdownFormula: `REFERENSI!$L$2:$L$${kelasEnd}` },
      { header: 'TANGGAL_MASUK', key: 'tanggal_masuk', width: 16 },
      { header: 'ALAMAT', key: 'alamat', width: 32 },
    ];
    instructions = [
      ['NIS', 'Nomor Induk Siswa wajib unik.'],
      ['NAMA_LENGKAP', 'Nama lengkap siswa.'],
      ['JENIS_KELAMIN', 'Pilih L (Laki-laki) atau P (Perempuan).'],
      ['KODE_UNIT & NAMA_UNIT', 'Pilih KODE_UNIT, maka NAMA_UNIT terisi otomatis.'],
      ['JENJANG & NAMA_KELAS', 'Harus sesuai dengan unit dan kelas pada tahun ajaran aktif.'],
      ['TANGGAL_MASUK', 'Format YYYY-MM-DD (contoh: 2026-07-01).'],
    ];
  } else if (entity === 'orang_tua') {
    cols = [
      { header: 'NAMA_LENGKAP', key: 'nama_lengkap', width: 28 },
      { header: 'NO_HP', key: 'no_hp', width: 18 },
      { header: 'WHATSAPP', key: 'whatsapp', width: 18 },
      { header: 'EMAIL', key: 'email', width: 26 },
      { header: 'PEKERJAAN', key: 'pekerjaan', width: 24 },
      { header: 'KODE_UNIT_LEVEL', key: 'kode_unit', width: 18, dropdownFormula: `REFERENSI!$A$2:$A$${unitEnd}` },
      {
        header: 'NAMA_UNIT (OTOMATIS)',
        key: 'nama_unit',
        width: 36,
        formulaForRow: (r) => `IFERROR(INDEX(REFERENSI!$B$2:$B$${unitEnd},MATCH(F${r},REFERENSI!$A$2:$A$${unitEnd},0)),"")`,
      },
      { header: 'NAMA_LEVEL', key: 'nama_level', width: 22, dropdownFormula: `REFERENSI!$C$2:$C$${lvlEnd}` },
      { header: 'GRADE', key: 'grade', width: 10, dropdownFormula: `REFERENSI!$D$2:$D$${gradeEnd}` },
      { header: 'NIS_ANAK', key: 'nis_anak', width: 16, dropdownFormula: `REFERENSI!$I$2:$I$${nisEnd}` },
      { header: 'RELASI', key: 'relasi', width: 12 },
    ];
    instructions = [
      ['NAMA_LENGKAP & NO_HP', 'Wajib diisi. WhatsApp gunakan awalan 62 (contoh: 6281234567890).'],
      ['KODE_UNIT_LEVEL, NAMA_LEVEL, GRADE', 'Harus sesuai kombinasi level aktif pada unit siswa.'],
      ['NIS_ANAK & RELASI', 'Opsional untuk langsung menghubungkan anak (AYAH / IBU / WALI).'],
    ];
  } else {
    // piutang lama
    cols = [
      { header: 'NIS', key: 'nis', width: 16, dropdownFormula: `REFERENSI!$I$2:$I$${nisEnd}` },
      {
        header: 'NAMA_SISWA (OTOMATIS)',
        key: 'nama_siswa',
        width: 30,
        formulaForRow: (r) => `IFERROR(INDEX(REFERENSI!$J$2:$J$${nisEnd},MATCH(A${r},REFERENSI!$I$2:$I$${nisEnd},0)),"")`,
      },
      { header: 'TAHUN_AJARAN', key: 'tahun_ajaran', width: 16, dropdownFormula: `REFERENSI!$H$2:$H$${taEnd}` },
      { header: 'KODE_JENIS_BAYAR', key: 'kode_jenis', width: 20, dropdownFormula: `REFERENSI!$G$2:$G$${jbEnd}` },
      { header: 'PERIODE_LABEL', key: 'periode_label', width: 28 },
      { header: 'JATUH_TEMPO', key: 'jatuh_tempo', width: 16 },
      { header: 'NOMINAL_PIUTANG', key: 'nominal', width: 18 },
      { header: 'CATATAN', key: 'catatan', width: 30 },
    ];
    instructions = [
      ['NIS & NAMA_SISWA', 'Pilih NIS dari dropdown, Nama Siswa muncul otomatis.'],
      ['TAHUN_AJARAN', 'Pilih tahun ajaran asal piutang (contoh: 2025/2026).'],
      ['KODE_JENIS_BAYAR', 'Pilih SPP, UANG_BANGUNAN, atau UANG_PANGKAL.'],
      ['JATUH_TEMPO & NOMINAL_PIUTANG', 'Format tanggal YYYY-MM-DD dan angka nominal tanpa titik/Rp.'],
    ];
  }

  styleHeaderOnly(tplSheet, cols);

  // Protect TEMPLATE sheet so auto-formula columns are locked & hidden while input cells stay editable (PRD §10.3)
  await tplSheet.protect('sikeu-bu-protected', {
    selectLockedCells: true,
    selectUnlockedCells: true,
    formatCells: false,
    insertRows: false,
    deleteRows: false,
    autoFilter: true,
  });

  // Populate PETUNJUK sheet
  helpSheet.columns = [
    { header: 'KOLOM / KETENTUAN', key: 'k', width: 32 },
    { header: 'PETUNJUK PENGISIAN SIKEU-BU', key: 'v', width: 85 },
  ];
  helpSheet.getRow(1).eachCell((c) => {
    c.fill = HEADER_FILL;
    c.font = HEADER_FONT;
  });
  helpSheet.addRow({ k: 'STANDAR TEMPLATE', v: 'Jangan ubah urutan/nama kolom pada baris 1 sheet TEMPLATE. Gunakan dropdown yang tersedia di semua baris (baris 2–501).' });
  helpSheet.addRow({ k: 'KOLOM OTOMATIS', v: 'Kolom bertanda (OTOMATIS) terisi otomatis via rumus tersembunyi & terkunci. Tidak perlu disalin manual.' });
  helpSheet.addRow({ k: 'VALIDASI PENUH', v: 'Saat impor, seluruh baris divalidasi terlebih dahulu. Jika ditemukan kesalahan, seluruh proses dibatalkan dan baris bermasalah akan ditampilkan.' });
  for (const [k, v] of instructions) {
    helpSheet.addRow({ k, v });
  }

  const arrBuf = await wb.xlsx.writeBuffer();
  return {
    buffer: Buffer.from(arrBuf),
    filename: `TEMPLATE_SIKEU-BU_${entity.toUpperCase()}.xlsx`,
  };
}

function cellText(val: any): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined) return String(val.result).trim();
    if ('text' in val && val.text !== undefined) return String(val.text).trim();
    if (val instanceof Date) return val.toISOString().slice(0, 10);
  }
  return String(val).trim();
}

export async function importExcelBatch(
  db: DbAdapter,
  user: AuthUser,
  entity: TemplateEntity,
  buffer: Buffer,
  tahunAjaranId?: string
): Promise<{ imported: number; errors: Array<{ row: number; message: string }> }> {
  if (['kelas', 'siswa', 'piutang'].includes(entity) && tahunAjaranId) {
    await assertYearEditable(db, tahunAjaranId);
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);
  const sheet = wb.getWorksheet('TEMPLATE') || wb.worksheets[0];
  if (!sheet) {
    return { imported: 0, errors: [{ row: 1, message: 'Sheet TEMPLATE tidak ditemukan dalam file Excel.' }] };
  }

  const headers: string[] = [];
  sheet.getRow(1).eachCell((cell, colNumber) => {
    headers[colNumber - 1] = cellText(cell.value).toUpperCase();
  });

  const units = await db.query<any>(`SELECT * FROM master_unit`);
  const unitByKode = new Map(units.map((u) => [u.kode.toUpperCase(), u]));
  const jenjangs = await db.query<any>(`SELECT * FROM master_jenjang`);
  const levels = await db.query<any>(`SELECT * FROM master_level`);
  const kelasAll = tahunAjaranId
    ? await db.query<any>(`SELECT * FROM data_kelas WHERE tahun_ajaran_id = ?`, [tahunAjaranId])
    : [];
  const siswaAll = await db.query<any>(`SELECT * FROM master_siswa`);
  const siswaByNis = new Map(siswaAll.map((s) => [s.nis.toUpperCase(), s]));
  const taAll = await db.query<any>(`SELECT * FROM master_tahun_ajaran`);
  const taByNama = new Map(taAll.map((t) => [t.nama.toUpperCase(), t]));
  const jpAll = await db.query<any>(`SELECT * FROM master_jenis_pembayaran`);
  const jpByKode = new Map(jpAll.map((j) => [j.kode.toUpperCase(), j]));

  const errors: Array<{ row: number; message: string }> = [];
  const parsedRows: any[] = [];
  const seenKeys = new Set<string>();

  const requiredHeaderMap: Record<TemplateEntity, string[]> = {
    jenjang: ['KODE_UNIT', 'NAMA_JENJANG'],
    level: ['KODE_UNIT', 'NAMA_LEVEL', 'GRADE'],
    kelas: ['KODE_UNIT', 'JENJANG', 'NAMA_KELAS'],
    siswa: ['NIS', 'NAMA_LENGKAP', 'KODE_UNIT', 'JENJANG'],
    orang_tua: ['NAMA_LENGKAP', 'NO_HP', 'KODE_UNIT_LEVEL', 'NAMA_LEVEL', 'GRADE'],
    piutang: ['NIS', 'TAHUN_AJARAN', 'KODE_JENIS_BAYAR', 'PERIODE_LABEL', 'NOMINAL_PIUTANG'],
  };

  for (const reqH of requiredHeaderMap[entity]) {
    if (!headers.includes(reqH)) {
      errors.push({ row: 1, message: `Header wajib "${reqH}" tidak ditemukan di baris 1.` });
    }
  }
  if (errors.length > 0) return { imported: 0, errors };

  const colIndex = (name: string) => headers.indexOf(name) + 1;

  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    // Check if any non-formula input cell has content
    const nonEmptyInput = headers.some((h, idx) => !h.includes('(OTOMATIS)') && cellText(row.getCell(idx + 1).value) !== '');
    if (!nonEmptyInput) continue;

    if (entity === 'jenjang') {
      const kodeUnit = cellText(row.getCell(colIndex('KODE_UNIT')).value).toUpperCase();
      const namaJenjang = cellText(row.getCell(colIndex('NAMA_JENJANG')).value);
      const urutan = Number(cellText(row.getCell(colIndex('URUTAN')).value) || 1);
      const status = (cellText(row.getCell(colIndex('STATUS')).value) || 'AKTIF').toUpperCase();

      const unit = unitByKode.get(kodeUnit);
      if (!unit) {
        errors.push({ row: r, message: `Kode unit "${kodeUnit}" tidak ditemukan.` });
        continue;
      }
      if (Number(unit.is_active) !== 1) {
        errors.push({ row: r, message: `Unit "${kodeUnit}" berstatus nonaktif.` });
        continue;
      }
      if (!namaJenjang) {
        errors.push({ row: r, message: 'Nama jenjang wajib diisi.' });
        continue;
      }
      const key = `${unit.id}:${namaJenjang.toUpperCase()}`;
      if (seenKeys.has(key) || jenjangs.some((j) => j.unit_id === unit.id && j.nama.toUpperCase() === namaJenjang.toUpperCase())) {
        errors.push({ row: r, message: `Duplikat jenjang "${namaJenjang}" pada unit ${kodeUnit}.` });
        continue;
      }
      seenKeys.add(key);
      parsedRows.push({ unit_id: unit.id, nama: namaJenjang, urutan: isNaN(urutan) ? 1 : urutan, is_active: status === 'NONAKTIF' ? 0 : 1 });
    } else if (entity === 'level') {
      const kodeUnit = cellText(row.getCell(colIndex('KODE_UNIT')).value).toUpperCase();
      const namaLevel = cellText(row.getCell(colIndex('NAMA_LEVEL')).value);
      let grade = cellText(row.getCell(colIndex('GRADE')).value).toUpperCase();
      const status = (cellText(row.getCell(colIndex('STATUS')).value) || 'AKTIF').toUpperCase();

      const unit = unitByKode.get(kodeUnit);
      if (!unit) {
        errors.push({ row: r, message: `Kode unit "${kodeUnit}" tidak ditemukan.` });
        continue;
      }
      if (!namaLevel) {
        errors.push({ row: r, message: 'Nama level wajib diisi.' });
        continue;
      }
      if (namaLevel.toLowerCase() === 'guru/staff bu') {
        grade = '1';
      } else if (!['A', 'B', 'C'].includes(grade)) {
        errors.push({ row: r, message: `Level "${namaLevel}" wajib menggunakan Grade A, B, atau C (ditemukan: "${grade}").` });
        continue;
      }
      const key = `${unit.id}:${namaLevel.toUpperCase()}:${grade}`;
      if (
        seenKeys.has(key) ||
        levels.some((l) => l.unit_id === unit.id && l.nama_level.toUpperCase() === namaLevel.toUpperCase() && l.grade.toUpperCase() === grade)
      ) {
        errors.push({ row: r, message: `Duplikat level "${namaLevel}" grade "${grade}" pada unit ${kodeUnit}.` });
        continue;
      }
      seenKeys.add(key);
      parsedRows.push({ unit_id: unit.id, nama_level: namaLevel, grade, is_active: status === 'NONAKTIF' ? 0 : 1 });
    } else if (entity === 'kelas') {
      if (!tahunAjaranId) {
        errors.push({ row: r, message: 'Tahun ajaran aktif wajib dipilih sebelum impor kelas.' });
        continue;
      }
      const kodeUnit = cellText(row.getCell(colIndex('KODE_UNIT')).value).toUpperCase();
      const jenjangNama = cellText(row.getCell(colIndex('JENJANG')).value);
      const namaKelas = cellText(row.getCell(colIndex('NAMA_KELAS')).value);
      const waliKelas = cellText(row.getCell(colIndex('WALI_KELAS')).value);
      const status = (cellText(row.getCell(colIndex('STATUS')).value) || 'AKTIF').toUpperCase();

      const unit = unitByKode.get(kodeUnit);
      if (!unit) {
        errors.push({ row: r, message: `Kode unit "${kodeUnit}" tidak ditemukan.` });
        continue;
      }
      const jenj = jenjangs.find((j) => j.unit_id === unit.id && j.nama.toUpperCase() === jenjangNama.toUpperCase());
      if (!jenj) {
        errors.push({ row: r, message: `Jenjang "${jenjangNama}" tidak terdaftar pada unit ${kodeUnit}.` });
        continue;
      }
      if (!namaKelas) {
        errors.push({ row: r, message: 'Nama kelas wajib diisi.' });
        continue;
      }
      const key = `${tahunAjaranId}:${unit.id}:${jenj.id}:${namaKelas.toUpperCase()}`;
      if (seenKeys.has(key) || kelasAll.some((k) => k.unit_id === unit.id && k.jenjang_id === jenj.id && k.nama_kelas.toUpperCase() === namaKelas.toUpperCase())) {
        errors.push({ row: r, message: `Duplikat kelas "${namaKelas}" pada unit ${kodeUnit} jenjang ${jenjangNama}.` });
        continue;
      }
      seenKeys.add(key);
      parsedRows.push({ unit_id: unit.id, jenjang_id: jenj.id, nama_kelas: namaKelas, wali_kelas: waliKelas, is_active: status === 'NONAKTIF' ? 0 : 1 });
    } else if (entity === 'siswa') {
      const nis = cellText(row.getCell(colIndex('NIS')).value);
      const nisn = cellText(row.getCell(colIndex('NISN')).value);
      const nama = cellText(row.getCell(colIndex('NAMA_LENGKAP')).value);
      const jk = (cellText(row.getCell(colIndex('JENIS_KELAMIN')).value) || 'L').toUpperCase();
      const kodeUnit = cellText(row.getCell(colIndex('KODE_UNIT')).value).toUpperCase();
      const jenjNama = cellText(row.getCell(colIndex('JENJANG')).value);
      const kelasNama = cellText(row.getCell(colIndex('NAMA_KELAS')).value);
      const tglMasuk = cellText(row.getCell(colIndex('TANGGAL_MASUK')).value) || '2026-07-01';
      const alamat = cellText(row.getCell(colIndex('ALAMAT')).value);

      if (!nis || !nama) {
        errors.push({ row: r, message: 'NIS dan Nama Lengkap wajib diisi.' });
        continue;
      }
      if (seenKeys.has(nis.toUpperCase()) || siswaByNis.has(nis.toUpperCase())) {
        errors.push({ row: r, message: `NIS "${nis}" sudah terdaftar / duplikat.` });
        continue;
      }
      const unit = unitByKode.get(kodeUnit);
      if (!unit) {
        errors.push({ row: r, message: `Kode unit "${kodeUnit}" tidak ditemukan.` });
        continue;
      }
      const jenj = jenjangs.find((j) => j.unit_id === unit.id && j.nama.toUpperCase() === jenjNama.toUpperCase());
      if (!jenj) {
        errors.push({ row: r, message: `Jenjang "${jenjNama}" tidak valid untuk unit ${kodeUnit}.` });
        continue;
      }
      const kelas = kelasNama
        ? kelasAll.find((k) => k.unit_id === unit.id && k.jenjang_id === jenj.id && k.nama_kelas.toUpperCase() === kelasNama.toUpperCase())
        : null;
      if (kelasNama && !kelas) {
        errors.push({ row: r, message: `Kelas "${kelasNama}" tidak ditemukan pada unit ${kodeUnit} jenjang ${jenjNama}.` });
        continue;
      }
      seenKeys.add(nis.toUpperCase());
      parsedRows.push({
        nis,
        nisn: nisn || null,
        nama_lengkap: nama,
        jenis_kelamin: jk === 'P' ? 'P' : 'L',
        unit_id: unit.id,
        jenjang_id: jenj.id,
        kelas_id: kelas?.id || null,
        tanggal_masuk: tglMasuk,
        alamat: alamat || null,
      });
    } else if (entity === 'orang_tua') {
      const nama = cellText(row.getCell(colIndex('NAMA_LENGKAP')).value);
      const hp = cellText(row.getCell(colIndex('NO_HP')).value);
      const wa = cellText(row.getCell(colIndex('WHATSAPP')).value) || hp;
      const email = cellText(row.getCell(colIndex('EMAIL')).value);
      const pekerjaan = cellText(row.getCell(colIndex('PEKERJAAN')).value);
      const kodeUnit = cellText(row.getCell(colIndex('KODE_UNIT_LEVEL')).value).toUpperCase();
      const namaLevel = cellText(row.getCell(colIndex('NAMA_LEVEL')).value);
      const grade = cellText(row.getCell(colIndex('GRADE')).value).toUpperCase();
      const nisAnak = cellText(row.getCell(colIndex('NIS_ANAK')).value).toUpperCase();
      const relasi = (cellText(row.getCell(colIndex('RELASI')).value) || 'AYAH').toUpperCase();

      if (!nama || !hp) {
        errors.push({ row: r, message: 'Nama lengkap dan No HP wajib diisi.' });
        continue;
      }
      const unit = unitByKode.get(kodeUnit);
      if (!unit) {
        errors.push({ row: r, message: `Kode unit "${kodeUnit}" tidak ditemukan.` });
        continue;
      }
      const lvl = levels.find(
        (l) => l.unit_id === unit.id && l.nama_level.toUpperCase() === namaLevel.toUpperCase() && l.grade.toUpperCase() === grade
      );
      if (!lvl) {
        errors.push({ row: r, message: `Kombinasi level "${namaLevel}" grade "${grade}" tidak ditemukan pada unit ${kodeUnit}.` });
        continue;
      }
      const siswa = nisAnak ? siswaByNis.get(nisAnak) : null;
      if (nisAnak && !siswa) {
        errors.push({ row: r, message: `NIS anak "${nisAnak}" tidak ditemukan.` });
        continue;
      }
      parsedRows.push({ nama_lengkap: nama, no_hp: hp, whatsapp: wa, email: email || null, pekerjaan: pekerjaan || null, level_id: lvl.id, unit_ref_id: unit.id, siswa_id: siswa?.id || null, relasi });
    } else if (entity === 'piutang') {
      const nis = cellText(row.getCell(colIndex('NIS')).value).toUpperCase();
      const taNama = cellText(row.getCell(colIndex('TAHUN_AJARAN')).value).toUpperCase();
      const kodeJp = cellText(row.getCell(colIndex('KODE_JENIS_BAYAR')).value).toUpperCase();
      const periodeLabel = cellText(row.getCell(colIndex('PERIODE_LABEL')).value);
      const jatuhTempo = cellText(row.getCell(colIndex('JATUH_TEMPO')).value) || '2026-06-10';
      const nominal = Number(cellText(row.getCell(colIndex('NOMINAL_PIUTANG')).value));
      const catatan = cellText(row.getCell(colIndex('CATATAN')).value);

      const siswa = siswaByNis.get(nis);
      if (!siswa) {
        errors.push({ row: r, message: `NIS "${nis}" tidak ditemukan.` });
        continue;
      }
      const ta = taByNama.get(taNama);
      if (!ta) {
        errors.push({ row: r, message: `Tahun ajaran "${taNama}" tidak ditemukan.` });
        continue;
      }
      const jp = jpByKode.get(kodeJp);
      if (!jp) {
        errors.push({ row: r, message: `Kode jenis pembayaran "${kodeJp}" tidak ditemukan.` });
        continue;
      }
      if (!periodeLabel || isNaN(nominal) || nominal <= 0) {
        errors.push({ row: r, message: 'Periode label wajib diisi dan nominal piutang harus berupa angka > 0.' });
        continue;
      }
      parsedRows.push({ siswa, ta_id: ta.id, jp_id: jp.id, periode_label: periodeLabel, jatuh_tempo: jatuhTempo, nominal, catatan });
    }
  }

  // PRD §10.4 Full validation mode: abort entire batch if any error!
  if (errors.length > 0) {
    return { imported: 0, errors };
  }

  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    for (const item of parsedRows) {
      if (entity === 'jenjang') {
        await tx.run(
          `INSERT INTO master_jenjang (id, unit_id, nama, urutan, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
          [uuidv4(), item.unit_id, item.nama, item.urutan, item.is_active, now]
        );
      } else if (entity === 'level') {
        await tx.run(
          `INSERT INTO master_level (id, unit_id, nama_level, grade, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
          [uuidv4(), item.unit_id, item.nama_level, item.grade, item.is_active, now]
        );
      } else if (entity === 'kelas') {
        await tx.run(
          `INSERT INTO data_kelas (id, tahun_ajaran_id, unit_id, jenjang_id, nama_kelas, wali_kelas, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [uuidv4(), tahunAjaranId!, item.unit_id, item.jenjang_id, item.nama_kelas, item.wali_kelas, item.is_active, now]
        );
      } else if (entity === 'siswa') {
        const sid = uuidv4();
        await tx.run(
          `INSERT INTO master_siswa (id, nis, nisn, nama_lengkap, jenis_kelamin, unit_id, jenjang_id, kelas_id, tahun_masuk, status, tanggal_masuk, alamat, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'AKTIF', ?, ?, ?, ?)`,
          [sid, item.nis, item.nisn, item.nama_lengkap, item.jenis_kelamin, item.unit_id, item.jenjang_id, item.kelas_id, Number(item.tanggal_masuk.slice(0, 4)) || 2026, item.tanggal_masuk, item.alamat, now, now]
        );
        if (item.kelas_id && tahunAjaranId) {
          await tx.run(
            `INSERT INTO keanggotaan_siswa (id, tahun_ajaran_id, siswa_id, unit_id, jenjang_id, kelas_id, status, tanggal_mulai, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 'AKTIF', ?, ?)`,
            [uuidv4(), tahunAjaranId, sid, item.unit_id, item.jenjang_id, item.kelas_id, item.tanggal_masuk, now]
          );
        }
      } else if (entity === 'orang_tua') {
        const oid = uuidv4();
        await tx.run(
          `INSERT INTO master_orang_tua (id, nama_lengkap, no_hp, whatsapp, email, pekerjaan, level_id, unit_ref_id, status_akun, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'AKTIF', ?, ?)`,
          [oid, item.nama_lengkap, item.no_hp, item.whatsapp, item.email, item.pekerjaan, item.level_id, item.unit_ref_id, now, now]
        );
        if (item.siswa_id) {
          await tx.run(
            `INSERT INTO master_relasi_orang_tua (id, orang_tua_id, siswa_id, relasi, is_primary, created_at) VALUES (?, ?, ?, ?, 1, ?)`,
            [uuidv4(), oid, item.siswa_id, item.relasi, now]
          );
        }
      } else if (entity === 'piutang') {
        await tx.run(
          `INSERT INTO tagihan (id, tahun_ajaran_id, siswa_id, unit_id, kelas_id, jenis_pembayaran_id, skema, periode_bulan, periode_label, jatuh_tempo, nominal_awal, nominal_potongan, nominal_tagihan, nominal_terbayar, sisa_tagihan, status, is_piutang_lama, catatan, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'PIUTANG_LAMA', ?, ?, ?, ?, 0, ?, 0, ?, 'BELUM_LUNAS', 1, ?, ?)`,
          [uuidv4(), item.ta_id, item.siswa.id, item.siswa.unit_id, item.siswa.kelas_id, item.jp_id, item.jatuh_tempo.slice(0, 7), item.periode_label, item.jatuh_tempo, item.nominal, item.nominal, item.nominal, item.catatan || 'Impor Piutang Lama', now]
        );
      }
    }

    await writeAuditLog(tx, {
      user,
      aksi: `IMPORT_EXCEL_${entity.toUpperCase()}`,
      modul: entity.toUpperCase(),
      data_sesudah: { imported_count: parsedRows.length },
      keterangan: `Impor batch Excel ${entity} sebanyak ${parsedRows.length} baris berhasil`,
    });
  });

  return { imported: parsedRows.length, errors: [] };
}

export async function buildExportWorkbook(
  title: string,
  columns: Array<{ header: string; key: string; width?: number }>,
  rows: Record<string, any>[]
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SIKEU-BU — Yayasan Keluarga Muslim';
  const sheet = wb.addWorksheet(title.slice(0, 31));
  sheet.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width || 22 }));
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: columns.length },
  };
  const headerRow = sheet.getRow(1);
  headerRow.height = 24;
  headerRow.eachCell((cell) => {
    cell.fill = HEADER_FILL;
    cell.font = HEADER_FONT;
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });
  for (const r of rows) {
    sheet.addRow(r);
  }
  const arrBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}
