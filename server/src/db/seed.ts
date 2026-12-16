import { v4 as uuidv4 } from 'uuid';
import { DbAdapter } from './adapter.js';
import { DEFAULT_ROLE_PERMISSIONS, hashPassword } from '../services/authService.js';

export const SIX_UNITS = [
  {
    id: 'UNIT-TK-TB',
    kode: 'TK-TB',
    nama: 'TK IT Bustanul Ulum Terbanggi Besar',
    alamat: 'Jl. Lintas Timur Terbanggi Besar, Lampung Tengah',
    telepon: '0725-529101',
    jenjang: ['A', 'B'],
    sppBase: 175000,
    ubBase: 1200000,
    upBase: 400000,
  },
  {
    id: 'UNIT-TK-AG',
    kode: 'TK-AG',
    nama: 'TK IT Bustanul Ulum Agro',
    alamat: 'Komplek Agro Terbanggi Besar, Lampung Tengah',
    telepon: '0725-529102',
    jenjang: ['A', 'B'],
    sppBase: 165000,
    ubBase: 1100000,
    upBase: 380000,
  },
  {
    id: 'UNIT-SD1-TB',
    kode: 'SD1-TB',
    nama: 'SD IT Bustanul Ulum 1 Terbanggi Besar',
    alamat: 'Jl. Lintas Timur KM 72 Terbanggi Besar, Lampung Tengah',
    telepon: '0725-529201',
    jenjang: ['1', '2', '3', '4', '5', '6'],
    sppBase: 250000,
    ubBase: 2500000,
    upBase: 650000,
  },
  {
    id: 'UNIT-SD2-TB',
    kode: 'SD2-TB',
    nama: 'SD IT Bustanul Ulum 2 Terbanggi Besar',
    alamat: 'Jl. Pendidikan Terbanggi Besar, Lampung Tengah',
    telepon: '0725-529202',
    jenjang: ['1', '2', '3', '4', '5', '6'],
    sppBase: 240000,
    ubBase: 2400000,
    upBase: 600000,
  },
  {
    id: 'UNIT-SD-AG',
    kode: 'SD-AG',
    nama: 'SD IT Bustanul Ulum Agro',
    alamat: 'Komplek Agro Terbanggi Besar, Lampung Tengah',
    telepon: '0725-529203',
    jenjang: ['1', '2', '3', '4', '5', '6'],
    sppBase: 230000,
    ubBase: 2200000,
    upBase: 550000,
  },
  {
    id: 'UNIT-SMP-TB',
    kode: 'SMP-TB',
    nama: 'SMP IT Bustanul Ulum Terbanggi Besar',
    alamat: 'Jl. Lintas Timur KM 73 Terbanggi Besar, Lampung Tengah',
    telepon: '0725-529301',
    jenjang: ['7', '8', '9'],
    sppBase: 325000,
    ubBase: 3000000,
    upBase: 750000,
  },
];

export const PARENT_LEVEL_NAMES = [
  'Guru/Staff BU',
  'Pelaksana',
  'Staff/Kasie',
  'Kabag/Officer',
  'Asisten Manager',
  'Manager',
  'Senior Manager',
  'Umum',
] as const;

