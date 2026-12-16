import React, { useEffect, useRef, useState } from 'react';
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
} from 'lucide-react';
import { apiFetch, AuthUser, downloadWithAuth, formatDate, formatRp, hasPerm } from '../lib/api';

interface Props {
  user: AuthUser;
  tahunAjaranId: string;
  isArchived: boolean;
  onNotify: (msg: string, isErr?: boolean) => void;
  onRefreshUnits: () => void;
}

const SUBTABS = [
  { id: 'yayasan', label: 'Profil Yayasan', icon: Landmark },
  { id: 'unit', label: 'Unit Sekolah (6)', icon: Building2 },
  { id: 'jenjang', label: 'Jenjang per Unit', icon: Layers },
  { id: 'level', label: 'Level Orang Tua', icon: Award },
  { id: 'kelas', label: 'Data Kelas', icon: BookOpen },
  { id: 'siswa', label: 'Data Siswa', icon: Users },
  { id: 'ortu', label: 'Orang Tua / Wali', icon: UserCheck },
] as const;

export const MasterDataPage: React.FC<Props> = ({ user, tahunAjaranId, isArchived, onNotify, onRefreshUnits }) => {
  const [sub, setSub] = useState<(typeof SUBTABS)[number]['id']>('unit');
  const [settings, setSettings] = useState<any>(null);
  const [units, setUnits] = useState<any[]>([]);
  const [jenjangs, setJenjangs] = useState<any[]>([]);
  const [levels, setLevels] = useState<any[]>([]);
  const [kelasList, setKelasList] = useState<any[]>([]);
  const [siswaList, setSiswaList] = useState<any[]>([]);
  const [ortuList, setOrtuList] = useState<any[]>([]);
  const [unitFilter, setUnitFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [importErrors, setImportErrors] = useState<Array<{ row: number; message: string }>>([]);
  const [studentDetail, setStudentDetail] = useState<any>(null);
  const [transferModal, setTransferModal] = useState<any>(null);
  const [transferKelasId, setTransferKelasId] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importEntity, setImportEntity] = useState<string>('jenjang');

  // Forms
  const [newJenjang, setNewJenjang] = useState({ unit_id: 'UNIT-SD1-TB', nama: '', urutan: 1 });
  const [newLevel, setNewLevel] = useState({ unit_id: 'UNIT-SD1-TB', nama_level: 'Guru/Staff BU', grade: '1' });
  const [newKelas, setNewKelas] = useState({ unit_id: 'UNIT-SD1-TB', jenjang_id: '', nama_kelas: '', wali_kelas: '' });
  const [newSiswa, setNewSiswa] = useState({ nis: '', nisn: '', nama_lengkap: '', jenis_kelamin: 'L', unit_id: 'UNIT-SD1-TB', jenjang_id: '', kelas_id: '', tanggal_masuk: '2026-07-01', alamat: '' });
  const [newOrtu, setNewOrtu] = useState({ nama_lengkap: '', no_hp: '', whatsapp: '', email: '', pekerjaan: '', unit_ref_id: 'UNIT-SD1-TB', level_id: '', siswa_id: '', relasi: 'AYAH' });

  const canWrite = hasPerm(user, 'master:write');
  const canExcel = hasPerm(user, 'master:import_export');

  async function loadAll() {
    const [u, j, l, k, s, o, st] = await Promise.all([
      apiFetch('/units'),
      apiFetch(`/jenjang${unitFilter !== 'ALL' ? `?unit_id=${unitFilter}` : ''}`),
      apiFetch(`/levels${unitFilter !== 'ALL' ? `?unit_id=${unitFilter}` : ''}`),
      apiFetch(`/kelas?tahun_ajaran_id=${tahunAjaranId}${unitFilter !== 'ALL' ? `&unit_id=${unitFilter}` : ''}`),
      apiFetch(`/siswa?${new URLSearchParams({ ...(unitFilter !== 'ALL' ? { unit_id: unitFilter } : {}), ...(search ? { q: search } : {}) })}`),
      apiFetch('/orang-tua'),
      apiFetch('/settings'),
    ]);
    setUnits(u);
    setJenjangs(j);
    setLevels(l);
    setKelasList(k);
    setSiswaList(s);
    setOrtuList(o);
    setSettings(st);
  }

  useEffect(() => {
    loadAll().catch((e) => onNotify(e.message, true));
  }, [tahunAjaranId, unitFilter, search]);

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

  async function saveProfil(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/settings', { method: 'PUT', body: JSON.stringify(settings) });
      onNotify('Profil yayasan berhasil diperbarui.');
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

  const ExcelToolbar = ({ entity }: { entity: string }) =>
    canExcel ? (
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => downloadWithAuth(`/excel/template/${entity}?tahun_ajaran_id=${tahunAjaranId}`)}
          className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 cursor-pointer"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" /> Unduh Template Excel (PRD §10)
        </button>
        {canWrite && !isArchived && (
          <button
            type="button"
            onClick={() => triggerImport(entity)}
            className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-emerald-700 text-white hover:bg-emerald-800 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" /> Impor Batch Excel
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

      {/* Excel Validation Error Box (PRD §10.4) */}
      {importErrors.length > 0 && (
        <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-800 space-y-1.5">
          <div className="font-bold">Validasi Impor Penuh Gagal ({importErrors.length} Kesalahan — Seluruh Impor Dibatalkan):</div>
          <ul className="list-disc pl-5 space-y-0.5">
            {importErrors.slice(0, 15).map((er, i) => (
              <li key={i}>
                <strong>Baris {er.row}:</strong> {er.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 1. PROFIL YAYASAN */}
      {sub === 'yayasan' && settings && (
        <form onSubmit={saveProfil} className="bg-white rounded-2xl border border-slate-200/80 p-6 space-y-4 max-w-3xl">
          <h3 className="font-extrabold text-base text-slate-900">Profil Resmi Yayasan Keluarga Muslim (PRD §6)</h3>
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
              <label className="font-semibold text-slate-700 block mb-1">Format Nomor Kwitansi (PRD §23.1)</label>
              <input value={settings.format_no_kwitansi || ''} onChange={(e) => setSettings({ ...settings, format_no_kwitansi: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" />
            </div>
            <div>
              <label className="font-semibold text-slate-700 block mb-1">Diskon Pelunasan Tahunan (%)</label>
              <input type="number" value={settings.diskon_pelunasan_persen ?? 5} onChange={(e) => setSettings({ ...settings, diskon_pelunasan_persen: Number(e.target.value) })} className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono" />
            </div>
            <div className="md:col-span-2">
              <label className="font-semibold text-slate-700 block mb-1">Kop Kwitansi / Identitas Dokumen</label>
              <input value={settings.kop_kwitansi || ''} onChange={(e) => setSettings({ ...settings, kop_kwitansi: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
            </div>
          </div>
          {hasPerm(user, 'settings:manage') && (
            <button type="submit" className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer">
              Simpan Perubahan Profil Yayasan
            </button>
          )}
        </form>
      )}

      {/* 2. UNIT SEKOLAH */}
      {sub === 'unit' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-xs">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h3 className="font-extrabold text-sm text-slate-900">Enam Unit Pendidikan Bustanul Ulum (PRD §7)</h3>
              <p className="text-xs text-slate-500">Unit yang sudah memiliki transaksi tidak dapat dihapus permanen (hanya dinonaktifkan).</p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                <tr>
                  <th className="text-left px-4 py-3">Kode</th>
                  <th className="text-left px-4 py-3">Nama Unit Pendidikan</th>
                  <th className="text-left px-4 py-3">Alamat</th>
                  <th className="text-left px-4 py-3">Telepon</th>
                  <th className="text-center px-4 py-3">Status</th>
                  {canWrite && <th className="text-right px-4 py-3">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {units.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono-num font-bold text-emerald-800">{u.kode}</td>
                    <td className="px-4 py-3 font-bold text-slate-900">{u.nama}</td>
                    <td className="px-4 py-3 text-slate-600">{u.alamat}</td>
                    <td className="px-4 py-3 font-mono-num text-slate-600">{u.telepon}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${u.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                        {u.is_active ? 'AKTIF' : 'NONAKTIF'}
                      </span>
                    </td>
                    {canWrite && (
                      <td className="px-4 py-3 text-right">
                        <button
                          onClick={async () => {
                            await apiFetch(`/units/${u.id}`, { method: 'PUT', body: JSON.stringify({ is_active: !u.is_active }) });
                            onNotify(`Status unit ${u.kode} diperbarui.`);
                            loadAll();
                            onRefreshUnits();
                          }}
                          className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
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
        <div className="space-y-4">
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
                      <td className="px-4 py-2.5 text-center">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">AKTIF</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 4. LEVEL ORANG TUA PER UNIT (PRD §9) */}
      {sub === 'level' && (
        <div className="space-y-4">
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
                  {newLevel.nama_level.toLowerCase() === 'guru/staff bu' ? (
                    <option value="1">1 (Otomatis)</option>
                  ) : (
                    <>
                      <option value="A">A</option>
                      <option value="B">B</option>
                      <option value="C">C</option>
                    </>
                  )}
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
                        <span className={`px-2.5 py-0.5 rounded-full font-mono-num font-bold text-[11px] ${lv.grade === '1' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
                          Grade {lv.grade}
                        </span>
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
        <div className="space-y-4">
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
                <label className="block font-semibold text-slate-600 mb-1">Jenjang (Sesuai Unit)</label>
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

      {/* 6. DATA SISWA */}
      {sub === 'siswa' && (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-2xl border border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari nama / NIS..."
                  className="pl-8 pr-3 py-2 text-xs rounded-xl border border-slate-200 w-52"
                />
              </div>
              <select value={unitFilter} onChange={(e) => setUnitFilter(e.target.value)} className="text-xs font-semibold px-3 py-2 rounded-xl border border-slate-200 bg-slate-50">
                <option value="ALL">Semua Unit</option>
                {units.map((u) => <option key={u.id} value={u.id}>{u.kode}</option>)}
              </select>
            </div>
            <ExcelToolbar entity="siswa" />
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

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                  <tr>
                    <th className="text-left px-4 py-2.5">NIS</th>
                    <th className="text-left px-4 py-2.5">Nama Siswa</th>
                    <th className="text-left px-4 py-2.5">Unit / Jenjang / Kelas</th>
                    <th className="text-center px-4 py-2.5">Status</th>
                    <th className="text-right px-4 py-2.5">Tunggakan</th>
                    <th className="text-right px-4 py-2.5">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {siswaList.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono-num text-slate-600">{s.nis}</td>
                      <td className="px-4 py-2.5 font-bold text-slate-900">{s.nama_lengkap}</td>
                      <td className="px-4 py-2.5">
                        <span className="font-mono-num text-[11px] font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded mr-1.5">{s.unit_kode}</span>
                        Jenjang {s.jenjang_nama} • Kelas <strong>{s.nama_kelas || '-'}</strong>
                      </td>
                      <td className="px-4 py-2.5 text-center">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${s.status === 'AKTIF' ? 'bg-emerald-100 text-emerald-800' : 'bg-indigo-100 text-indigo-800'}`}>
                          {s.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-bold text-amber-700">{formatRp(s.total_tunggakan)}</td>
                      <td className="px-4 py-2.5 text-right space-x-2">
                        <button onClick={() => openDetail(s.id)} className="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline cursor-pointer">
                          <Eye className="w-3.5 h-3.5" /> Detail
                        </button>
                        {canWrite && !isArchived && s.status === 'AKTIF' && (
                          <button
                            onClick={() => { setTransferModal(s); setTransferKelasId(s.kelas_id || ''); }}
                            className="inline-flex items-center gap-1 text-indigo-700 font-semibold hover:underline cursor-pointer"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5" /> Pindah Kelas
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 7. ORANG TUA / WALI */}
      {sub === 'ortu' && (
        <div className="space-y-4">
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
                  {levels.filter((l) => l.unit_id === newOrtu.unit_ref_id).map((l) => (
                    <option key={l.id} value={l.id}>{l.nama_level} ({l.grade})</option>
                  ))}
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

      {/* Student Detail Modal (Riwayat Kelas & Keuangan) */}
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
                {kelasList.map((k) => (
                  <option key={k.id} value={k.id}>{k.unit_kode} — Kelas {k.nama_kelas} (Jenjang {k.jenjang_nama})</option>
                ))}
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
