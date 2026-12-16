import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Layers,
  Award,
  BookOpen,
  Users,
  UserCheck,
  FileSpreadsheet,
  Upload,
  Download,
  Plus,
  Search,
  Eye,
  ArrowLeftRight,
  Landmark,
  X,
  Trash2,
  GraduationCap,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch, AuthUser, downloadWithAuth, formatDate, formatRp, hasPerm } from '../lib/api';
import { SortableTh, TablePagination, useTableState } from '../components/UiKit';

interface Props {
  user: AuthUser;
  tahunAjaranId: string;
  isArchived: boolean;
  onNotify: (msg: string, isErr?: boolean) => void;
  onRefreshUnits: () => void;
}

const SUBTABS = [
  { id: 'yayasan', label: 'Profil & Config Yayasan', icon: Landmark },
  { id: 'unit', label: 'Unit Sekolah & Logo', icon: Building2 },
  { id: 'jenjang', label: 'Jenjang per Unit', icon: Layers },
  { id: 'level', label: 'Level Orang Tua', icon: Award },
  { id: 'kelas', label: 'Data Kelas', icon: BookOpen },
  { id: 'siswa', label: 'Data Siswa & Promosi', icon: Users },
  { id: 'ortu', label: 'Orang Tua / Wali', icon: UserCheck },
] as const;