export async function seedDatabaseIfEmpty(db: DbAdapter): Promise<void> {
  const existing = await db.get<{ cnt: number }>(`SELECT COUNT(*) as cnt FROM master_unit`);
  if (existing && Number(existing.cnt) > 0) return;

  const now = new Date().toISOString();

  await db.transaction(async (tx) => {
    // 1. Roles
    for (const [code, def] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
      await tx.run(
        `INSERT INTO master_roles (code, nama, deskripsi, permissions_json, is_system, updated_at)
         VALUES (?, ?, ?, ?, 1, ?)`,
        [code, def.nama, def.deskripsi, JSON.stringify(def.permissions), now]
      );
    }

    // 2. Units, Jenjang per Unit, and 22 Parent Levels per Unit
    const jenjangMap = new Map<string, string>(); // `${unitId}:${nama}` -> id
    const levelMap = new Map<string, string>(); // `${unitId}:${nama}:${grade}` -> id

    for (const u of SIX_UNITS) {
      await tx.run(
        `INSERT INTO master_unit (id, kode, nama, alamat, telepon, logo_url, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [u.id, u.kode, u.nama, u.alamat, u.telepon, null, now, now]
      );

      for (let i = 0; i < u.jenjang.length; i++) {
        const jName = u.jenjang[i];
        const jId = `JNJ-${u.kode}-${jName}`;
        jenjangMap.set(`${u.id}:${jName}`, jId);
        await tx.run(
          `INSERT INTO master_jenjang (id, unit_id, nama, urutan, is_active, created_at)
           VALUES (?, ?, ?, ?, 1, ?)`,
          [jId, u.id, jName, i + 1, now]
        );
      }

      for (const lvlName of PARENT_LEVEL_NAMES) {
        const grades = lvlName === 'Guru/Staff BU' ? ['1'] : ['A', 'B', 'C'];
        for (const gr of grades) {
          const codeSlug = lvlName.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase();
          const lvlId = `LVL-${u.kode}-${codeSlug}-${gr}`;
          levelMap.set(`${u.id}:${lvlName}:${gr}`, lvlId);
          await tx.run(
            `INSERT INTO master_level (id, unit_id, nama_level, grade, is_active, created_at)
             VALUES (?, ?, ?, ?, 1, ?)`,
            [lvlId, u.id, lvlName, gr, now]
          );
        }
      }
    }

    // 3. Users (with scrypt hashed passwords)
    const adminHash = hashPassword('Admin@2026');
    const ortuHash = hashPassword('Ortu@2026');

    const users = [
      {
        id: 'USR-SUPERADMIN',
        username: 'superadmin',
        email: 'superadmin@bustanululum.sch.id',
        nama: 'H. Ahmad Fauzi (Super Admin)',
        hash: adminHash,
        role: 'SUPER_ADMIN',
        unit: null,
      },
      {
        id: 'USR-ADMINKEU',
        username: 'adminkeu',
        email: 'admin.keuangan@bustanululum.sch.id',
        nama: 'Siti Aminah, S.E.',
        hash: adminHash,
        role: 'ADMIN_KEUANGAN',
        unit: null,
      },
      {
        id: 'USR-PETUGAS',
        username: 'petugas',
        email: 'kasir.sd1@bustanululum.sch.id',
        nama: 'Rina Rahmawati',
        hash: adminHash,
        role: 'PETUGAS_KEUANGAN',
        unit: 'UNIT-SD1-TB',
      },
      {
        id: 'USR-KABAG',
        username: 'kabag',
        email: 'kabag.keuangan@bustanululum.sch.id',
        nama: 'Budi Santoso, M.Ak.',
        hash: adminHash,
        role: 'KEPALA_BAGIAN_KEUANGAN',
        unit: null,
      },
      {
        id: 'USR-PIMPINAN',
        username: 'pimpinan',
        email: 'ketua@bustanululum.sch.id',
        nama: 'KH. Drs. Ridwan Syah',
        hash: adminHash,
        role: 'PIMPINAN_YAYASAN',
        unit: null,
      },
      {
        id: 'USR-ORTU-1',
        username: 'ortu.ahmad',
        email: 'hendrawan.wali@gmail.com',
        nama: 'Hendrawan Pratama',
        hash: ortuHash,
        role: 'ORANG_TUA',
        unit: null,
      },
    ];

    for (const u of users) {
      await tx.run(
        `INSERT INTO master_pengguna (id, username, email, nama_lengkap, password_hash, role_code, unit_id, is_active, google_linked, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
        [u.id, u.username, u.email, u.nama, u.hash, u.role, u.unit, now, now]
      );
    }

    // 4. Foundation Settings (Profil Yayasan)
    const bankAccounts = [
      { bank: 'BSI (Bank Syariah Indonesia)', no_rek: '7145829011', atas_nama: 'Yayasan Keluarga Muslim Bustanul Ulum' },
      { bank: 'BRI', no_rek: '0357-01-004821-30-9', atas_nama: 'Yayasan Keluarga Muslim' },
      { bank: 'Bank Mandiri', no_rek: '114-00-1982741-5', atas_nama: 'Yayasan Keluarga Muslim BU' },
    ];
    const expenseCategories = [
      'Gaji & Tunjangan Guru/Pegawai',
      'Operasional & ATK Sekolah',
      'Listrik, Air & Internet',
      'Pemeliharaan Gedung & Sarpras',
      'Kegiatan Kesiswaan & Ekstrakurikuler',
      'Konsumsi & Rapat Yayasan',
      'Beasiswa & Subsidi Internal',
      'Lain-lain Operasional',
    ];
    await tx.run(
      `INSERT INTO master_pengaturan (id, nama_yayasan, alamat, telepon, email, logo_url, identitas_dokumen, kop_kwitansi, format_no_kwitansi, diskon_pelunasan_persen, pejabat_alternatif_id, bank_accounts_json, expense_categories_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'YKM-MAIN',
        'Yayasan Keluarga Muslim (Bustanul Ulum)',
        'Jl. Lintas Timur KM 72, Terbanggi Besar, Kabupaten Lampung Tengah, Lampung 34163',
        '(0725) 529100 / 0811-7290-2026',
        'keuangan@bustanululum.sch.id',
        null,
        'SK Kemenkumham No. AHU-0014289.AH.01.04',
        'BUKTI PEMBAYARAN RESMI — YAYASAN KELUARGA MUSLIM BUSTANUL ULUM',
        'KW/{UNIT}/{TAHUN}/{BULAN}/{URUTAN}',
        5,
        'USR-PIMPINAN',
        JSON.stringify(bankAccounts),
        JSON.stringify(expenseCategories),
        now,
      ]
    );

    // 5. Academic Years: 2025/2026 (ARSIP Read-Only) + 2026/2027 (AKTIF)
    await tx.run(
      `INSERT INTO master_tahun_ajaran (id, nama, tanggal_mulai, tanggal_selesai, status, is_archived, created_at)
       VALUES ('TA-2025-2026', '2025/2026', '2025-07-01', '2026-06-30', 'ARSIP', 1, ?)`,
      [now]
    );
    await tx.run(
      `INSERT INTO master_tahun_ajaran (id, nama, tanggal_mulai, tanggal_selesai, status, is_archived, created_at)
       VALUES ('TA-2026-2027', '2026/2027', '2026-07-01', '2027-06-30', 'AKTIF', 0, ?)`,
      [now]
    );

    // 6. Master Jenis Pembayaran
    const jenisList = [
      { id: 'JP-SPP', kode: 'SPP', nama: 'SPP Bulanan', sifat: 'BULANAN', unit_id: null, is_wajib: 1, kategori_wajib: 'SEMUA', eligible: 1 },
      { id: 'JP-UB', kode: 'UANG_BANGUNAN', nama: 'Uang Bangunan', sifat: 'TAHUNAN', unit_id: null, is_wajib: 1, kategori_wajib: 'KELAS_AWAL', eligible: 1 },
      { id: 'JP-UP', kode: 'UANG_PANGKAL', nama: 'Uang Pangkal', sifat: 'SEKALI', unit_id: null, is_wajib: 1, kategori_wajib: 'KELAS_AWAL', eligible: 0 },
      { id: 'JP-DU', kode: 'DAFTAR_ULANG', nama: 'Daftar Ulang (Kenaikan Kelas)', sifat: 'TAHUNAN', unit_id: null, is_wajib: 1, kategori_wajib: 'KELAS_LANJUT', eligible: 1 },
    ];
    for (const jp of jenisList) {
      await tx.run(
        `INSERT INTO master_jenis_pembayaran (id, kode, nama, sifat, unit_id, is_wajib, kategori_wajib, eligible_potongan_khusus, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [jp.id, jp.kode, jp.nama, jp.sifat, jp.unit_id, jp.is_wajib, jp.kategori_wajib, jp.eligible]
      );
    }

    // 7. Classes (DATA_KELAS) for 2025/2026 and 2026/2027
    const kelasDefs = [
      { id: 'KLS-25-SMP9A', ta: 'TA-2025-2026', unit: 'UNIT-SMP-TB', jenjang: '9', nama: '9A', wali: 'Ust. Fathurrahman, S.Pd.' },
      { id: 'KLS-25-SD1-1A', ta: 'TA-2025-2026', unit: 'UNIT-SD1-TB', jenjang: '1', nama: '1A', wali: 'Ustadzah Nurhayati, S.Pd.' },
      { id: 'KLS-26-TKTB-A1', ta: 'TA-2026-2027', unit: 'UNIT-TK-TB', jenjang: 'A', nama: 'A1', wali: 'Bunda Dewi Lestari, S.Pd.' },
      { id: 'KLS-26-TKAG-B1', ta: 'TA-2026-2027', unit: 'UNIT-TK-AG', jenjang: 'B', nama: 'B1', wali: 'Bunda Ratna Sari, S.Pd.' },
      { id: 'KLS-26-SD1-1A', ta: 'TA-2026-2027', unit: 'UNIT-SD1-TB', jenjang: '1', nama: '1A', wali: 'Ustadzah Nurhayati, S.Pd.' },
      { id: 'KLS-26-SD1-1B', ta: 'TA-2026-2027', unit: 'UNIT-SD1-TB', jenjang: '1', nama: '1B', wali: 'Ust. Arif Hidayat, S.Pd.' },
      { id: 'KLS-26-SD1-2A', ta: 'TA-2026-2027', unit: 'UNIT-SD1-TB', jenjang: '2', nama: '2A', wali: 'Ustadzah Fitriani, S.Pd.' },
      { id: 'KLS-26-SD2-3A', ta: 'TA-2026-2027', unit: 'UNIT-SD2-TB', jenjang: '3', nama: '3A', wali: 'Ust. M. Yusuf, S.Pd.I.' },
      { id: 'KLS-26-SDAG-4A', ta: 'TA-2026-2027', unit: 'UNIT-SD-AG', jenjang: '4', nama: '4A', wali: 'Ustadzah Sari Wulandari, S.Pd.' },
      { id: 'KLS-26-SMP-7A', ta: 'TA-2026-2027', unit: 'UNIT-SMP-TB', jenjang: '7', nama: '7A', wali: 'Ust. Lukman Hakim, M.Pd.' },
      { id: 'KLS-26-SMP-8A', ta: 'TA-2026-2027', unit: 'UNIT-SMP-TB', jenjang: '8', nama: '8A', wali: 'Ustadzah Rahma Aulia, S.Pd.' },
    ];
    for (const k of kelasDefs) {
      const jId = jenjangMap.get(`${k.unit}:${k.jenjang}`)!;
      await tx.run(
        `INSERT INTO data_kelas (id, tahun_ajaran_id, unit_id, jenjang_id, nama_kelas, wali_kelas, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        [k.id, k.ta, k.unit, jId, k.nama, k.wali, now]
      );
    }

    // 8. Sample Tariffs (TARIF_PENDIDIKAN) for 2026/2027
    const levelMultipliers: Record<string, number> = {
      'Guru/Staff BU': 0.5,
      Pelaksana: 0.8,
      'Staff/Kasie': 0.9,
      'Kabag/Officer': 1.0,
      'Asisten Manager': 1.15,
      Manager: 1.3,
      'Senior Manager': 1.5,
      Umum: 1.0,
    };

    for (const u of SIX_UNITS) {
      const firstJenjang = jenjangMap.get(`${u.id}:${u.jenjang[0]}`)!;
      for (const lvlName of ['Guru/Staff BU', 'Pelaksana', 'Staff/Kasie', 'Manager', 'Umum']) {
        const grade = lvlName === 'Guru/Staff BU' ? '1' : 'A';
        const lvlId = levelMap.get(`${u.id}:${lvlName}:${grade}`)!;
        const mult = levelMultipliers[lvlName] ?? 1.0;

        await tx.run(
          `INSERT INTO tarif_pendidikan (id, tahun_ajaran_id, unit_id, jenjang_id, level_id, jenis_pembayaran_id, nominal, tanggal_efektif, is_active, created_by, updated_at)
           VALUES (?, 'TA-2026-2027', ?, ?, ?, 'JP-SPP', ?, '2026-07-01', 1, 'USR-SUPERADMIN', ?)`,
          [uuidv4(), u.id, firstJenjang, lvlId, Math.round((u.sppBase * mult) / 5000) * 5000, now]
        );
        await tx.run(
          `INSERT INTO tarif_pendidikan (id, tahun_ajaran_id, unit_id, jenjang_id, level_id, jenis_pembayaran_id, nominal, tanggal_efektif, is_active, created_by, updated_at)
           VALUES (?, 'TA-2026-2027', ?, ?, ?, 'JP-UB', ?, '2026-07-01', 1, 'USR-SUPERADMIN', ?)`,
          [uuidv4(), u.id, firstJenjang, lvlId, Math.round((u.ubBase * mult) / 50000) * 50000, now]
        );
        await tx.run(
          `INSERT INTO tarif_pendidikan (id, tahun_ajaran_id, unit_id, jenjang_id, level_id, jenis_pembayaran_id, nominal, tanggal_efektif, is_active, created_by, updated_at)
           VALUES (?, 'TA-2026-2027', ?, ?, ?, 'JP-UP', ?, '2026-07-01', 1, 'USR-SUPERADMIN', ?)`,
          [uuidv4(), u.id, firstJenjang, lvlId, u.upBase, now]
        );
        const secondJenjang = jenjangMap.get(`${u.id}:${u.jenjang[1] || u.jenjang[0]}`)!;
        await tx.run(
          `INSERT INTO tarif_pendidikan (id, tahun_ajaran_id, unit_id, jenjang_id, level_id, jenis_pembayaran_id, nominal, tanggal_efektif, is_active, created_by, updated_at)
           VALUES (?, 'TA-2026-2027', ?, ?, ?, 'JP-DU', ?, '2026-07-01', 1, 'USR-SUPERADMIN', ?)`,
          [uuidv4(), u.id, secondJenjang, lvlId, Math.round((u.upBase * 1.15) / 25000) * 25000, now]
        );
      }
    }

    // 9. Parents & Students (covering all 6 units, multi-child parent, alumni with old receivable, guru/staff BU grade 1, yatim discount)
    const parents = [
      {
        id: 'ORTU-001',
        nama: 'Hendrawan Pratama',
        nik: '1802071405850001',
        hp: '081272104401',
        wa: '6281272104401',
        email: 'hendrawan.wali@gmail.com',
        alamat: 'Perum Terbanggi Asri Blok C4, Lampung Tengah',
        pekerjaan: 'Staff Produksi PT GGP',
        levelId: levelMap.get('UNIT-SD1-TB:Staff/Kasie:A')!,
        unitRef: 'UNIT-SD1-TB',
        userId: 'USR-ORTU-1',
      },
      {
        id: 'ORTU-002',
        nama: 'Ust. Abdul Karim',
        nik: '1802070903820002',
        hp: '081379205502',
        wa: '6281379205502',
        email: 'abdulkarim@bustanululum.sch.id',
        alamat: 'Komplek Guru Bustanul Ulum No. 12',
        pekerjaan: 'Guru SD IT Bustanul Ulum',
        levelId: levelMap.get('UNIT-SD1-TB:Guru/Staff BU:1')!,
        unitRef: 'UNIT-SD1-TB',
        userId: null,
      },
      {
        id: 'ORTU-003',
        nama: 'Ir. Bambang Wijaya',
        nik: '1802072211790003',
        hp: '081172306603',
        wa: '6281172306603',
        email: 'bambang.w@gmail.com',
        alamat: 'Jl. Proklamator Raya No. 45, Bandar Jaya',
        pekerjaan: 'Manager Operasional',
        levelId: levelMap.get('UNIT-SMP-TB:Manager:A')!,
        unitRef: 'UNIT-SMP-TB',
        userId: null,
      },
      {
        id: 'ORTU-004',
        nama: 'Dewi Kartika',
        nik: '1802075108880004',
        hp: '085269407704',
        wa: '6285269407704',
        email: 'dewi.kartika@gmail.com',
        alamat: 'Kampung Poncowati Dusun III',
        pekerjaan: 'Wiraswasta',
        levelId: levelMap.get('UNIT-TK-TB:Umum:B')!,
        unitRef: 'UNIT-TK-TB',
        userId: null,
      },
      {
        id: 'ORTU-005',
        nama: 'Agus Setiawan',
        nik: '1802071802860005',
        hp: '082181508805',
        wa: '6282181508805',
        email: 'agus.agro@gmail.com',
        alamat: 'Komplek Perumahan Agro Blok F9',
        pekerjaan: 'Pelaksana Lapangan Agro',
        levelId: levelMap.get('UNIT-SD-AG:Pelaksana:A')!,
        unitRef: 'UNIT-SD-AG',
        userId: null,
      },
    ];

    for (const p of parents) {
      await tx.run(
        `INSERT INTO master_orang_tua (id, nama_lengkap, nik, no_hp, whatsapp, email, alamat, pekerjaan, level_id, unit_ref_id, status_akun, user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AKTIF', ?, ?, ?)`,
        [p.id, p.nama, p.nik, p.hp, p.wa, p.email, p.alamat, p.pekerjaan, p.levelId, p.unitRef, p.userId, now, now]
      );
    }

    const students = [
      {
        id: 'SIS-001',
        nis: '202601001',
        nisn: '0185421001',
        nama: 'Ahmad Rayyan Pratama',
        jk: 'L',
        unit: 'UNIT-SD1-TB',
        jenjang: '2',
        kelas: 'KLS-26-SD1-2A',
        tahunMasuk: 2025,
        status: 'AKTIF',
        tglMasuk: '2025-07-01',
        ortuId: 'ORTU-001',
        relasi: 'AYAH',
      },
      {
        id: 'SIS-002',
        nis: '202306042',
        nisn: '0112233042',
        nama: 'Nabila Zahra Pratama',
        jk: 'P',
        unit: 'UNIT-SMP-TB',
        jenjang: '9',
        kelas: 'KLS-25-SMP9A',
        tahunMasuk: 2023,
        status: 'ALUMNI',
        tglMasuk: '2023-07-01',
        ortuId: 'ORTU-001',
        relasi: 'AYAH',
      },
      {
        id: 'SIS-003',
        nis: '202601002',
        nisn: '0195421002',
        nama: 'Muhammad Al-Fatih Karim',
        jk: 'L',
        unit: 'UNIT-SD1-TB',
        jenjang: '1',
        kelas: 'KLS-26-SD1-1A',
        tahunMasuk: 2026,
        status: 'AKTIF',
        tglMasuk: '2026-07-01',
        ortuId: 'ORTU-002',
        relasi: 'AYAH',
      },
      {
        id: 'SIS-004',
        nis: '202606001',
        nisn: '0135421004',
        nama: 'Aisyah Humaira Wijaya',
        jk: 'P',
        unit: 'UNIT-SMP-TB',
        jenjang: '7',
        kelas: 'KLS-26-SMP-7A',
        tahunMasuk: 2026,
        status: 'AKTIF',
        tglMasuk: '2026-07-01',
        ortuId: 'ORTU-003',
        relasi: 'AYAH',
      },
      {
        id: 'SIS-005',
        nis: '202600101',
        nisn: '0215421005',
        nama: 'Zaidan Malik Ramadhan',
        jk: 'L',
        unit: 'UNIT-TK-TB',
        jenjang: 'A',
        kelas: 'KLS-26-TKTB-A1',
        tahunMasuk: 2026,
        status: 'AKTIF',
        tglMasuk: '2026-07-01',
        ortuId: 'ORTU-004',
        relasi: 'IBU',
      },
      {
        id: 'SIS-006',
        nis: '202603001',
        nisn: '0165421006',
        nama: 'Farhan Hakim Setiawan',
        jk: 'L',
        unit: 'UNIT-SD-AG',
        jenjang: '4',
        kelas: 'KLS-26-SDAG-4A',
        tahunMasuk: 2023,
        status: 'AKTIF',
        tglMasuk: '2023-07-01',
        ortuId: 'ORTU-005',
        relasi: 'AYAH',
      },
      {
        id: 'SIS-007',
        nis: '202602001',
        nisn: '0175421007',
        nama: 'Khadijah Azzahra',
        jk: 'P',
        unit: 'UNIT-SD2-TB',
        jenjang: '3',
        kelas: 'KLS-26-SD2-3A',
        tahunMasuk: 2024,
        status: 'AKTIF',
        tglMasuk: '2026-10-01',
        ortuId: 'ORTU-004',
        relasi: 'WALI',
      },
      {
        id: 'SIS-008',
        nis: '202600201',
        nisn: '0205421008',
        nama: 'Hafizah Nurul Ilmi',
        jk: 'P',
        unit: 'UNIT-TK-AG',
        jenjang: 'B',
        kelas: 'KLS-26-TKAG-B1',
        tahunMasuk: 2025,
        status: 'AKTIF',
        tglMasuk: '2025-07-01',
        ortuId: 'ORTU-005',
        relasi: 'AYAH',
      },
    ];

    for (const s of students) {
      const jId = jenjangMap.get(`${s.unit}:${s.jenjang}`)!;
      await tx.run(
        `INSERT INTO master_siswa (id, nis, nisn, nama_lengkap, jenis_kelamin, tempat_lahir, tanggal_lahir, alamat, telepon, unit_id, jenjang_id, kelas_id, tahun_masuk, status, tanggal_masuk, tanggal_keluar, catatan, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'Lampung Tengah', '2016-05-12', 'Terbanggi Besar, Lampung Tengah', '081200000000', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          s.id,
          s.nis,
          s.nisn,
          s.nama,
          s.jk,
          s.unit,
          jId,
          s.kelas,
          s.tahunMasuk,
          s.status,
          s.tglMasuk,
          s.status === 'ALUMNI' ? '2026-06-30' : null,
          s.id === 'SIS-007' ? 'Siswa pindahan masuk Oktober 2026' : null,
          now,
          now,
        ]
      );

      await tx.run(
        `INSERT INTO master_relasi_orang_tua (id, orang_tua_id, siswa_id, relasi, is_primary, created_at)
         VALUES (?, ?, ?, ?, 1, ?)`,
        [uuidv4(), s.ortuId, s.id, s.relasi, now]
      );

      // Keanggotaan Siswa history
      if (s.id === 'SIS-001') {
        await tx.run(
          `INSERT INTO keanggotaan_siswa (id, tahun_ajaran_id, siswa_id, unit_id, jenjang_id, kelas_id, status, tanggal_mulai, tanggal_berakhir, catatan, created_at)
           VALUES (?, 'TA-2025-2026', ?, 'UNIT-SD1-TB', ?, 'KLS-25-SD1-1A', 'NAIK_KELAS', '2025-07-01', '2026-06-30', 'Riwayat kelas 1A tahun lalu', ?)`,
          [uuidv4(), s.id, jenjangMap.get('UNIT-SD1-TB:1')!, now]
        );
      }
      const taForMember = s.status === 'ALUMNI' ? 'TA-2025-2026' : 'TA-2026-2027';
      await tx.run(
        `INSERT INTO keanggotaan_siswa (id, tahun_ajaran_id, siswa_id, unit_id, jenjang_id, kelas_id, status, tanggal_mulai, tanggal_berakhir, catatan, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          uuidv4(),
          taForMember,
          s.id,
          s.unit,
          jId,
          s.kelas,
          s.status === 'ALUMNI' ? 'LULUS' : 'AKTIF',
          s.tglMasuk,
          s.status === 'ALUMNI' ? '2026-06-30' : null,
          'Penempatan kelas awal',
          now,
        ]
      );
    }

    // 10. Potongan Khusus (Yatim 50% for SIS-005 — applies to SPP & UB, NOT Uang Pangkal)
    await tx.run(
      `INSERT INTO potongan_keringanan (id, tahun_ajaran_id, siswa_id, kategori, tipe_potongan, nilai_potongan, berlaku_spp, berlaku_bangunan, jenis_keringanan, periode_mulai, periode_selesai, alasan, pengusul_id, penyetuju_id, status, waktu_persetujuan, created_at)
       VALUES ('POT-001', 'TA-2026-2027', 'SIS-005', 'YATIM', 'PERSEN', 50, 1, 1, 'KHUSUS', '2026-07-01', '2027-06-30', 'Potongan khusus yatim sesuai SK Yayasan', 'USR-ADMINKEU', 'USR-KABAG', 'APPROVED', ?, ?)`,
      [now, now]
    );

    // 11. Bills (TAGIHAN):
    // 11a. Archived year 2025/2026 receivable on Alumni (SIS-002) & active student (SIS-001)
    await tx.run(
      `INSERT INTO tagihan (id, tahun_ajaran_id, siswa_id, unit_id, kelas_id, jenis_pembayaran_id, skema, periode_bulan, periode_label, jatuh_tempo, nominal_awal, nominal_potongan, nominal_tagihan, nominal_terbayar, sisa_tagihan, status, is_piutang_lama, catatan, created_at)
       VALUES ('TAG-25-ALUMNI-1', 'TA-2025-2026', 'SIS-002', 'UNIT-SMP-TB', 'KLS-25-SMP9A', 'JP-SPP', 'BULANAN', '2026-06', 'SPP Juni 2026 (Piutang Alumni)', '2026-06-10', 325000, 0, 325000, 0, 325000, 'BELUM_LUNAS', 1, 'Tunggakan TA 2025/2026', ?)`,
      [now]
    );
    await tx.run(
      `INSERT INTO tagihan (id, tahun_ajaran_id, siswa_id, unit_id, kelas_id, jenis_pembayaran_id, skema, periode_bulan, periode_label, jatuh_tempo, nominal_awal, nominal_potongan, nominal_tagihan, nominal_terbayar, sisa_tagihan, status, is_piutang_lama, catatan, created_at)
       VALUES ('TAG-25-SIS1-1', 'TA-2025-2026', 'SIS-001', 'UNIT-SD1-TB', 'KLS-25-SD1-1A', 'JP-SPP', 'BULANAN', '2026-06', 'SPP Juni 2026 (Piutang Lama)', '2026-06-10', 225000, 0, 225000, 125000, 100000, 'SEBAGIAN', 1, 'Sisa pembayaran sebagian Juni 2026', ?)`,
      [now]
    );

    // 11b. Active Year 2026/2027 Monthly SPP (Juli - Desember 2026) & Uang Bangunan & Uang Pangkal
    const months2026 = [
      { ym: '2026-07', label: 'SPP Juli 2026', due: '2026-07-10' },
      { ym: '2026-08', label: 'SPP Agustus 2026', due: '2026-08-10' },
      { ym: '2026-09', label: 'SPP September 2026', due: '2026-09-10' },
      { ym: '2026-10', label: 'SPP Oktober 2026', due: '2026-10-10' },
      { ym: '2026-11', label: 'SPP November 2026', due: '2026-11-10' },
      { ym: '2026-12', label: 'SPP Desember 2026', due: '2026-12-10' },
    ];

    const studentSpp: Record<string, { spp: number; ub: number; up: number; discPct: number; startIdx: number }> = {
      'SIS-001': { spp: 225000, ub: 0, up: 0, discPct: 0, startIdx: 0 },
      'SIS-003': { spp: 125000, ub: 1250000, up: 650000, discPct: 0, startIdx: 0 },
      'SIS-004': { spp: 425000, ub: 3900000, up: 750000, discPct: 0, startIdx: 0 },
      'SIS-005': { spp: 175000, ub: 1200000, up: 400000, discPct: 50, startIdx: 0 },
      'SIS-006': { spp: 185000, ub: 0, up: 0, discPct: 0, startIdx: 0 },
      'SIS-007': { spp: 240000, ub: 2400000, up: 600000, discPct: 0, startIdx: 3 }, // mid-year Oct entrant
      'SIS-008': { spp: 165000, ub: 0, up: 0, discPct: 0, startIdx: 0 },
    };

    for (const s of students) {
      const cfg = studentSpp[s.id];
      if (!cfg) continue;

      for (let m = cfg.startIdx; m < months2026.length; m++) {
        const mo = months2026[m];
        const pot = Math.round((cfg.spp * cfg.discPct) / 100);
        const net = cfg.spp - pot;
        await tx.run(
          `INSERT INTO tagihan (id, tahun_ajaran_id, siswa_id, unit_id, kelas_id, jenis_pembayaran_id, skema, periode_bulan, periode_label, jatuh_tempo, nominal_awal, nominal_potongan, nominal_tagihan, nominal_terbayar, sisa_tagihan, status, is_piutang_lama, catatan, created_at)
           VALUES (?, 'TA-2026-2027', ?, ?, ?, 'JP-SPP', 'BULANAN', ?, ?, ?, ?, ?, ?, 0, ?, 'BELUM_LUNAS', 0, NULL, ?)`,
          [`TAG-26-${s.id}-SPP-${mo.ym}`, s.id, s.unit, s.kelas, mo.ym, mo.label, mo.due, cfg.spp, pot, net, net, now]
        );
      }

      if (cfg.ub > 0) {
        const pot = Math.round((cfg.ub * cfg.discPct) / 100);
        const net = cfg.ub - pot;
        await tx.run(
          `INSERT INTO tagihan (id, tahun_ajaran_id, siswa_id, unit_id, kelas_id, jenis_pembayaran_id, skema, periode_bulan, periode_label, jatuh_tempo, nominal_awal, nominal_potongan, nominal_tagihan, nominal_terbayar, sisa_tagihan, status, is_piutang_lama, catatan, created_at)
           VALUES (?, 'TA-2026-2027', ?, ?, ?, 'JP-UB', 'TAHUNAN', '2026-07', 'Uang Bangunan TA 2026/2027', '2026-08-31', ?, ?, ?, 0, ?, 'BELUM_LUNAS', 0, NULL, ?)`,
          [`TAG-26-${s.id}-UB`, s.id, s.unit, s.kelas, cfg.ub, pot, net, net, now]
        );
      }

      if (cfg.up > 0) {
        // Uang Pangkal NEVER gets special potongan (PRD §15)
        await tx.run(
          `INSERT INTO tagihan (id, tahun_ajaran_id, siswa_id, unit_id, kelas_id, jenis_pembayaran_id, skema, periode_bulan, periode_label, jatuh_tempo, nominal_awal, nominal_potongan, nominal_tagihan, nominal_terbayar, sisa_tagihan, status, is_piutang_lama, catatan, created_at)
           VALUES (?, 'TA-2026-2027', ?, ?, ?, 'JP-UP', 'SEKALI', '2026-07', 'Uang Pangkal TA 2026/2027', '2026-07-31', ?, 0, ?, 0, ?, 'BELUM_LUNAS', 0, 'Tidak dikenakan potongan khusus', ?)`,
          [`TAG-26-${s.id}-UP`, s.id, s.unit, s.kelas, cfg.up, cfg.up, cfg.up, now]
        );
      }
    }

    // 12. Student Savings (TABUNGAN_MUTASI) — separate from Kas Sekolah
    await tx.run(
      `INSERT INTO tabungan_mutasi (id, no_mutasi, tahun_ajaran_id, siswa_id, unit_id, tanggal, jenis_mutasi, nominal, saldo_sebelum, saldo_sesudah, transaksi_ref_id, operator_id, is_reversal, keterangan, created_at)
       VALUES ('TAB-001', 'TAB/2026/07/0001', 'TA-2026-2027', 'SIS-001', 'UNIT-SD1-TB', '2026-07-05', 'SETORAN', 500000, 0, 500000, NULL, 'USR-PETUGAS', 0, 'Setoran awal tabungan siswa', ?)`,
      [now]
    );
    await tx.run(
      `INSERT INTO tabungan_mutasi (id, no_mutasi, tahun_ajaran_id, siswa_id, unit_id, tanggal, jenis_mutasi, nominal, saldo_sebelum, saldo_sesudah, transaksi_ref_id, operator_id, is_reversal, keterangan, created_at)
       VALUES ('TAB-002', 'TAB/2026/08/0002', 'TA-2026-2027', 'SIS-003', 'UNIT-SD1-TB', '2026-08-03', 'SETORAN', 350000, 0, 350000, NULL, 'USR-PETUGAS', 0, 'Setoran tabungan rutin', ?)`,
      [now]
    );
    await tx.run(
      `INSERT INTO tabungan_mutasi (id, no_mutasi, tahun_ajaran_id, siswa_id, unit_id, tanggal, jenis_mutasi, nominal, saldo_sebelum, saldo_sesudah, transaksi_ref_id, operator_id, is_reversal, keterangan, created_at)
       VALUES ('TAB-003', 'TAB/2026/09/0003', 'TA-2026-2027', 'SIS-004', 'UNIT-SMP-TB', '2026-09-02', 'SETORAN', 1200000, 0, 1200000, NULL, 'USR-ADMINKEU', 0, 'Setoran tabungan pendidikan', ?)`,
      [now]
    );

    // 13. Seed Paid Combination Transaction for SIS-001 (Tunai 225k + Potongan Tabungan 100k = 325k)
    // Allocates 100k to old receivable TAG-25-SIS1-1 + 225k to TAG-26-SIS-001-SPP-2026-07
    // Notice: Kas Sekolah ONLY gets 225k (Tunai) — 100k from Tabungan is NOT double-counted as new cash!
    await tx.run(
      `INSERT INTO transaksi (id, no_transaksi, tahun_ajaran_id, siswa_id, unit_id, kelas_id, tanggal, total_bayar, total_dialokasikan, kelebihan_bayar, status, operator_id, is_reversal, catatan, created_at)
       VALUES ('TRX-001', 'TRX/SD1-TB/2026/07/0001', 'TA-2026-2027', 'SIS-001', 'UNIT-SD1-TB', 'KLS-26-SD1-2A', '2026-07-08', 325000, 325000, 0, 'SUCCESS', 'USR-PETUGAS', 0, 'Pelunasan piutang lama + SPP Juli 2026 (Kombinasi Tunai & Tabungan)', ?)`,
      [now]
    );
    await tx.run(
      `INSERT INTO transaksi_metode (id, transaksi_id, metode, nominal, verification_status, verified_by, verified_at)
       VALUES ('TM-001A', 'TRX-001', 'TUNAI', 225000, 'VERIFIED', 'USR-PETUGAS', ?)`,
      [now]
    );
    await tx.run(
      `INSERT INTO transaksi_metode (id, transaksi_id, metode, nominal, verification_status, verified_by, verified_at)
       VALUES ('TM-001B', 'TRX-001', 'TABUNGAN', 100000, 'VERIFIED', 'USR-PETUGAS', ?)`,
      [now]
    );
    await tx.run(
      `INSERT INTO alokasi_pembayaran (id, transaksi_id, tagihan_id, tahun_ajaran_tagihan_id, nominal_dialokasikan, created_at)
       VALUES ('ALO-001A', 'TRX-001', 'TAG-25-SIS1-1', 'TA-2025-2026', 100000, ?)`,
      [now]
    );
    await tx.run(
      `INSERT INTO alokasi_pembayaran (id, transaksi_id, tagihan_id, tahun_ajaran_tagihan_id, nominal_dialokasikan, created_at)
       VALUES ('ALO-001B', 'TRX-001', 'TAG-26-SIS-001-SPP-2026-07', 'TA-2026-2027', 225000, ?)`,
      [now]
    );
    await tx.run(
      `UPDATE tagihan SET nominal_terbayar = 225000, sisa_tagihan = 0, status = 'LUNAS' WHERE id = 'TAG-25-SIS1-1'`
    );
    await tx.run(
      `UPDATE tagihan SET nominal_terbayar = 225000, sisa_tagihan = 0, status = 'LUNAS' WHERE id = 'TAG-26-SIS-001-SPP-2026-07'`
    );
    // Deduct savings for SIS-001
    await tx.run(
      `INSERT INTO tabungan_mutasi (id, no_mutasi, tahun_ajaran_id, siswa_id, unit_id, tanggal, jenis_mutasi, nominal, saldo_sebelum, saldo_sesudah, transaksi_ref_id, operator_id, is_reversal, keterangan, created_at)
       VALUES ('TAB-004', 'TAB/2026/07/0004', 'TA-2026-2027', 'SIS-001', 'UNIT-SD1-TB', '2026-07-08', 'PEMBAYARAN', 100000, 500000, 400000, 'TRX-001', 'USR-PETUGAS', 0, 'Pemotongan tabungan untuk TRX/SD1-TB/2026/07/0001', ?)`,
      [now]
    );
    // Cash mutation ONLY for Tunai 225k!
    await tx.run(
      `INSERT INTO kas_mutasi (id, no_mutasi, tahun_ajaran_id, tanggal, jenis_transaksi, sumber, tujuan, kategori, nominal, metode, unit_id, operator_id, referensi_id, referensi_tipe, is_reversal, keterangan, created_at)
       VALUES ('KAS-001', 'KAS/2026/07/0001', 'TA-2026-2027', '2026-07-08', 'PENERIMAAN', 'Ahmad Rayyan Pratama', 'KAS SEKOLAH', 'Pembayaran SPP & Piutang', 225000, 'TUNAI', 'UNIT-SD1-TB', 'USR-PETUGAS', 'TRX-001', 'TRANSAKSI', 0, 'Porsi tunai dari TRX/SD1-TB/2026/07/0001 (Tabungan Rp100.000 tidak dihitung kas baru)', ?)`,
      [now]
    );
    // Receipt for TRX-001
    await tx.run(
      `INSERT INTO kwitansi (id, no_kwitansi, verify_token, tahun_ajaran_id, transaksi_id, tipe, siswa_id, unit_id, tanggal, total_nominal, sisa_kewajiban, status, cetak_count, diterbitkan_oleh, created_at)
       VALUES ('KW-001', 'KW/SD1-TB/2026/07/0001', 'vrf-sd1tb-202607-0001', 'TA-2026-2027', 'TRX-001', 'PEMBAYARAN', 'SIS-001', 'UNIT-SD1-TB', '2026-07-08', 325000, 1125000, 'VALID', 1, 'USR-PETUGAS', ?)`,
      [now]
    );

    // 14. Seed Paid Bank Transfer Transaction for SIS-004 (Verified Transfer Rp1.600.000)
    await tx.run(
      `INSERT INTO transaksi (id, no_transaksi, tahun_ajaran_id, siswa_id, unit_id, kelas_id, tanggal, total_bayar, total_dialokasikan, kelebihan_bayar, status, operator_id, is_reversal, catatan, created_at)
       VALUES ('TRX-002', 'TRX/SMP-TB/2026/08/0001', 'TA-2026-2027', 'SIS-004', 'UNIT-SMP-TB', 'KLS-26-SMP-7A', '2026-08-10', 1600000, 1600000, 0, 'SUCCESS', 'USR-ADMINKEU', 0, 'Transfer BSI untuk SPP Juli-Agustus & Uang Pangkal', ?)`,
      [now]
    );
    await tx.run(
      `INSERT INTO transaksi_metode (id, transaksi_id, metode, nominal, bank_tujuan, pengirim, tanggal_transfer, verification_status, verified_by, verified_at)
       VALUES ('TM-002', 'TRX-002', 'TRANSFER', 1600000, 'BSI 7145829011', 'Bambang Wijaya', '2026-08-10', 'VERIFIED', 'USR-KABAG', ?)`,
      [now]
    );
    await tx.run(
      `INSERT INTO alokasi_pembayaran (id, transaksi_id, tagihan_id, tahun_ajaran_tagihan_id, nominal_dialokasikan, created_at)
       VALUES ('ALO-002A', 'TRX-002', 'TAG-26-SIS-004-SPP-2026-07', 'TA-2026-2027', 425000, ?),
              ('ALO-002B', 'TRX-002', 'TAG-26-SIS-004-UP', 'TA-2026-2027', 750000, ?),
              ('ALO-002C', 'TRX-002', 'TAG-26-SIS-004-SPP-2026-08', 'TA-2026-2027', 425000, ?)`,
      [now, now, now]
    );
    await tx.run(`UPDATE tagihan SET nominal_terbayar = 425000, sisa_tagihan = 0, status = 'LUNAS' WHERE id IN ('TAG-26-SIS-004-SPP-2026-07','TAG-26-SIS-004-SPP-2026-08')`);
    await tx.run(`UPDATE tagihan SET nominal_terbayar = 750000, sisa_tagihan = 0, status = 'LUNAS' WHERE id = 'TAG-26-SIS-004-UP'`);
    await tx.run(
      `INSERT INTO kas_mutasi (id, no_mutasi, tahun_ajaran_id, tanggal, jenis_transaksi, sumber, tujuan, kategori, nominal, metode, unit_id, operator_id, referensi_id, referensi_tipe, is_reversal, keterangan, created_at)
       VALUES ('KAS-002', 'KAS/2026/08/0002', 'TA-2026-2027', '2026-08-10', 'PENERIMAAN', 'Aisyah Humaira Wijaya', 'KAS SEKOLAH', 'Pembayaran SPP & Uang Pangkal', 1600000, 'TRANSFER', 'UNIT-SMP-TB', 'USR-ADMINKEU', 'TRX-002', 'TRANSAKSI', 0, 'Transfer BSI Terverifikasi', ?)`,
      [now]
    );
    await tx.run(
      `INSERT INTO kwitansi (id, no_kwitansi, verify_token, tahun_ajaran_id, transaksi_id, tipe, siswa_id, unit_id, tanggal, total_nominal, sisa_kewajiban, status, cetak_count, diterbitkan_oleh, created_at)
       VALUES ('KW-002', 'KW/SMP-TB/2026/08/0001', 'vrf-smptb-202608-0001', 'TA-2026-2027', 'TRX-002', 'PEMBAYARAN', 'SIS-004', 'UNIT-SMP-TB', '2026-08-10', 1600000, 5600000, 'VALID', 1, 'USR-ADMINKEU', ?)`,
      [now]
    );

    // 15. Seed Pending Bank Transfer Transaction for SIS-003 (MUST NOT mark bills paid or issue final receipt!)
    await tx.run(
      `INSERT INTO transaksi (id, no_transaksi, tahun_ajaran_id, siswa_id, unit_id, kelas_id, tanggal, total_bayar, total_dialokasikan, kelebihan_bayar, status, operator_id, is_reversal, catatan, created_at)
       VALUES ('TRX-003', 'TRX/SD1-TB/2026/12/0002', 'TA-2026-2027', 'SIS-003', 'UNIT-SD1-TB', 'KLS-26-SD1-1A', '2026-12-15', 775000, 0, 0, 'PENDING_VERIFICATION', 'USR-PETUGAS', 0, 'Menunggu verifikasi mutasi rekening BRI', ?)`,
      [now]
    );
    await tx.run(
      `INSERT INTO transaksi_metode (id, transaksi_id, metode, nominal, bank_tujuan, pengirim, tanggal_transfer, verification_status)
       VALUES ('TM-003', 'TRX-003', 'TRANSFER', 775000, 'BRI 0357-01-004821-30-9', 'Abdul Karim', '2026-12-15', 'PENDING_VERIFICATION')`
    );

    // 16. Expenses (PENGELUARAN): 1 Approved (in Kas Sekolah) + 1 Pending Approval (NOT in Kas Sekolah)
    await tx.run(
      `INSERT INTO kas_mutasi (id, no_mutasi, tahun_ajaran_id, tanggal, jenis_transaksi, sumber, tujuan, kategori, nominal, metode, unit_id, operator_id, referensi_id, referensi_tipe, is_reversal, keterangan, created_at)
       VALUES ('KAS-003', 'KAS/2026/12/0003', 'TA-2026-2027', '2026-12-05', 'PENGELUARAN', 'KAS SEKOLAH', 'CV Mitra Mandiri ATK', 'Operasional & ATK Sekolah', 450000, 'TUNAI', 'UNIT-SD1-TB', 'USR-KABAG', 'EXP-001', 'PENGELUARAN', 0, 'Pengadaan kertas F4 & tinta printer kwitansi', ?)`,
      [now]
    );
    await tx.run(
      `INSERT INTO pengeluaran (id, no_pengajuan, tahun_ajaran_id, tanggal, unit_id, kategori, deskripsi, nominal, penerima, metode_pembayaran, pengaju_id, penyetuju_id, status, waktu_persetujuan, kas_mutasi_id, created_at)
       VALUES ('EXP-001', 'EXP/2026/12/0001', 'TA-2026-2027', '2026-12-05', 'UNIT-SD1-TB', 'Operasional & ATK Sekolah', 'Pengadaan kertas F4 & tinta printer kwitansi', 450000, 'CV Mitra Mandiri ATK', 'TUNAI', 'USR-ADMINKEU', 'USR-KABAG', 'APPROVED', ?, 'KAS-003', ?)`,
      [now, now]
    );
    await tx.run(
      `INSERT INTO pengeluaran (id, no_pengajuan, tahun_ajaran_id, tanggal, unit_id, kategori, deskripsi, nominal, penerima, metode_pembayaran, pengaju_id, status, created_at)
       VALUES ('EXP-002', 'EXP/2026/12/0002', 'TA-2026-2027', '2026-12-16', 'UNIT-SMP-TB', 'Pemeliharaan Gedung & Sarpras', 'Perbaikan AC Ruang Guru & Lab Komputer', 1250000, 'Bengkel Teknik Sejuk', 'TRANSFER', 'USR-ADMINKEU', 'PENDING_APPROVAL', ?)`,
      [now]
    );

    // 17. Initial Audit Log
    await tx.run(
      `INSERT INTO master_audit_log (id, waktu, user_id, username, role_code, aksi, modul, record_id, keterangan)
       VALUES (?, ?, 'USR-SUPERADMIN', 'superadmin', 'SUPER_ADMIN', 'INIT_DATABASE', 'SYSTEM', 'TA-2026-2027', 'Inisialisasi database SIKEU-BU Yayasan Keluarga Muslim (6 Unit, 132 Level Orang Tua, TA 2025/2026 Arsip & TA 2026/2027 Aktif)')`,
      [uuidv4(), now]
    );
  });
}