export const MasterDataPage: React.FC<Props> = ({ user, tahunAjaranId, isArchived, onNotify, onRefreshUnits }) => {
  const [sub, setSub] = useState<(typeof SUBTABS)[number]['id']>('unit');
  const [settings, setSettings] = useState<any>(null);
  const [allUsers, setAllUsers] = useState<any[]>([]);
  const [years, setYears] = useState<any[]>([]);
  const [units, setUnits] = useState<any[]>([]);
  const [jenjangs, setJenjangs] = useState<any[]>([]);
  const [levels, setLevels] = useState<any[]>([]);
  const [kelasList, setKelasList] = useState<any[]>([]);
  const [allKelasAllYears, setAllKelasAllYears] = useState<any[]>([]);
  const [siswaList, setSiswaList] = useState<any[]>([]);
  const [ortuList, setOrtuList] = useState<any[]>([]);

  const [unitFilter, setUnitFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [importErrors, setImportErrors] = useState<Array<{ row: number; message: string }>>([]);
  const [studentDetail, setStudentDetail] = useState<any>(null);
  const [transferModal, setTransferModal] = useState<any>(null);
  const [transferKelasId, setTransferKelasId] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importEntity, setImportEntity] = useState<string>('jenjang');

  // Bank & Category adders (PRD §38)
  const [newBank, setNewBank] = useState({ bank: '', no_rek: '', atas_nama: 'Yayasan Keluarga Muslim' });
  const [newCategory, setNewCategory] = useState('');

  // Mass Promotion / Alumni Graduation Wizard (Paket B)
  const [promoOpen, setPromoOpen] = useState(false);
  const [promoSourceKelas, setPromoSourceKelas] = useState('');
  const [promoSelectedIds, setPromoSelectedIds] = useState<string[]>([]);
  const [promoMode, setPromoMode] = useState<'NAIK_KELAS' | 'ALUMNI'>('NAIK_KELAS');
  const [promoTargetTa, setPromoTargetTa] = useState(tahunAjaranId);
  const [promoTargetKelas, setPromoTargetKelas] = useState('');
  const [promoBusy, setPromoBusy] = useState(false);

  // Forms
  const [newJenjang, setNewJenjang] = useState({ unit_id: 'UNIT-SD1-TB', nama: '', urutan: 1 });
  const [newLevel, setNewLevel] = useState({ unit_id: 'UNIT-SD1-TB', nama_level: 'Guru/Staff BU', grade: '1' });
  const [newKelas, setNewKelas] = useState({ unit_id: 'UNIT-SD1-TB', jenjang_id: '', nama_kelas: '', wali_kelas: '' });
  const [newSiswa, setNewSiswa] = useState({ nis: '', nisn: '', nama_lengkap: '', jenis_kelamin: 'L', unit_id: 'UNIT-SD1-TB', jenjang_id: '', kelas_id: '', tanggal_masuk: '2026-07-01', alamat: '' });
  const [newOrtu, setNewOrtu] = useState({ nama_lengkap: '', no_hp: '', whatsapp: '', email: '', pekerjaan: '', unit_ref_id: 'UNIT-SD1-TB', level_id: '', siswa_id: '', relasi: 'AYAH' });

  const canWrite = hasPerm(user, 'master:write');
  const canExcel = hasPerm(user, 'master:import_export');

  async function loadAll() {
    const qParams = new URLSearchParams();
    if (unitFilter !== 'ALL') qParams.set('unit_id', unitFilter);
    if (statusFilter !== 'ALL') qParams.set('status', statusFilter);
    if (search.trim()) qParams.set('q', search.trim());

    const [u, j, l, k, kAll, s, o, st, ta] = await Promise.all([
      apiFetch('/units'),
      apiFetch(`/jenjang${unitFilter !== 'ALL' ? `?unit_id=${unitFilter}` : ''}`),
      apiFetch(`/levels${unitFilter !== 'ALL' ? `?unit_id=${unitFilter}` : ''}`),
      apiFetch(`/kelas?tahun_ajaran_id=${tahunAjaranId}${unitFilter !== 'ALL' ? `&unit_id=${unitFilter}` : ''}`),
      apiFetch('/kelas'),
      apiFetch(`/siswa?${qParams.toString()}`),
      apiFetch('/orang-tua'),
      apiFetch('/settings'),
      apiFetch('/tahun-ajaran'),
    ]);
    setUnits(u);
    setJenjangs(j);
    setLevels(l);
    setKelasList(k);
    setAllKelasAllYears(kAll);
    setSiswaList(s);
    setOrtuList(o);
    setSettings(st);
    setYears(ta);
    if (hasPerm(user, 'users:manage', 'settings:manage')) {
      apiFetch('/users').then(setAllUsers).catch(() => {});
    }
  }

  useEffect(() => {
    loadAll().catch((e) => onNotify(e.message, true));
  }, [tahunAjaranId, unitFilter, statusFilter, search]);

  const siswaTable = useTableState(siswaList, 'nama_lengkap', 25);

  const promoCandidates = useMemo(
    () => siswaList.filter((s) => s.status === 'AKTIF' && (!promoSourceKelas || s.kelas_id === promoSourceKelas)),
    [siswaList, promoSourceKelas]
  );

  function triggerImport(entity: string) {
    setImportEntity(entity);
    setImportErrors([]);
    fileInputRef.current?.click();
  }

  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    fd.append('tahun_ajaran_id', tahunAjaranId);
    try {
      const res = await apiFetch(`/excel/import/${importEntity}`, { method: 'POST', body: fd });
      setImportErrors([]);
      onNotify(res.message);
      loadAll();
    } catch (err: any) {
      if (err.details?.errors) setImportErrors(err.details.errors);
      onNotify(err.message, true);
    }
  }

  function handleUnitLogoUpload(unitId: string, file?: File) {
    if (!file) return;
    if (file.size > 350 * 1024) {
      onNotify('Ukuran logo unit maksimal 350 KB (format PNG/JPG/WebP).', true);
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        await apiFetch(`/units/${unitId}`, { method: 'PUT', body: JSON.stringify({ logo_url: String(reader.result) }) });
        onNotify('Logo resmi unit berhasil diperbarui (otomatis tampil di Kuitansi F4).');
        loadAll();
        onRefreshUnits();
      } catch (err: any) {
        onNotify(err.message, true);
      }
    };
    reader.readAsDataURL(file);
  }

  async function saveProfil(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/settings', { method: 'PUT', body: JSON.stringify(settings) });
      onNotify('Profil yayasan, rekening bank, kategori pengeluaran & mode produksi berhasil disimpan.');
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function addJenjang(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/jenjang', { method: 'POST', body: JSON.stringify(newJenjang) });
      setNewJenjang({ ...newJenjang, nama: '' });
      onNotify('Jenjang berhasil ditambahkan.');
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function addLevel(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/levels', { method: 'POST', body: JSON.stringify(newLevel) });
      onNotify('Level orang tua berhasil disimpan.');
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function addKelas(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/kelas', { method: 'POST', body: JSON.stringify({ ...newKelas, tahun_ajaran_id: tahunAjaranId }) });
      setNewKelas({ ...newKelas, nama_kelas: '', wali_kelas: '' });
      onNotify('Kelas baru berhasil ditambahkan.');
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function addSiswa(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/siswa', { method: 'POST', body: JSON.stringify({ ...newSiswa, tahun_ajaran_id: tahunAjaranId }) });
      setNewSiswa({ ...newSiswa, nis: '', nisn: '', nama_lengkap: '' });
      onNotify('Data siswa berhasil disimpan.');
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function addOrtu(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/orang-tua', {
        method: 'POST',
        body: JSON.stringify({
          ...newOrtu,
          siswa_relations: newOrtu.siswa_id ? [{ siswa_id: newOrtu.siswa_id, relasi: newOrtu.relasi }] : [],
        }),
      });
      setNewOrtu({ ...newOrtu, nama_lengkap: '', no_hp: '', whatsapp: '', email: '' });
      onNotify('Data orang tua berhasil disimpan.');
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function openDetail(siswaId: string) {
    try {
      setStudentDetail(await apiFetch(`/siswa/${siswaId}/detail`));
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function submitClassTransfer(e: React.FormEvent) {
    e.preventDefault();
    if (!transferModal || !transferKelasId) return;
    const targetKelas = kelasList.find((k) => k.id === transferKelasId);
    try {
      await apiFetch(`/siswa/${transferModal.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          unit_id: targetKelas?.unit_id || transferModal.unit_id,
          jenjang_id: targetKelas?.jenjang_id || transferModal.jenjang_id,
          kelas_id: transferKelasId,
          tahun_ajaran_id: tahunAjaranId,
          catatan_pindah: 'Perpindahan kelas melalui modul Data Siswa',
        }),
      });
      onNotify(`Siswa ${transferModal.nama_lengkap} berhasil dipindahkan kelas tanpa menghapus riwayat sebelumnya.`);
      setTransferModal(null);
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function submitMassPromotion(e: React.FormEvent) {
    e.preventDefault();
    if (promoSelectedIds.length === 0) {
      onNotify('Pilih minimal 1 siswa untuk diproses.', true);
      return;
    }
    setPromoBusy(true);
    try {
      const res = await apiFetch('/siswa/promosi-massal', {
        method: 'POST',
        body: JSON.stringify({
          siswa_ids: promoSelectedIds,
          mode: promoMode,
          target_tahun_ajaran_id: promoTargetTa,
          target_kelas_id: promoTargetKelas,
        }),
      });
      onNotify(`${promoMode === 'ALUMNI' ? 'Kelulusan Alumni' : 'Kenaikan Kelas'} massal selesai untuk ${res.processed} siswa! Riwayat kelas & piutang terjaga.`);
      setPromoOpen(false);
      setPromoSelectedIds([]);
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    } finally {
      setPromoBusy(false);
    }
  }

  const ExcelToolbar = ({ entity }: { entity: string }) =>
    canExcel ? (
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => downloadWithAuth(`/excel/template/${entity}?tahun_ajaran_id=${tahunAjaranId}`)}
          className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 cursor-pointer"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" /> Template Excel
        </button>
        {canWrite && !isArchived && (
          <button
            type="button"
            onClick={() => triggerImport(entity)}
            className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-emerald-700 text-white hover:bg-emerald-800 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" /> Impor Batch
          </button>
        )}
        {['jenjang', 'level', 'siswa'].includes(entity) && (
          <button
            type="button"
            onClick={() => downloadWithAuth(`/excel/export/${entity}`)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Ekspor .xlsx
          </button>
        )}
      </div>
    ) : null;

  return (
    <div className="space-y-5">
      <input ref={fileInputRef} type="file" accept=".xlsx" className="hidden" onChange={handleFileSelected} />

      {/* Sub-module Pills */}
      <div className="flex flex-wrap gap-2 bg-white p-2.5 rounded-2xl border border-slate-200/80 shadow-xs">
        {SUBTABS.map((t) => {
          const Icon = t.icon;
          const active = sub === t.id;
          return (
            <button
              key={t.id}
              onClick={() => { setSub(t.id); setImportErrors([]); }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                active ? 'bg-emerald-800 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* Excel Validation Error Box */}
      {importErrors.length > 0 && (
        <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-800 space-y-1.5">
          <div className="font-bold">Validasi Impor Penuh Gagal ({importErrors.length} Kesalahan — Seluruh Impor Dibatalkan):</div>
          <ul className="list-disc pl-5 space-y-0.5">
            {importErrors.slice(0, 15).map((er, i) => (
              <li key={i}><strong>Baris {er.row}:</strong> {er.message}</li>
            ))}
          </ul>
        </div>
      )}

      {/* 1. PROFIL YAYASAN + REKENING BANK + KATEGORI PENGELUARAN + MODE PRODUKSI (PRD §6 & §38) */}
      {sub === 'yayasan' && settings && (
        <form onSubmit={saveProfil} className="space-y-5 max-w-4xl animate-page-enter">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-6 space-y-4">
            <h3 className="font-extrabold text-base text-slate-900">Profil Resmi &amp; Konfigurasi Yayasan (PRD §6 &amp; §38)</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="md:col-span-2">
                <label className="font-semibold text-slate-700 block mb-1">Nama Yayasan</label>
                <input value={settings.nama_yayasan || ''} onChange={(e) => setSettings({ ...settings, nama_yayasan: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div className="md:col-span-2">
                <label className="font-semibold text-slate-700 block mb-1">Alamat Lengkap</label>
                <input value={settings.alamat || ''} onChange={(e) => setSettings({ ...settings, alamat: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Telepon</label>
                <input value={settings.telepon || ''} onChange={(e) => setSettings({ ...settings, telepon: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Email Resmi</label>
                <input value={settings.email || ''} onChange={(e) => setSettings({ ...settings, email: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Format Nomor Kwitansi</label>
                <input value={settings.format_no_kwitansi || ''} onChange={(e) => setSettings({ ...settings, format_no_kwitansi: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Diskon Pelunasan Lunas 1 Tahun (%)</label>
                <input type="number" min={0} max={100} step="0.5" value={settings.diskon_pelunasan_persen ?? 5} onChange={(e) => setSettings({ ...settings, diskon_pelunasan_persen: Number(e.target.value) })} className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" />
                <p className="text-[10px] text-slate-400 mt-0.5">Berlaku untuk SPP, Uang Bangunan &amp; Daftar Ulang (tidak termasuk Uang Pangkal).</p>
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Diskon Pelunasan Lunas &gt; 1 Tahun (%)</label>
                <input type="number" min={0} max={100} step="0.5" value={settings.diskon_pelunasan_multi_tahun_persen ?? 10} onChange={(e) => setSettings({ ...settings, diskon_pelunasan_multi_tahun_persen: Number(e.target.value) })} className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" />
                <p className="text-[10px] text-slate-400 mt-0.5">Berlaku jika orang tua melunasi 2 tahun atau lebih sekaligus.</p>
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Pejabat Alternatif Persetujuan (PRD §22.4)</label>
                <select
                  value={settings.pejabat_alternatif_id || ''}
                  onChange={(e) => setSettings({ ...settings, pejabat_alternatif_id: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                >
                  <option value="">-- Pilih Pejabat Alternatif --</option>
                  {allUsers.filter((u) => ['SUPER_ADMIN', 'PIMPINAN_YAYASAN', 'KEPALA_BAGIAN_KEUANGAN'].includes(u.role_code)).map((u) => (
                    <option key={u.id} value={u.id}>{u.nama_lengkap} ({u.role_code})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Kop Kwitansi / Identitas Dokumen</label>
                <input value={settings.kop_kwitansi || ''} onChange={(e) => setSettings({ ...settings, kop_kwitansi: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
            </div>

            {/* Production Mode Toggle (Paket C) */}
            <label className="flex items-start gap-3 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={Number(settings.hide_demo_login ?? 0) === 1}
                onChange={(e) => setSettings({ ...settings, hide_demo_login: e.target.checked ? 1 : 0 })}
                className="mt-0.5 accent-emerald-700"
              />
              <div>
                <div className="font-extrabold text-emerald-950 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-700" /> Mode Produksi Resmi — Sembunyikan Panel &quot;Akun Uji Cepat&quot; di Halaman Login
                </div>
                <p className="text-emerald-800/80 mt-0.5">
                  Aktifkan opsi ini sebelum aplikasi dipakai operasional resmi agar daftar akun uji tidak lagi tampil di halaman login publik.
                </p>
              </div>
            </label>
          </div>

          {/* Bank Accounts Visual Editor (PRD §38.3) */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-6 space-y-3 text-xs">
            <h4 className="font-extrabold text-sm text-slate-900">Daftar Rekening Bank Tujuan Transfer (PRD §38)</h4>
            <div className="space-y-2">
              {(settings.bank_accounts || []).map((b: any, idx: number) => (
                <div key={idx} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div>
                    <strong className="text-slate-900">{b.bank}</strong> — <span className="font-mono-num font-bold text-emerald-800">{b.no_rek}</span>{' '}
                    <span className="text-slate-500">a.n. {b.atas_nama}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSettings({ ...settings, bank_accounts: settings.bank_accounts.filter((_: any, i: number) => i !== idx) })}
                    className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1">
              <input value={newBank.bank} onChange={(e) => setNewBank({ ...newBank, bank: e.target.value })} placeholder="Nama Bank (mis: BSI)" className="px-3 py-2 rounded-xl border border-slate-200" />
              <input value={newBank.no_rek} onChange={(e) => setNewBank({ ...newBank, no_rek: e.target.value })} placeholder="No. Rekening" className="px-3 py-2 rounded-xl border border-slate-200 font-mono-num" />
              <input value={newBank.atas_nama} onChange={(e) => setNewBank({ ...newBank, atas_nama: e.target.value })} placeholder="Atas Nama" className="px-3 py-2 rounded-xl border border-slate-200" />
              <button
                type="button"
                onClick={() => {
                  if (!newBank.bank || !newBank.no_rek) return;
                  setSettings({ ...settings, bank_accounts: [...(settings.bank_accounts || []), newBank] });
                  setNewBank({ bank: '', no_rek: '', atas_nama: 'Yayasan Keluarga Muslim' });
                }}
                className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-slate-900 text-white font-bold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Tambah Bank
              </button>
            </div>
          </div>

          {/* Expense Categories Visual Editor (PRD §38.4) */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-6 space-y-3 text-xs">
            <h4 className="font-extrabold text-sm text-slate-900">Daftar Kategori Pengeluaran Yayasan (PRD §38)</h4>
            <div className="flex flex-wrap gap-2">
              {(settings.expense_categories || []).map((cat: string, idx: number) => (
                <span key={idx} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 font-semibold text-slate-800">
                  {cat}
                  <button
                    type="button"
                    onClick={() => setSettings({ ...settings, expense_categories: settings.expense_categories.filter((_: any, i: number) => i !== idx) })}
                    className="text-slate-400 hover:text-rose-600 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex gap-2 max-w-md pt-1">
              <input value={newCategory} onChange={(e) => setNewCategory(e.target.value)} placeholder="Tambah kategori pengeluaran baru..." className="flex-1 px-3 py-2 rounded-xl border border-slate-200" />
              <button
                type="button"
                onClick={() => {
                  if (!newCategory.trim()) return;
                  setSettings({ ...settings, expense_categories: [...(settings.expense_categories || []), newCategory.trim()] });
                  setNewCategory('');
                }}
                className="px-3.5 py-2 rounded-xl bg-slate-900 text-white font-bold cursor-pointer"
              >
                Tambah
              </button>
            </div>
          </div>

          {hasPerm(user, 'settings:manage') && (
            <button type="submit" className="px-6 py-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold shadow-sm cursor-pointer">
              Simpan Seluruh Konfigurasi Yayasan
            </button>
          )}
        </form>
      )}

      {/* 2. UNIT SEKOLAH + UPLOAD LOGO PER UNIT */}
      {sub === 'unit' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-xs animate-page-enter">
          <div className="px-5 py-4 border-b border-slate-100">
            <h3 className="font-extrabold text-sm text-slate-900">Enam Unit Pendidikan Bustanul Ulum &amp; Logo Resmi Unit (PRD §7 &amp; §38)</h3>
            <p className="text-xs text-slate-500">Anda dapat mengunggah logo khusus masing-masing unit (PNG/JPG maks 350 KB) agar tampil otomatis di Kuitansi F4.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                <tr>
                  <th className="text-left px-4 py-3">Logo &amp; Kode</th>
                  <th className="text-left px-4 py-3">Nama Unit Pendidikan</th>
                  <th className="text-left px-4 py-3">Alamat &amp; Telepon</th>
                  <th className="text-center px-4 py-3">Status</th>
                  {canWrite && <th className="text-right px-4 py-3">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {units.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-lg border border-slate-200 bg-white p-1 flex items-center justify-center shrink-0">
                          <img src={u.logo_url || '/logo-bu.png'} alt={u.kode} className="w-full h-full object-contain" />
                        </div>
                        <span className="font-mono-num font-bold text-emerald-800">{u.kode}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-bold text-slate-900">{u.nama}</td>
                    <td className="px-4 py-3 text-slate-600">
                      <div>{u.alamat}</div>
                      <div className="font-mono-num text-[11px] text-slate-400">{u.telepon}</div>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${u.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                        {u.is_active ? 'AKTIF' : 'NONAKTIF'}
                      </span>
                    </td>
                    {canWrite && (
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-3">
                        <label className="inline-flex items-center gap-1 text-indigo-700 font-semibold hover:underline cursor-pointer">
                          <Upload className="w-3.5 h-3.5" /> Logo Unit
                          <input type="file" accept="image/*" className="hidden" onChange={(e) => handleUnitLogoUpload(u.id, e.target.files?.[0])} />
                        </label>
                        <button
                          onClick={async () => {
                            await apiFetch(`/units/${u.id}`, { method: 'PUT', body: JSON.stringify({ is_active: !u.is_active }) });
                            onNotify(`Status unit ${u.kode} diperbarui.`);
                            loadAll();
                            onRefreshUnits();
                          }}
                          className="text-emerald-700 font-semibold hover:underline cursor-pointer"
                        >
                          {u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. JENJANG PER UNIT */}
      {sub === 'jenjang' && (
        <div className="space-y-4 animate-page-enter">
          <div className="bg-white p-4 rounded-2xl border border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <select value={unitFilter} onChange={(e) => setUnitFilter(e.target.value)} className="text-xs font-semibold px-3 py-2 rounded-xl border border-slate-200 bg-slate-50">
                <option value="ALL">Semua Unit</option>
                {units.map((u) => <option key={u.id} value={u.id}>{u.kode} — {u.nama}</option>)}
              </select>
              <span className="text-xs text-slate-500">Total: <strong>{jenjangs.length}</strong> jenjang terisolasi per unit</span>
            </div>
            <ExcelToolbar entity="jenjang" />
          </div>

          {canWrite && (
            <form onSubmit={addJenjang} className="bg-white p-4 rounded-2xl border border-slate-200/80 flex flex-wrap items-end gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Unit</label>
                <select value={newJenjang.unit_id} onChange={(e) => setNewJenjang({ ...newJenjang, unit_id: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200">
                  {units.map((u) => <option key={u.id} value={u.id}>{u.kode} — {u.nama}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Nama Jenjang</label>
                <input value={newJenjang.nama} onChange={(e) => setNewJenjang({ ...newJenjang, nama: e.target.value })} required placeholder="A / 1 / 7" className="px-3 py-2 rounded-xl border border-slate-200 w-32" />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Urutan</label>
                <input type="number" value={newJenjang.urutan} onChange={(e) => setNewJenjang({ ...newJenjang, urutan: Number(e.target.value) })} className="px-3 py-2 rounded-xl border border-slate-200 w-20" />
              </div>
              <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 text-white font-bold cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> Tambah Jenjang
              </button>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <div className="overflow-x-auto max-h-[460px]">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[11px] sticky top-0">
                  <tr>
                    <th className="text-left px-4 py-2.5">ID Jenjang</th>
                    <th className="text-left px-4 py-2.5">Unit Sekolah</th>
                    <th className="text-left px-4 py-2.5">Jenjang</th>
                    <th className="text-center px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {jenjangs.map((j) => (
                    <tr key={j.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono-num text-slate-500">{j.id}</td>
                      <td className="px-4 py-2.5 font-semibold">{j.unit_kode} — {j.unit_nama}</td>
                      <td className="px-4 py-2.5 font-extrabold text-emerald-800">Jenjang {j.nama}</td>
                      <td className="px-4 py-2.5 text-center"><span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">AKTIF</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 4. LEVEL ORANG TUA PER UNIT */}
      {sub === 'level' && (
        <div className="space-y-4 animate-page-enter">
          <div className="bg-white p-4 rounded-2xl border border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <select value={unitFilter} onChange={(e) => setUnitFilter(e.target.value)} className="text-xs font-semibold px-3 py-2 rounded-xl border border-slate-200 bg-slate-50">
                <option value="ALL">Semua Unit (132 Kombinasi = 22/Unit)</option>
                {units.map((u) => <option key={u.id} value={u.id}>{u.kode} — {u.nama}</option>)}
              </select>
              <span className="text-xs text-slate-500">Menampilkan <strong>{levels.length}</strong> level</span>
            </div>
            <ExcelToolbar entity="level" />
          </div>

          {canWrite && (
            <form onSubmit={addLevel} className="bg-white p-4 rounded-2xl border border-slate-200/80 flex flex-wrap items-end gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Unit</label>
                <select value={newLevel.unit_id} onChange={(e) => setNewLevel({ ...newLevel, unit_id: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200">
                  {units.map((u) => <option key={u.id} value={u.id}>{u.kode}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Nama Level</label>
                <input
                  value={newLevel.nama_level}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewLevel({ ...newLevel, nama_level: val, grade: val.toLowerCase() === 'guru/staff bu' ? '1' : newLevel.grade === '1' ? 'A' : newLevel.grade });
                  }}
                  required
                  className="px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Grade (Guru/Staff BU = 1)</label>
                <select
                  value={newLevel.nama_level.toLowerCase() === 'guru/staff bu' ? '1' : newLevel.grade}
                  disabled={newLevel.nama_level.toLowerCase() === 'guru/staff bu'}
                  onChange={(e) => setNewLevel({ ...newLevel, grade: e.target.value })}
                  className="px-3 py-2 rounded-xl border border-slate-200 disabled:bg-slate-100"
                >
                  {newLevel.nama_level.toLowerCase() === 'guru/staff bu' ? <option value="1">1 (Otomatis)</option> : <><option value="A">A</option><option value="B">B</option><option value="C">C</option></>}
                </select>
              </div>
              <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 text-white font-bold cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> Tambah Level
              </button>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <div className="overflow-x-auto max-h-[460px]">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[11px] sticky top-0">
                  <tr>
                    <th className="text-left px-4 py-2.5">Unit</th>
                    <th className="text-left px-4 py-2.5">Nama Level Orang Tua</th>
                    <th className="text-center px-4 py-2.5">Grade</th>
                    <th className="text-left px-4 py-2.5">ID Level</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {levels.map((lv) => (
                    <tr key={lv.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-semibold">{lv.unit_kode} — {lv.unit_nama}</td>
                      <td className="px-4 py-2 font-bold text-slate-900">{lv.nama_level}</td>
                      <td className="px-4 py-2 text-center">
                        <span className={`px-2.5 py-0.5 rounded-full font-mono-num font-bold text-[11px] ${lv.grade === '1' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>Grade {lv.grade}</span>
                      </td>
                      <td className="px-4 py-2 font-mono-num text-slate-400">{lv.id}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 5. DATA KELAS */}
      {sub === 'kelas' && (
        <div className="space-y-4 animate-page-enter">
          <div className="bg-white p-4 rounded-2xl border border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
            <select value={unitFilter} onChange={(e) => setUnitFilter(e.target.value)} className="text-xs font-semibold px-3 py-2 rounded-xl border border-slate-200 bg-slate-50">
              <option value="ALL">Semua Unit</option>
              {units.map((u) => <option key={u.id} value={u.id}>{u.kode} — {u.nama}</option>)}
            </select>
            <ExcelToolbar entity="kelas" />
          </div>

          {canWrite && !isArchived && (
            <form onSubmit={addKelas} className="bg-white p-4 rounded-2xl border border-slate-200/80 flex flex-wrap items-end gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Unit</label>
                <select value={newKelas.unit_id} onChange={(e) => setNewKelas({ ...newKelas, unit_id: e.target.value, jenjang_id: '' })} className="px-3 py-2 rounded-xl border border-slate-200">
                  {units.map((u) => <option key={u.id} value={u.id}>{u.kode}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Jenjang</label>
                <select value={newKelas.jenjang_id} onChange={(e) => setNewKelas({ ...newKelas, jenjang_id: e.target.value })} required className="px-3 py-2 rounded-xl border border-slate-200">
                  <option value="">-- Pilih Jenjang --</option>
                  {jenjangs.filter((j) => j.unit_id === newKelas.unit_id).map((j) => <option key={j.id} value={j.id}>Jenjang {j.nama}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Nama Kelas</label>
                <input value={newKelas.nama_kelas} onChange={(e) => setNewKelas({ ...newKelas, nama_kelas: e.target.value })} required placeholder="mis: 1C" className="px-3 py-2 rounded-xl border border-slate-200 w-28" />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Wali Kelas</label>
                <input value={newKelas.wali_kelas} onChange={(e) => setNewKelas({ ...newKelas, wali_kelas: e.target.value })} placeholder="Nama Guru" className="px-3 py-2 rounded-xl border border-slate-200 w-48" />
              </div>
              <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 text-white font-bold cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> Tambah Kelas
              </button>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                <tr>
                  <th className="text-left px-4 py-2.5">Unit</th>
                  <th className="text-center px-4 py-2.5">Jenjang</th>
                  <th className="text-left px-4 py-2.5">Kelas</th>
                  <th className="text-left px-4 py-2.5">Wali Kelas</th>
                  <th className="text-center px-4 py-2.5">Siswa Aktif</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {kelasList.map((k) => (
                  <tr key={k.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-semibold">{k.unit_kode} — {k.unit_nama}</td>
                    <td className="px-4 py-2.5 text-center font-mono-num font-bold">{k.jenjang_nama}</td>
                    <td className="px-4 py-2.5 font-extrabold text-emerald-800">{k.nama_kelas}</td>
                    <td className="px-4 py-2.5 text-slate-600">{k.wali_kelas || '-'}</td>
                    <td className="px-4 py-2.5 text-center font-mono-num">{k.jumlah_siswa}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 6. DATA SISWA + PAGINATION + SORTING + WIZARD KENAIKAN KELAS / ALUMNI */}
      {sub === 'siswa' && (
        <div className="space-y-4 animate-page-enter">
          <div className="bg-white p-4 rounded-2xl border border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari nama / NIS..." className="pl-8 pr-3 py-2 text-xs rounded-xl border border-slate-200 w-48" />
              </div>
              <select value={unitFilter} onChange={(e) => setUnitFilter(e.target.value)} className="text-xs font-semibold px-3 py-2 rounded-xl border border-slate-200 bg-slate-50">
                <option value="ALL">Semua Unit</option>
                {units.map((u) => <option key={u.id} value={u.id}>{u.kode}</option>)}
              </select>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="text-xs font-semibold px-3 py-2 rounded-xl border border-slate-200 bg-slate-50">
                <option value="ALL">Semua Status</option>
                <option value="AKTIF">Aktif</option>
                <option value="ALUMNI">Alumni</option>
                <option value="PINDAH">Pindah</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canWrite && !isArchived && (
                <button
                  type="button"
                  onClick={() => { setPromoOpen(true); setPromoSelectedIds([]); }}
                  className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white cursor-pointer"
                >
                  <GraduationCap className="w-4 h-4" /> Kenaikan Kelas / Alumni Massal
                </button>
              )}
              <ExcelToolbar entity="siswa" />
            </div>
          </div>

          {canWrite && !isArchived && (
            <form onSubmit={addSiswa} className="bg-white p-4 rounded-2xl border border-slate-200/80 grid grid-cols-2 md:grid-cols-6 gap-2.5 text-xs items-end">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">NIS *</label>
                <input value={newSiswa.nis} onChange={(e) => setNewSiswa({ ...newSiswa, nis: e.target.value })} required className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div className="col-span-2">
                <label className="block font-semibold text-slate-600 mb-1">Nama Lengkap *</label>
                <input value={newSiswa.nama_lengkap} onChange={(e) => setNewSiswa({ ...newSiswa, nama_lengkap: e.target.value })} required className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Unit *</label>
                <select value={newSiswa.unit_id} onChange={(e) => setNewSiswa({ ...newSiswa, unit_id: e.target.value, jenjang_id: '', kelas_id: '' })} className="w-full px-3 py-2 rounded-xl border border-slate-200">
                  {units.map((u) => <option key={u.id} value={u.id}>{u.kode}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Jenjang *</label>
                <select value={newSiswa.jenjang_id} onChange={(e) => setNewSiswa({ ...newSiswa, jenjang_id: e.target.value })} required className="w-full px-3 py-2 rounded-xl border border-slate-200">
                  <option value="">Pilih</option>
                  {jenjangs.filter((j) => j.unit_id === newSiswa.unit_id).map((j) => <option key={j.id} value={j.id}>{j.nama}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Kelas</label>
                <select value={newSiswa.kelas_id} onChange={(e) => setNewSiswa({ ...newSiswa, kelas_id: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200">
                  <option value="">Pilih</option>
                  {kelasList.filter((k) => k.unit_id === newSiswa.unit_id).map((k) => <option key={k.id} value={k.id}>{k.nama_kelas}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Tgl Masuk</label>
                <input type="date" value={newSiswa.tanggal_masuk} onChange={(e) => setNewSiswa({ ...newSiswa, tanggal_masuk: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div className="col-span-2 md:col-span-5 flex justify-end">
                <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 text-white font-bold cursor-pointer">
                  <Plus className="w-3.5 h-3.5" /> Tambah Siswa
                </button>
              </div>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                  <tr>
                    <SortableTh label="NIS" sortKey="nis" activeKey={siswaTable.sortKey} dir={siswaTable.sortDir} onSort={siswaTable.toggleSort} />
                    <SortableTh label="Nama Siswa" sortKey="nama_lengkap" activeKey={siswaTable.sortKey} dir={siswaTable.sortDir} onSort={siswaTable.toggleSort} />
                    <SortableTh label="Unit / Jenjang / Kelas" sortKey="unit_kode" activeKey={siswaTable.sortKey} dir={siswaTable.sortDir} onSort={siswaTable.toggleSort} />
                    <SortableTh label="Status" sortKey="status" activeKey={siswaTable.sortKey} dir={siswaTable.sortDir} onSort={siswaTable.toggleSort} align="center" />
                    <SortableTh label="Tunggakan" sortKey="total_tunggakan" activeKey={siswaTable.sortKey} dir={siswaTable.sortDir} onSort={siswaTable.toggleSort} align="right" />
                    <th className="text-right px-4 py-2.5">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {siswaTable.paged.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono-num text-slate-600">{s.nis}</td>
                      <td className="px-4 py-2.5 font-bold text-slate-900">{s.nama_lengkap}</td>
                      <td className="px-4 py-2.5">
                        <span className="font-mono-num text-[11px] font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded mr-1.5">{s.unit_kode}</span>
                        Jenjang {s.jenjang_nama} • Kelas <strong>{s.nama_kelas || '-'}</strong>
                      </td>
                      <td className="px-4 py-2.5 text-center">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${s.status === 'AKTIF' ? 'bg-emerald-100 text-emerald-800' : 'bg-indigo-100 text-indigo-800'}`}>{s.status}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-bold text-amber-700">{formatRp(s.total_tunggakan)}</td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2">
                        <button onClick={() => openDetail(s.id)} className="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline cursor-pointer">
                          <Eye className="w-3.5 h-3.5" /> Detail
                        </button>
                        {canWrite && !isArchived && s.status === 'AKTIF' && (
                          <button onClick={() => { setTransferModal(s); setTransferKelasId(s.kelas_id || ''); }} className="inline-flex items-center gap-1 text-indigo-700 font-semibold hover:underline cursor-pointer">
                            <ArrowLeftRight className="w-3.5 h-3.5" /> Pindah Kelas
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={siswaTable.page}
              totalPages={siswaTable.totalPages}
              totalItems={siswaTable.totalItems}
              pageSize={siswaTable.pageSize}
              onPageChange={siswaTable.setPage}
              onPageSizeChange={siswaTable.setPageSize}
            />
          </div>
        </div>
      )}

      {/* 7. ORANG TUA / WALI */}
      {sub === 'ortu' && (
        <div className="space-y-4 animate-page-enter">
          <div className="bg-white p-4 rounded-2xl border border-slate-200/80 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">Relasi Many-to-Many (1 Orang Tua dapat terhubung ke beberapa anak — PRD §13)</span>
            <ExcelToolbar entity="orang_tua" />
          </div>

          {canWrite && (
            <form onSubmit={addOrtu} className="bg-white p-4 rounded-2xl border border-slate-200/80 grid grid-cols-2 md:grid-cols-5 gap-2.5 text-xs items-end">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Nama Wali *</label>
                <input value={newOrtu.nama_lengkap} onChange={(e) => setNewOrtu({ ...newOrtu, nama_lengkap: e.target.value })} required className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">No. HP / WA *</label>
                <input value={newOrtu.no_hp} onChange={(e) => setNewOrtu({ ...newOrtu, no_hp: e.target.value, whatsapp: e.target.value })} required placeholder="62812..." className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Unit Level</label>
                <select value={newOrtu.unit_ref_id} onChange={(e) => setNewOrtu({ ...newOrtu, unit_ref_id: e.target.value, level_id: '' })} className="w-full px-3 py-2 rounded-xl border border-slate-200">
                  {units.map((u) => <option key={u.id} value={u.id}>{u.kode}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Level &amp; Grade</label>
                <select value={newOrtu.level_id} onChange={(e) => setNewOrtu({ ...newOrtu, level_id: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200">
                  <option value="">Pilih Level</option>
                  {levels.filter((l) => l.unit_id === newOrtu.unit_ref_id).map((l) => <option key={l.id} value={l.id}>{l.nama_level} ({l.grade})</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Hubungkan Anak</label>
                <select value={newOrtu.siswa_id} onChange={(e) => setNewOrtu({ ...newOrtu, siswa_id: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200">
                  <option value="">Opsional</option>
                  {siswaList.map((s) => <option key={s.id} value={s.id}>{s.nis} — {s.nama_lengkap}</option>)}
                </select>
              </div>
              <div className="col-span-2 md:col-span-5 flex justify-end">
                <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 text-white font-bold cursor-pointer">
                  <Plus className="w-3.5 h-3.5" /> Simpan Orang Tua
                </button>
              </div>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                <tr>
                  <th className="text-left px-4 py-2.5">Nama Orang Tua / Wali</th>
                  <th className="text-left px-4 py-2.5">WhatsApp &amp; Email</th>
                  <th className="text-left px-4 py-2.5">Level Pekerjaan</th>
                  <th className="text-left px-4 py-2.5">Anak Terhubung</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ortuList.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <div className="font-bold text-slate-900">{o.nama_lengkap}</div>
                      <div className="text-[11px] text-slate-500">{o.pekerjaan || '-'}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-mono-num">{o.whatsapp}</div>
                      <div className="text-[11px] text-slate-500">{o.email || '-'}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="font-semibold text-emerald-800">{o.nama_level || '-'}</span>{' '}
                      {o.grade && <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">Grade {o.grade}</span>}
                      <div className="text-[10px] text-slate-500">{o.unit_kode}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap gap-1.5">
                        {o.anak.map((a: any) => (
                          <span key={a.id} className="px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px]">
                            <strong>{a.siswa_nama}</strong> ({a.unit_kode} • {a.siswa_status})
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Mass Promotion / Alumni Graduation Wizard Modal (Paket B) */}
      {promoOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop">
          <form onSubmit={submitMassPromotion} className="bg-white rounded-2xl max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl animate-modal-enter text-xs">
            <div className="px-5 py-4 bg-indigo-950 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <GraduationCap className="w-5 h-5 text-indigo-300" />
                <div>
                  <h3 className="font-extrabold text-sm">Wizard Kenaikan Kelas &amp; Kelulusan Alumni Massal</h3>
                  <p className="text-[11px] text-indigo-200">Riwayat kelas sebelumnya &amp; seluruh piutang lama siswa tetap terjaga utuh.</p>
                </div>
              </div>
              <button type="button" onClick={() => setPromoOpen(false)} className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">1. Filter Kelas Asal</label>
                  <select value={promoSourceKelas} onChange={(e) => { setPromoSourceKelas(e.target.value); setPromoSelectedIds([]); }} className="w-full px-3 py-2 rounded-xl border border-slate-200">
                    <option value="">Semua Kelas Aktif</option>
                    {kelasList.map((k) => <option key={k.id} value={k.id}>{k.unit_kode} — Kelas {k.nama_kelas} (Jenjang {k.jenjang_nama})</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">2. Aksi Promosi</label>
                  <select value={promoMode} onChange={(e) => setPromoMode(e.target.value as any)} className="w-full px-3 py-2 rounded-xl border border-slate-200 font-bold">
                    <option value="NAIK_KELAS">Naik ke Kelas Tujuan</option>
                    <option value="ALUMNI">Luluskan Menjadi ALUMNI</option>
                  </select>
                </div>
              </div>

              {promoMode === 'NAIK_KELAS' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-indigo-50/70 border border-indigo-200">
                  <div>
                    <label className="block font-semibold text-indigo-900 mb-1">Tahun Ajaran Tujuan</label>
                    <select value={promoTargetTa} onChange={(e) => { setPromoTargetTa(e.target.value); setPromoTargetKelas(''); }} className="w-full px-3 py-2 rounded-xl border border-indigo-200 bg-white">
                      {years.filter((y) => Number(y.is_archived) === 0).map((y) => <option key={y.id} value={y.id}>{y.nama}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-indigo-900 mb-1">Kelas Tujuan *</label>
                    <select value={promoTargetKelas} onChange={(e) => setPromoTargetKelas(e.target.value)} required className="w-full px-3 py-2 rounded-xl border border-indigo-200 bg-white">
                      <option value="">-- Pilih Kelas Tujuan --</option>
                      {allKelasAllYears.filter((k) => k.tahun_ajaran_id === promoTargetTa).map((k) => (
                        <option key={k.id} value={k.id}>{k.unit_kode} — Kelas {k.nama_kelas} (Jenjang {k.jenjang_nama})</option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-bold text-slate-700">3. Pilih Siswa ({promoSelectedIds.length} / {promoCandidates.length} terpilih)</span>
                  <button
                    type="button"
                    onClick={() => setPromoSelectedIds(promoSelectedIds.length === promoCandidates.length ? [] : promoCandidates.map((s) => s.id))}
                    className="text-emerald-700 font-bold hover:underline cursor-pointer"
                  >
                    {promoSelectedIds.length === promoCandidates.length ? 'Batal Pilih Semua' : 'Pilih Semua'}
                  </button>
                </div>
                <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {promoCandidates.map((s) => {
                    const checked = promoSelectedIds.includes(s.id);
                    return (
                      <label key={s.id} className="flex items-center justify-between px-3 py-2 hover:bg-slate-50 cursor-pointer">
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => setPromoSelectedIds((p) => (p.includes(s.id) ? p.filter((x) => x !== s.id) : [...p, s.id]))}
                            className="accent-indigo-700"
                          />
                          <strong>{s.nama_lengkap}</strong>
                          <span className="text-slate-400 font-mono-num">({s.nis})</span>
                        </span>
                        <span className="text-slate-500">{s.unit_kode} • Kelas {s.nama_kelas || '-'}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button type="button" onClick={() => setPromoOpen(false)} className="px-4 py-2 rounded-xl border border-slate-200 bg-white font-semibold cursor-pointer">Batal</button>
              <button type="submit" disabled={promoBusy || promoSelectedIds.length === 0} className="px-4 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white font-bold cursor-pointer disabled:opacity-50">
                {promoBusy ? 'Memproses...' : `Proses ${promoSelectedIds.length} Siswa`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Student Detail Modal */}
      {studentDetail && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop">
          <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl animate-modal-enter">
            <div className="px-5 py-4 bg-emerald-900 text-white flex items-center justify-between">
              <div>
                <h3 className="font-extrabold text-sm">{studentDetail.siswa.nama_lengkap}</h3>
                <p className="text-xs text-emerald-200">
                  NIS {studentDetail.siswa.nis} • {studentDetail.siswa.unit_nama} • Kelas {studentDetail.siswa.nama_kelas || '-'} • Saldo Tabungan: {formatRp(studentDetail.saldo_tabungan)}
                </p>
              </div>
              <button onClick={() => setStudentDetail(null)} className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div>
                <h4 className="font-bold text-slate-800 mb-2">Riwayat Penempatan &amp; Perpindahan Kelas (PRD §12.3)</h4>
                <div className="space-y-1.5">
                  {studentDetail.riwayat_kelas.map((rk: any) => (
                    <div key={rk.id} className="flex justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                      <span><strong>{rk.tahun_ajaran}</strong> — {rk.unit_nama} • Kelas <strong>{rk.nama_kelas}</strong></span>
                      <span className="text-slate-500">{formatDate(rk.tanggal_mulai)} s/d {rk.tanggal_berakhir ? formatDate(rk.tanggal_berakhir) : 'Sekarang'} ({rk.status})</span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h4 className="font-bold text-slate-800 mb-2">Daftar Tagihan ({studentDetail.tagihan.length})</h4>
                <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-xl">
                  <table className="w-full">
                    <thead className="bg-slate-50 sticky top-0">
                      <tr>
                        <th className="text-left px-3 py-2">TA</th>
                        <th className="text-left px-3 py-2">Tagihan</th>
                        <th className="text-right px-3 py-2">Tagihan</th>
                        <th className="text-right px-3 py-2">Sisa</th>
                        <th className="text-center px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {studentDetail.tagihan.map((t: any) => (
                        <tr key={t.id}>
                          <td className="px-3 py-1.5">{t.tahun_ajaran}</td>
                          <td className="px-3 py-1.5 font-medium">{t.periode_label}</td>
                          <td className="px-3 py-1.5 text-right font-mono-num">{formatRp(t.nominal_tagihan)}</td>
                          <td className="px-3 py-1.5 text-right font-mono-num font-bold text-amber-700">{formatRp(t.sisa_tagihan)}</td>
                          <td className="px-3 py-1.5 text-center">{t.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Class Transfer Modal */}
      {transferModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop">
          <form onSubmit={submitClassTransfer} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl animate-modal-enter">
            <h3 className="font-extrabold text-sm text-slate-900">Pindah Kelas Siswa (Riwayat Terjaga)</h3>
            <p className="text-xs text-slate-500">
              Memindahkan <strong>{transferModal.nama_lengkap}</strong> akan menutup keanggotaan kelas lama tanpa menghapus riwayat dan transaksi sebelumnya.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kelas Tujuan</label>
              <select value={transferKelasId} onChange={(e) => setTransferKelasId(e.target.value)} required className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200">
                <option value="">-- Pilih Kelas --</option>
                {kelasList.map((k) => <option key={k.id} value={k.id}>{k.unit_kode} — Kelas {k.nama_kelas} (Jenjang {k.jenjang_nama})</option>)}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setTransferModal(null)} className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold cursor-pointer">Simpan Perpindahan</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
