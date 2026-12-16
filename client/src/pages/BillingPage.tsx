import React, { useEffect, useMemo, useState } from 'react';
import {
  Tags,
  Percent,
  ReceiptText,
  Calculator,
  History,
  Plus,
  FileSpreadsheet,
  Layers,
  Pencil,
  Trash2,
  ListChecks,
  CheckSquare,
  Sparkles,
  X,
} from 'lucide-react';
import { apiFetch, AuthUser, downloadWithAuth, formatDate, formatRp, hasPerm } from '../lib/api';
import { RupiahInput, SortableTh, StudentCombobox, TablePagination, useTableState } from '../components/UiKit';

interface Props {
  user: AuthUser;
  tahunAjaranId: string;
  isArchived: boolean;
  onNotify: (msg: string, isErr?: boolean) => void;
}

export const BillingPage: React.FC<Props> = ({ user, tahunAjaranId, isArchived, onNotify }) => {
  const [sub, setSub] = useState<'tagihan' | 'paket' | 'jenis' | 'tarif' | 'potongan'>('tagihan');
  const [tarifs, setTarifs] = useState<any[]>([]);
  const [potongans, setPotongans] = useState<any[]>([]);
  const [tagihans, setTagihans] = useState<any[]>([]);
  const [siswaList, setSiswaList] = useState<any[]>([]);
  const [units, setUnits] = useState<any[]>([]);
  const [kelasList, setKelasList] = useState<any[]>([]);
  const [jenjangList, setJenjangList] = useState<any[]>([]);
  const [levelList, setLevelList] = useState<any[]>([]);
  const [jenisList, setJenisList] = useState<any[]>([]);
  const [paketList, setPaketList] = useState<any[]>([]);
  const [settings, setSettings] = useState<any>(null);
  const [riwayatTarif, setRiwayatTarif] = useState<any[] | null>(null);

  const [billSearch, setBillSearch] = useState('');
  const [billStatus, setBillStatus] = useState('ALL');
  const [billUnitFilter, setBillUnitFilter] = useState('ALL');

  // Edit Tarif Modal
  const [editTarifModal, setEditTarifModal] = useState<any>(null);
  const [editTarifForm, setEditTarifForm] = useState({ nominal: 0, tanggal_efektif: '2027-01-01', alasan: '' });
  const [addTarifModal, setAddTarifModal] = useState(false);
  const [addTarifForm, setAddTarifForm] = useState({
    unit_id: '',
    jenjang_id: '',
    level_id: '',
    jenis_pembayaran_id: 'JP-DU',
    nominal: 600000,
    tanggal_efektif: '2026-07-01',
  });

  // Edit Tagihan Modal
  const [editBillModal, setEditBillModal] = useState<any>(null);
  const [editBillForm, setEditBillForm] = useState({
    jenis_pembayaran_id: '',
    periode_label: '',
    jatuh_tempo: '',
    nominal_awal: 0,
    nominal_potongan: 0,
    catatan: '',
    alasan_edit: '',
  });

  // Generate Tagihan Wajib (Kelas A/1/7 vs Kelas B/2-6/8-9)
  const [wajibMode, setWajibMode] = useState<'MASSAL' | 'INDIVIDU'>('MASSAL');
  const [wajibForm, setWajibForm] = useState({
    unit_id: 'ALL',
    kelas_id: 'ALL',
    siswa_id: '',
    bulan_mulai: '2026-07',
    bulan_selesai: '2027-06',
  });
  const [wajibBusy, setWajibBusy] = useState(false);

  // Assign Tagihan Tambahan ke Siswa Terpilih (Kelas Khusus, Study Tour, dll.)
  const [extraForm, setExtraForm] = useState({
    unit_filter: 'ALL',
    kelas_filter: 'ALL',
    siswa_search: '',
    jenis_pembayaran_id: '',
    periode_label: '',
    nominal_awal: 0,
    jatuh_tempo: new Date().toISOString().slice(0, 10),
    catatan: '',
  });
  const [selectedExtraStudents, setSelectedExtraStudents] = useState<string[]>([]);
  const [extraBusy, setExtraBusy] = useState(false);

  // Master Jenis Pembayaran Form (Per Unit / Yayasan)
  const [jenisForm, setJenisForm] = useState({
    kode: '',
    nama: '',
    sifat: 'SEKALI',
    unit_id: 'ALL',
    eligible_potongan_khusus: true,
  });
  const [editJenisModal, setEditJenisModal] = useState<any>(null);

  // Potongan Form
  const [potForm, setPotForm] = useState({
    siswa_id: '',
    kategori: 'YATIM',
    tipe_potongan: 'PERSEN',
    nilai_potongan: 50,
    berlaku_spp: true,
    berlaku_bangunan: true,
    alasan: '',
  });

  // Paket Termin 1-6 (Akumulasi Murni)
  const [paketForm, setPaketForm] = useState({
    siswa_id: '',
    jumlah_cicilan: 3,
    jumlah_tahun: 1,
    apply_diskon_pelunasan: true,
    tanggal_mulai_cicilan: '2026-07-10',
    extra_tagihan_ids: [] as string[],
  });
  const [paketResult, setPaketResult] = useState<any>(null);
  const [paketBusy, setPaketBusy] = useState(false);

  async function loadAll() {
    const [tf, pt, tg, sw, un, kl, jp, pk, st, jn, lv] = await Promise.all([
      apiFetch(`/tarif?tahun_ajaran_id=${tahunAjaranId}`),
      apiFetch(`/potongan?tahun_ajaran_id=${tahunAjaranId}`),
      apiFetch(`/tagihan?tahun_ajaran_id=${tahunAjaranId}`),
      apiFetch('/siswa'),
      apiFetch('/units'),
      apiFetch(`/kelas?tahun_ajaran_id=${tahunAjaranId}`),
      apiFetch('/jenis-pembayaran?include_inactive=1'),
      apiFetch(`/paket-cicilan?tahun_ajaran_id=${tahunAjaranId}`),
      apiFetch('/settings'),
      apiFetch('/jenjang'),
      apiFetch('/levels'),
    ]);
    setTarifs(tf);
    setPotongans(pt);
    setTagihans(tg);
    setSiswaList(sw);
    setUnits(un);
    setKelasList(kl);
    setJenisList(jp);
    setPaketList(pk);
    setSettings(st);
    setJenjangList(jn);
    setLevelList(lv);
  }

  useEffect(() => {
    loadAll().catch((e) => onNotify(e.message, true));
  }, [tahunAjaranId]);

  const activeJenisList = useMemo(() => jenisList.filter((j) => Number(j.is_active) === 1), [jenisList]);

  const filteredBills = useMemo(() => {
    const q = billSearch.trim().toLowerCase();
    return tagihans.filter((t) => {
      if (billStatus !== 'ALL' && t.status !== billStatus) return false;
      if (billUnitFilter !== 'ALL' && t.unit_id !== billUnitFilter) return false;
      if (!q) return true;
      return (
        String(t.siswa_nama).toLowerCase().includes(q) ||
        String(t.nis).toLowerCase().includes(q) ||
        String(t.periode_label).toLowerCase().includes(q) ||
        String(t.jenis_nama).toLowerCase().includes(q) ||
        String(t.unit_kode).toLowerCase().includes(q)
      );
    });
  }, [tagihans, billSearch, billStatus, billUnitFilter]);

  const billTable = useTableState(filteredBills, 'jatuh_tempo', 25);

  // Filtered students for extra bill assignment
  const filteredExtraStudents = useMemo(() => {
    const q = extraForm.siswa_search.trim().toLowerCase();
    return siswaList.filter((s) => {
      if (s.status !== 'AKTIF') return false;
      if (extraForm.unit_filter !== 'ALL' && s.unit_id !== extraForm.unit_filter) return false;
      if (extraForm.kelas_filter !== 'ALL' && s.kelas_id !== extraForm.kelas_filter) return false;
      if (!q) return true;
      return (
        String(s.nama_lengkap).toLowerCase().includes(q) ||
        String(s.nis).toLowerCase().includes(q) ||
        String(s.nama_kelas || '').toLowerCase().includes(q)
      );
    });
  }, [siswaList, extraForm.unit_filter, extraForm.kelas_filter, extraForm.siswa_search]);

  // Available payment types for extra assignment (filtered by selected unit if chosen)
  const extraJenisOptions = useMemo(() => {
    return activeJenisList.filter((j) => {
      if (extraForm.unit_filter === 'ALL') return true;
      return !j.unit_id || j.unit_id === extraForm.unit_filter;
    });
  }, [activeJenisList, extraForm.unit_filter]);

  // Selected student's unpaid bills for Termin 1-6 accumulation preview
  const paketStudentBills = useMemo(() => {
    if (!paketForm.siswa_id) return { mandatory: [] as any[], optional: [] as any[] };
    const unpaid = tagihans.filter(
      (t) => t.siswa_id === paketForm.siswa_id && Number(t.sisa_tagihan) > 0 && t.status !== 'DIBATALKAN'
    );
    const mandatoryCodes = new Set(['SPP', 'UANG_PANGKAL', 'UANG_BANGUNAN', 'DAFTAR_ULANG']);
    return {
      mandatory: unpaid.filter((b) => mandatoryCodes.has(b.jenis_kode)),
      optional: unpaid.filter((b) => !mandatoryCodes.has(b.jenis_kode)),
    };
  }, [tagihans, paketForm.siswa_id]);

  // Group active packages by paket_id
  const groupedPackages = useMemo(() => {
    const map = new Map<string, any>();
    for (const r of paketList) {
      if (!map.has(r.paket_id)) {
        map.set(r.paket_id, {
          paket_id: r.paket_id,
          siswa_id: r.siswa_id,
          siswa_nama: r.siswa_nama,
          nis: r.nis,
          unit_kode: r.unit_kode,
          nama_kelas: r.nama_kelas,
          total_termin: r.total_termin,
          jumlah_tahun: r.jumlah_tahun || 1,
          diskon_pelunasan: Number(r.diskon_pelunasan || 0),
          catatan: r.catatan,
          total_nominal: 0,
          total_terbayar: 0,
          total_sisa: 0,
          termins: [] as any[],
        });
      }
      const g = map.get(r.paket_id)!;
      g.total_nominal += Number(r.nominal || 0);
      g.total_terbayar += Number(r.terbayar || 0);
      g.total_sisa += Number(r.sisa || 0);
      if (Number(r.diskon_pelunasan || 0) > g.diskon_pelunasan) {
        g.diskon_pelunasan = Number(r.diskon_pelunasan || 0);
      }
      g.termins.push(r);
    }
    return Array.from(map.values());
  }, [paketList]);

  const disc1YrPct = Number(settings?.diskon_pelunasan_persen ?? 5);
  const discMultiYrPct = Number(settings?.diskon_pelunasan_multi_tahun_persen ?? 10);

  async function submitGenerateWajib(e: React.FormEvent) {
    e.preventDefault();
    if (wajibMode === 'INDIVIDU' && !wajibForm.siswa_id) {
      onNotify('Pilih siswa terlebih dahulu.', true);
      return;
    }
    setWajibBusy(true);
    try {
      const payload =
        wajibMode === 'INDIVIDU'
          ? {
              tahun_ajaran_id: tahunAjaranId,
              siswa_id: wajibForm.siswa_id,
              bulan_mulai: wajibForm.bulan_mulai,
              bulan_selesai: wajibForm.bulan_selesai,
            }
          : {
              tahun_ajaran_id: tahunAjaranId,
              unit_id: wajibForm.unit_id,
              kelas_id: wajibForm.kelas_id,
              bulan_mulai: wajibForm.bulan_mulai,
              bulan_selesai: wajibForm.bulan_selesai,
            };
      const res = await apiFetch('/tagihan/generate-wajib', { method: 'POST', body: JSON.stringify(payload) });
      onNotify(
        `Tagihan wajib selesai diterbitkan! Dipindai ${res.students_scanned} siswa, diterbitkan ${res.created_count} tagihan baru untuk ${res.students_billed} siswa (tanpa duplikasi).`
      );
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    } finally {
      setWajibBusy(false);
    }
  }

  async function submitAssignExtra(e: React.FormEvent) {
    e.preventDefault();
    if (!extraForm.jenis_pembayaran_id || !extraForm.periode_label || extraForm.nominal_awal <= 0 || selectedExtraStudents.length === 0) {
      onNotify('Lengkapi jenis pembayaran, label, nominal, dan pilih minimal 1 siswa.', true);
      return;
    }
    setExtraBusy(true);
    try {
      const res = await apiFetch('/tagihan/assign-batch', {
        method: 'POST',
        body: JSON.stringify({
          tahun_ajaran_id: tahunAjaranId,
          jenis_pembayaran_id: extraForm.jenis_pembayaran_id,
          periode_label: extraForm.periode_label,
          nominal_awal: extraForm.nominal_awal,
          jatuh_tempo: extraForm.jatuh_tempo,
          catatan: extraForm.catatan,
          siswa_ids: selectedExtraStudents,
        }),
      });
      onNotify(`Berhasil membebankan tagihan tambahan kepada ${res.created_count} siswa terpilih.`);
      setSelectedExtraStudents([]);
      setExtraForm({ ...extraForm, periode_label: '', nominal_awal: 0, catatan: '' });
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    } finally {
      setExtraBusy(false);
    }
  }

  async function submitEditBill(e: React.FormEvent) {
    e.preventDefault();
    if (!editBillModal) return;
    try {
      await apiFetch(`/tagihan/${editBillModal.id}`, {
        method: 'PUT',
        body: JSON.stringify(editBillForm),
      });
      onNotify('Tagihan siswa berhasil diperbarui dan dicatat di Audit Log.');
      setEditBillModal(null);
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function handleDeleteBill(t: any) {
    if (!confirm(`Hapus tagihan "${t.periode_label}" (${formatRp(t.nominal_tagihan)}) milik ${t.siswa_nama}?`)) return;
    try {
      await apiFetch(`/tagihan/${t.id}`, { method: 'DELETE' });
      onNotify('Tagihan yang belum dibayar berhasil dihapus.');
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function submitGeneratePaket(e: React.FormEvent) {
    e.preventDefault();
    if (!paketForm.siswa_id) return;
    setPaketBusy(true);
    try {
      const res = await apiFetch('/tagihan/generate-paket', {
        method: 'POST',
        body: JSON.stringify({
          tahun_ajaran_id: tahunAjaranId,
          siswa_id: paketForm.siswa_id,
          jumlah_cicilan: paketForm.jumlah_cicilan,
          jumlah_tahun: paketForm.jumlah_cicilan === 1 ? paketForm.jumlah_tahun : 1,
          apply_diskon_pelunasan: paketForm.jumlah_cicilan === 1 && paketForm.apply_diskon_pelunasan,
          tanggal_mulai_cicilan: paketForm.tanggal_mulai_cicilan,
          extra_tagihan_ids: paketForm.extra_tagihan_ids,
          auto_generate_mandatory: true,
        }),
      });
      setPaketResult(res);
      onNotify(
        `Paket Termin ${res.termin}x (${res.paket_id}) berhasil mengakumulasi ${res.component_count} tagihan (tanpa duplikasi)!`
      );
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    } finally {
      setPaketBusy(false);
    }
  }

  async function handleCancelPaket(paketId: string) {
    if (!confirm(`Batalkan skema termin ${paketId}? Tagihan komponen siswa tetap utuh dan dapat dibayar per item.`)) return;
    try {
      await apiFetch(`/paket-cicilan/${paketId}`, { method: 'DELETE' });
      onNotify(`Skema termin ${paketId} dibatalkan.`);
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function submitCreateJenis(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/jenis-pembayaran', {
        method: 'POST',
        body: JSON.stringify({
          ...jenisForm,
          unit_id: jenisForm.unit_id === 'ALL' ? null : jenisForm.unit_id,
        }),
      });
      onNotify(`Jenis pembayaran "${jenisForm.nama}" berhasil ditambahkan!`);
      setJenisForm({ kode: '', nama: '', sifat: 'SEKALI', unit_id: 'ALL', eligible_potongan_khusus: true });
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function submitEditJenis(e: React.FormEvent) {
    e.preventDefault();
    if (!editJenisModal) return;
    try {
      await apiFetch(`/jenis-pembayaran/${editJenisModal.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          nama: editJenisModal.nama,
          sifat: editJenisModal.sifat,
          unit_id: editJenisModal.unit_id === 'ALL' || !editJenisModal.unit_id ? null : editJenisModal.unit_id,
          eligible_potongan_khusus: Number(editJenisModal.eligible_potongan_khusus) === 1,
          is_active: Number(editJenisModal.is_active) === 1,
        }),
      });
      onNotify('Jenis pembayaran diperbarui.');
      setEditJenisModal(null);
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function handleDeleteJenis(jp: any) {
    if (!confirm(`Hapus / nonaktifkan jenis pembayaran "${jp.nama}"?`)) return;
    try {
      const res = await apiFetch(`/jenis-pembayaran/${jp.id}`, { method: 'DELETE' });
      onNotify(res.deactivated ? 'Jenis pembayaran dinonaktifkan karena sudah memiliki data tarif/tagihan.' : 'Jenis pembayaran dihapus.');
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function submitEditTarif(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/tarif/${editTarifModal.id}`, { method: 'PUT', body: JSON.stringify(editTarifForm) });
      onNotify('Tarif diperbarui & dicatat di Riwayat Tarif (tagihan lama tidak berubah otomatis).');
      setEditTarifModal(null);
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function submitAddTarif(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/tarif', {
        method: 'POST',
        body: JSON.stringify({ ...addTarifForm, tahun_ajaran_id: tahunAjaranId }),
      });
      onNotify('Tarif baru berhasil ditambahkan ke matriks tarif.');
      setAddTarifModal(false);
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function submitPotongan(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/potongan', { method: 'POST', body: JSON.stringify({ ...potForm, tahun_ajaran_id: tahunAjaranId }) });
      setPotForm({ ...potForm, alasan: '' });
      onNotify('Potongan/keringanan berhasil disimpan.');
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  const canEditBill = (hasPerm(user, 'tagihan:edit') || hasPerm(user, 'tagihan:write')) && !isArchived;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2 bg-white p-2.5 rounded-2xl border border-slate-200/80 shadow-xs">
        {[
          { id: 'tagihan', label: 'Tagihan Wajib & Tambahan', icon: ReceiptText },
          { id: 'paket', label: 'Paket Termin 1–6 (Akumulasi)', icon: Calculator },
          { id: 'jenis', label: 'Jenis Pembayaran (Per Unit)', icon: ListChecks },
          { id: 'tarif', label: 'Matriks Tarif Pendidikan', icon: Tags },
          { id: 'potongan', label: 'Potongan & Keringanan', icon: Percent },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setSub(t.id as any)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                sub === t.id ? 'bg-emerald-800 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* 1. TAGIHAN WAJIB & TAMBAHAN + EDIT TAGIHAN */}
      {sub === 'tagihan' && (
        <div className="space-y-4 animate-page-enter">
          {hasPerm(user, 'tagihan:write') && !isArchived && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {/* Generate Tagihan Wajib Sesuai Jenjang */}
              <form onSubmit={submitGenerateWajib} className="bg-gradient-to-br from-emerald-950 to-emerald-900 text-white p-4 rounded-2xl space-y-3 text-xs shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-extrabold text-sm flex items-center gap-1.5">
                      <Layers className="w-4 h-4 text-emerald-300" /> Terbitkan Tagihan Wajib Otomatis (Sesuai Jenjang)
                    </h3>
                    <div className="text-[11px] text-emerald-100/90 mt-1 space-y-0.5">
                      <div>• <strong>Kelas A, 1, 7:</strong> SPP (12 bln) + Uang Pangkal + Uang Bangunan</div>
                      <div>• <strong>Kelas B, 2–6, 8–9:</strong> SPP (12 bln) + Daftar Ulang (Kenaikan Kelas)</div>
                    </div>
                  </div>
                  <div className="flex bg-white/10 rounded-xl p-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setWajibMode('MASSAL')}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${wajibMode === 'MASSAL' ? 'bg-emerald-400 text-emerald-950' : 'text-emerald-100'}`}
                    >
                      Massal
                    </button>
                    <button
                      type="button"
                      onClick={() => setWajibMode('INDIVIDU')}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${wajibMode === 'INDIVIDU' ? 'bg-emerald-400 text-emerald-950' : 'text-emerald-100'}`}
                    >
                      Individu
                    </button>
                  </div>
                </div>

                {wajibMode === 'MASSAL' ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                    <div>
                      <label className="block text-[10px] font-bold text-emerald-200 mb-1">Unit</label>
                      <select
                        value={wajibForm.unit_id}
                        onChange={(e) => setWajibForm({ ...wajibForm, unit_id: e.target.value, kelas_id: 'ALL' })}
                        className="w-full px-2.5 py-2 rounded-xl bg-white/10 border border-white/20 text-white font-semibold"
                      >
                        <option value="ALL" className="text-slate-900">Semua Unit</option>
                        {units.map((u) => <option key={u.id} value={u.id} className="text-slate-900">{u.kode}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-emerald-200 mb-1">Kelas</label>
                      <select
                        value={wajibForm.kelas_id}
                        onChange={(e) => setWajibForm({ ...wajibForm, kelas_id: e.target.value })}
                        className="w-full px-2.5 py-2 rounded-xl bg-white/10 border border-white/20 text-white font-semibold"
                      >
                        <option value="ALL" className="text-slate-900">Semua Kelas</option>
                        {kelasList
                          .filter((k) => wajibForm.unit_id === 'ALL' || k.unit_id === wajibForm.unit_id)
                          .map((k) => <option key={k.id} value={k.id} className="text-slate-900">{k.unit_kode} — {k.nama_kelas}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-emerald-200 mb-1">SPP Dari</label>
                      <input type="month" value={wajibForm.bulan_mulai} onChange={(e) => setWajibForm({ ...wajibForm, bulan_mulai: e.target.value })} className="w-full px-2.5 py-2 rounded-xl bg-white/10 border border-white/20 text-white" />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-emerald-200 mb-1">SPP Sampai</label>
                      <input type="month" value={wajibForm.bulan_selesai} onChange={(e) => setWajibForm({ ...wajibForm, bulan_selesai: e.target.value })} className="w-full px-2.5 py-2 rounded-xl bg-white/10 border border-white/20 text-white" />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="text-slate-900">
                      <StudentCombobox students={siswaList} onlyActive value={wajibForm.siswa_id} onChange={(id) => setWajibForm({ ...wajibForm, siswa_id: id })} />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-emerald-200 mb-1">SPP Dari</label>
                        <input type="month" value={wajibForm.bulan_mulai} onChange={(e) => setWajibForm({ ...wajibForm, bulan_mulai: e.target.value })} className="w-full px-2.5 py-2 rounded-xl bg-white/10 border border-white/20 text-white" />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-emerald-200 mb-1">SPP Sampai</label>
                        <input type="month" value={wajibForm.bulan_selesai} onChange={(e) => setWajibForm({ ...wajibForm, bulan_selesai: e.target.value })} className="w-full px-2.5 py-2 rounded-xl bg-white/10 border border-white/20 text-white" />
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => downloadWithAuth(`/excel/template/piutang?tahun_ajaran_id=${tahunAjaranId}`)}
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold px-3 py-1.5 rounded-xl bg-white/10 text-emerald-100 border border-white/20 hover:bg-white/20 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" /> Template Piutang Lama
                  </button>
                  <button type="submit" disabled={wajibBusy} className="px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-emerald-950 font-extrabold cursor-pointer disabled:opacity-60">
                    {wajibBusy ? 'Menerbitkan...' : 'Terbitkan Tagihan Wajib Sekarang'}
                  </button>
                </div>
              </form>

              {/* Bebankan Tagihan Tambahan ke Siswa Terpilih */}
              <form onSubmit={submitAssignExtra} className="bg-white p-4 rounded-2xl border border-slate-200/80 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-extrabold text-sm text-slate-900 flex items-center gap-1.5">
                      <CheckSquare className="w-4 h-4 text-emerald-700" /> Bebankan Tagihan Tambahan ke Siswa Terpilih
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Untuk jenis pembayaran opsional/khusus per unit (misal Kelas Khusus, Study Tour, Ekskul, Ujian).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSub('jenis')}
                    className="text-[11px] font-bold text-emerald-700 hover:underline shrink-0 cursor-pointer"
                  >
                    + Tambah Jenis Baru
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Jenis Pembayaran *</label>
                    <select
                      value={extraForm.jenis_pembayaran_id}
                      onChange={(e) => {
                        const id = e.target.value;
                        const jp = activeJenisList.find((j) => j.id === id);
                        setExtraForm({
                          ...extraForm,
                          jenis_pembayaran_id: id,
                          periode_label: extraForm.periode_label || (jp ? jp.nama : ''),
                        });
                      }}
                      required
                      className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold"
                    >
                      <option value="">-- Pilih Jenis --</option>
                      {extraJenisOptions.map((j) => (
                        <option key={j.id} value={j.id}>
                          {j.nama} {j.unit_kode ? `(${j.unit_kode})` : '(Semua Unit)'}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Label Tagihan *</label>
                    <input
                      value={extraForm.periode_label}
                      onChange={(e) => setExtraForm({ ...extraForm, periode_label: e.target.value })}
                      placeholder="Misal: Study Tour 2026"
                      required
                      className="w-full px-2.5 py-2 rounded-xl border border-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Nominal (Rp) *</label>
                    <RupiahInput value={extraForm.nominal_awal} onChange={(v) => setExtraForm({ ...extraForm, nominal_awal: v })} required />
                  </div>
                </div>

                {/* Filter & Multi-Select Students */}
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="grid grid-cols-3 gap-2">
                    <select
                      value={extraForm.unit_filter}
                      onChange={(e) => setExtraForm({ ...extraForm, unit_filter: e.target.value, kelas_filter: 'ALL' })}
                      className="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                    >
                      <option value="ALL">Semua Unit</option>
                      {units.map((u) => <option key={u.id} value={u.id}>{u.kode}</option>)}
                    </select>
                    <select
                      value={extraForm.kelas_filter}
                      onChange={(e) => setExtraForm({ ...extraForm, kelas_filter: e.target.value })}
                      className="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                    >
                      <option value="ALL">Semua Kelas</option>
                      {kelasList
                        .filter((k) => extraForm.unit_filter === 'ALL' || k.unit_id === extraForm.unit_filter)
                        .map((k) => <option key={k.id} value={k.id}>{k.unit_kode} — {k.nama_kelas}</option>)}
                    </select>
                    <input
                      value={extraForm.siswa_search}
                      onChange={(e) => setExtraForm({ ...extraForm, siswa_search: e.target.value })}
                      placeholder="Cari nama/NIS..."
                      className="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-600">
                      Dipilih: <strong className="text-emerald-700">{selectedExtraStudents.length}</strong> dari {filteredExtraStudents.length} siswa tampil
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedExtraStudents(Array.from(new Set([...selectedExtraStudents, ...filteredExtraStudents.map((s) => s.id)])))}
                        className="text-emerald-700 font-bold hover:underline cursor-pointer"
                      >
                        Pilih Semua Tampil
                      </button>
                      {selectedExtraStudents.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedExtraStudents([])}
                          className="text-rose-600 font-bold hover:underline cursor-pointer"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="max-h-28 overflow-y-auto divide-y divide-slate-100 bg-white rounded-lg border border-slate-200">
                    {filteredExtraStudents.slice(0, 60).map((s) => {
                      const checked = selectedExtraStudents.includes(s.id);
                      return (
                        <label key={s.id} className="flex items-center gap-2 px-2.5 py-1.5 hover:bg-emerald-50/40 cursor-pointer text-[11px]">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) setSelectedExtraStudents([...selectedExtraStudents, s.id]);
                              else setSelectedExtraStudents(selectedExtraStudents.filter((id) => id !== s.id));
                            }}
                          />
                          <span className="font-semibold text-slate-800">{s.nama_lengkap}</span>
                          <span className="text-slate-400">({s.unit_kode} • {s.nama_kelas || s.jenjang_nama || '-'})</span>
                        </label>
                      );
                    })}
                    {filteredExtraStudents.length === 0 && (
                      <div className="px-3 py-2 text-center text-slate-400">Tidak ada siswa cocok filter.</div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 items-end">
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Jatuh Tempo</label>
                    <input type="date" value={extraForm.jatuh_tempo} onChange={(e) => setExtraForm({ ...extraForm, jatuh_tempo: e.target.value })} className="w-full px-2.5 py-2 rounded-xl border border-slate-200" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Catatan</label>
                    <input value={extraForm.catatan} onChange={(e) => setExtraForm({ ...extraForm, catatan: e.target.value })} placeholder="Opsional..." className="w-full px-2.5 py-2 rounded-xl border border-slate-200" />
                  </div>
                  <button
                    type="submit"
                    disabled={extraBusy || selectedExtraStudents.length === 0 || !extraForm.jenis_pembayaran_id}
                    className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer disabled:opacity-50"
                  >
                    {extraBusy ? 'Menyimpan...' : `Bebankan (${selectedExtraStudents.length})`}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Filter Bar */}
          <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
            <input
              value={billSearch}
              onChange={(e) => setBillSearch(e.target.value)}
              placeholder="Cari siswa, NIS, jenis pembayaran, periode tagihan..."
              className="px-3 py-2 rounded-xl border border-slate-200 w-72"
            />
            <div className="flex flex-wrap gap-2">
              <select value={billUnitFilter} onChange={(e) => setBillUnitFilter(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold">
                <option value="ALL">Semua Unit</option>
                {units.map((u) => <option key={u.id} value={u.id}>{u.kode} — {u.nama}</option>)}
              </select>
              <select value={billStatus} onChange={(e) => setBillStatus(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold">
                <option value="ALL">Semua Status Tagihan</option>
                <option value="BELUM_LUNAS">Belum Lunas</option>
                <option value="SEBAGIAN">Sebagian</option>
                <option value="LUNAS">Lunas</option>
              </select>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                  <tr>
                    <SortableTh label="Siswa" sortKey="siswa_nama" activeKey={billTable.sortKey} dir={billTable.sortDir} onSort={billTable.toggleSort} />
                    <SortableTh label="Komponen & Periode" sortKey="periode_label" activeKey={billTable.sortKey} dir={billTable.sortDir} onSort={billTable.toggleSort} />
                    <SortableTh label="Jatuh Tempo" sortKey="jatuh_tempo" activeKey={billTable.sortKey} dir={billTable.sortDir} onSort={billTable.toggleSort} />
                    <th className="text-right px-4 py-2.5">Potongan</th>
                    <SortableTh label="Tagihan" sortKey="nominal_tagihan" activeKey={billTable.sortKey} dir={billTable.sortDir} onSort={billTable.toggleSort} align="right" />
                    <th className="text-right px-4 py-2.5">Terbayar</th>
                    <SortableTh label="Sisa" sortKey="sisa_tagihan" activeKey={billTable.sortKey} dir={billTable.sortDir} onSort={billTable.toggleSort} align="right" />
                    <SortableTh label="Status" sortKey="status" activeKey={billTable.sortKey} dir={billTable.sortDir} onSort={billTable.toggleSort} align="center" />
                    {canEditBill && <th className="text-right px-4 py-2.5">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {billTable.paged.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5">
                        <div className="font-bold text-slate-900">{t.siswa_nama}</div>
                        <div className="text-[10px] text-slate-500">{t.unit_kode} • {t.nama_kelas || '-'} • {t.tahun_ajaran}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-800 flex items-center gap-1.5 flex-wrap">
                          <span>{t.periode_label}</span>
                          {t.paket_id && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[9px] font-bold">
                              TERMIN
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500">{t.jenis_nama} ({t.skema})</div>
                      </td>
                      <td className="px-4 py-2.5 font-mono-num text-slate-600">{formatDate(t.jatuh_tempo)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-teal-700">{t.nominal_potongan > 0 ? formatRp(t.nominal_potongan) : '-'}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold">{formatRp(t.nominal_tagihan)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-emerald-700">{formatRp(t.nominal_terbayar)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-bold text-amber-700">{formatRp(t.sisa_tagihan)}</td>
                      <td className="px-4 py-2.5 text-center">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${t.status === 'LUNAS' ? 'bg-emerald-100 text-emerald-800' : t.status === 'SEBAGIAN' ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-800'}`}>
                          {t.status}
                        </span>
                      </td>
                      {canEditBill && (
                        <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditBillModal(t);
                              setEditBillForm({
                                jenis_pembayaran_id: t.jenis_pembayaran_id,
                                periode_label: t.periode_label,
                                jatuh_tempo: t.jatuh_tempo,
                                nominal_awal: Number(t.nominal_awal || 0),
                                nominal_potongan: Number(t.nominal_potongan || 0),
                                catatan: t.catatan || '',
                                alasan_edit: '',
                              });
                            }}
                            title="Edit Tagihan"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-emerald-100 text-slate-700 hover:text-emerald-900 font-semibold cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" /> Edit
                          </button>
                          {Number(t.nominal_terbayar || 0) === 0 && (
                            <button
                              type="button"
                              onClick={() => handleDeleteBill(t)}
                              title="Hapus Tagihan Belum Dibayar"
                              className="inline-flex items-center px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={billTable.page}
              totalPages={billTable.totalPages}
              totalItems={billTable.totalItems}
              pageSize={billTable.pageSize}
              onPageChange={billTable.setPage}
              onPageSizeChange={billTable.setPageSize}
            />
          </div>
        </div>
      )}

      {/* 2. PAKET TERMIN 1–6 (AKUMULASI MURNI TANPA TAGIHAN GANDA) */}
      {sub === 'paket' && (
        <div className="space-y-5 animate-page-enter">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <form onSubmit={submitGeneratePaket} className="bg-white p-5 rounded-2xl border border-slate-200/80 space-y-4 text-xs">
              <div>
                <h3 className="font-extrabold text-sm text-slate-900 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-emerald-700" /> Pengaturan Skema Termin 1–6 (Akumulasi Tagihan Siswa)
                </h3>
                <p className="text-slate-500 mt-1">
                  <strong>Bukan tagihan baru / tidak menggandakan tagihan.</strong> Sistem mengakumulasi seluruh tagihan wajib siswa (Kelas A/1/7: SPP 12 bln + UP + Bangunan; Kelas B/2–6/8–9: SPP 12 bln + Daftar Ulang) ke dalam 1–6 termin. Pembayaran termin otomatis dialokasikan: <strong>UP/Daftar Ulang → Bangunan → SPP berurutan</strong>.
                </p>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Cari Siswa Aktif *</label>
                <StudentCombobox
                  students={siswaList}
                  onlyActive
                  value={paketForm.siswa_id}
                  onChange={(id) => {
                    setPaketForm({ ...paketForm, siswa_id: id, extra_tagihan_ids: [] });
                    setPaketResult(null);
                  }}
                />
              </div>

              {/* Optional Extra Bills Checklist */}
              {paketForm.siswa_id && paketStudentBills.optional.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-1.5">
                  <div className="font-bold text-amber-900">Tagihan Tambahan Siswa (Opsional — Centang jika ingin digabung ke Termin):</div>
                  {paketStudentBills.optional.map((b) => {
                    const checked = paketForm.extra_tagihan_ids.includes(b.id);
                    return (
                      <label key={b.id} className="flex items-center justify-between gap-2 text-[11px] cursor-pointer py-0.5">
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? [...paketForm.extra_tagihan_ids, b.id]
                                : paketForm.extra_tagihan_ids.filter((id) => id !== b.id);
                              setPaketForm({ ...paketForm, extra_tagihan_ids: next });
                            }}
                          />
                          <span className="font-semibold text-slate-800">{b.periode_label}</span>
                          <span className="text-slate-500">({b.jenis_nama})</span>
                        </span>
                        <span className="font-mono-num font-bold text-slate-900">{formatRp(b.sisa_tagihan)}</span>
                      </label>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Pilihan Termin (1–6)</label>
                  <select
                    value={paketForm.jumlah_cicilan}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      setPaketForm({ ...paketForm, jumlah_cicilan: n, jumlah_tahun: n === 1 ? paketForm.jumlah_tahun : 1 });
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 font-semibold bg-slate-50"
                  >
                    <option value={1}>1x Termin (Lunas Sekaligus — Dapat Diskon!)</option>
                    {[2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>{n}x Termin Cicilan</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Mulai Jatuh Tempo</label>
                  <input
                    type="date"
                    value={paketForm.tanggal_mulai_cicilan}
                    onChange={(e) => setPaketForm({ ...paketForm, tanggal_mulai_cicilan: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  />
                </div>
              </div>

              {paketForm.jumlah_cicilan === 1 && (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2.5">
                  <div>
                    <label className="block font-bold text-emerald-900 mb-1">Durasi Pelunasan Sekaligus</label>
                    <select
                      value={paketForm.jumlah_tahun}
                      onChange={(e) => setPaketForm({ ...paketForm, jumlah_tahun: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-xl border border-emerald-300 bg-white font-bold text-emerald-900"
                    >
                      <option value={1}>Lunas 1 Tahun Ajaran — Diskon Pelunasan {disc1YrPct}%</option>
                      <option value={2}>Lunas 2 Tahun Sekaligus — Diskon Pelunasan {discMultiYrPct}%</option>
                      <option value={3}>Lunas 3 Tahun Sekaligus — Diskon Pelunasan {discMultiYrPct}%</option>
                    </select>
                  </div>
                  <label className="flex items-start gap-2 font-semibold text-emerald-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={paketForm.apply_diskon_pelunasan}
                      onChange={(e) => setPaketForm({ ...paketForm, apply_diskon_pelunasan: e.target.checked })}
                      className="mt-0.5"
                    />
                    <span>
                      Terapkan Diskon Pelunasan <strong>{paketForm.jumlah_tahun >= 2 ? discMultiYrPct : disc1YrPct}%</strong> (berlaku untuk komponen SPP, Uang Bangunan &amp; Daftar Ulang; Uang Pangkal dikecualikan). Persentase dapat diubah di menu Pengaturan.
                    </span>
                  </label>
                </div>
              )}

              <button
                disabled={isArchived || !paketForm.siswa_id || paketBusy}
                type="submit"
                className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                {paketBusy ? 'Menyusun Akumulasi Termin...' : 'Aktifkan Skema Termin Akumulasi'}
              </button>
            </form>

            {/* Live Preview Panel */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200/80 space-y-3 text-xs">
              <h4 className="font-extrabold text-sm text-slate-900">Ringkasan Akumulasi &amp; Simulasi Pembagian Termin</h4>
              {!paketForm.siswa_id ? (
                <div className="p-6 text-center text-slate-400 border border-dashed border-slate-200 rounded-xl">
                  Pilih siswa terlebih dahulu untuk melihat akumulasi tagihan wajib &amp; simulasi termin 1–6.
                </div>
              ) : (() => {
                const chosenOptional = paketStudentBills.optional.filter((b) => paketForm.extra_tagihan_ids.includes(b.id));
                const allIncluded = [...paketStudentBills.mandatory, ...chosenOptional];
                const totalSisa = allIncluded.reduce((s, b) => s + Number(b.sisa_tagihan || 0), 0);
                const eligibleSisa = allIncluded
                  .filter((b) => b.jenis_kode === 'SPP' || b.jenis_kode === 'UANG_BANGUNAN' || b.jenis_kode === 'DAFTAR_ULANG')
                  .reduce((s, b) => s + Number(b.sisa_tagihan || 0), 0);
                const activePct =
                  paketForm.jumlah_cicilan === 1 && paketForm.apply_diskon_pelunasan
                    ? paketForm.jumlah_tahun >= 2
                      ? discMultiYrPct
                      : disc1YrPct
                    : 0;
                const estDisc = activePct > 0 ? Math.round((eligibleSisa * activePct) / 100) : 0;
                const estNet = Math.max(0, totalSisa - estDisc);
                const n = paketForm.jumlah_cicilan;
                const base = Math.floor(estNet / n);
                const rem = estNet - base * n;

                // Group summary by jenis_nama
                const byJenis = new Map<string, { count: number; total: number }>();
                for (const b of allIncluded) {
                  const prev = byJenis.get(b.jenis_nama) || { count: 0, total: 0 };
                  prev.count++;
                  prev.total += Number(b.sisa_tagihan || 0);
                  byJenis.set(b.jenis_nama, prev);
                }

                return (
                  <div className="space-y-3">
                    {allIncluded.length === 0 ? (
                      <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900">
                        Siswa ini belum memiliki tagihan wajib di tahun ajaran ini. Saat tombol <strong>Aktifkan Skema Termin</strong> diklik, sistem otomatis menerbitkan tagihan wajib sesuai jenjangnya lalu mengakumulasikannya ke termin.
                      </div>
                    ) : (
                      <>
                        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                          <div className="text-[10px] uppercase font-bold text-slate-500">Komponen Tagihan Riil yang Diakumulasi ({allIncluded.length} item)</div>
                          {Array.from(byJenis.entries()).map(([nama, v]) => (
                            <div key={nama} className="flex justify-between">
                              <span>{nama} {v.count > 1 ? `(${v.count} item)` : ''}</span>
                              <strong className="font-mono-num">{formatRp(v.total)}</strong>
                            </div>
                          ))}
                          {estDisc > 0 && (
                            <div className="flex justify-between text-emerald-700 font-semibold pt-1 border-t border-slate-200">
                              <span>Estimasi Diskon Pelunasan ({activePct}% dr SPP/Bangunan/DU)</span>
                              <span className="font-mono-num">-{formatRp(estDisc)}</span>
                            </div>
                          )}
                          {paketForm.jumlah_tahun >= 2 && paketForm.jumlah_cicilan === 1 && (
                            <div className="text-[11px] text-amber-800 bg-amber-50 p-2 rounded-lg border border-amber-200">
                              + Tambahan estimasi Tahun ke-2{paketForm.jumlah_tahun > 2 ? ` s.d. Tahun ke-${paketForm.jumlah_tahun}` : ''} (SPP 12 bln + Daftar Ulang) akan dihitung otomatis saat disimpan dengan diskon {discMultiYrPct}%.
                            </div>
                          )}
                          <div className="flex justify-between pt-2 border-t border-slate-200 text-sm font-extrabold text-emerald-900">
                            <span>Total Akumulasi Tahun Ini</span>
                            <span className="font-mono-num">{formatRp(estNet)}</span>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          {Array.from({ length: n }).map((_, i) => {
                            const isLast = i === n - 1;
                            return (
                              <div key={i} className="flex justify-between items-center p-2.5 rounded-xl border border-slate-200">
                                <span className="font-bold">
                                  Termin {i + 1} / {n} {isLast && rem > 0 ? '(+ Sisa Pembulatan)' : ''}
                                </span>
                                <span className="font-mono-num font-extrabold text-slate-900">
                                  {formatRp(isLast ? base + rem : base)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>
                );
              })()}

              {paketResult && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-semibold">
                  Paket <strong>{paketResult.paket_id}</strong> aktif! Mengakumulasi {paketResult.component_count} tagihan ({paketResult.termin} termin
                  {paketResult.jumlah_tahun > 1 ? `, ${paketResult.jumlah_tahun} tahun` : ''})
                  {paketResult.diskon_pelunasan > 0 ? ` dengan diskon pelunasan ${formatRp(paketResult.diskon_pelunasan)}` : ''}. Total Netto:{' '}
                  <strong className="font-mono-num">{formatRp(paketResult.total_net)}</strong>.
                </div>
              )}
            </div>
          </div>

          {/* Active Termin Schedules Table */}
          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-xs">
            <div className="px-5 py-3.5 border-b border-slate-100">
              <h3 className="font-bold text-sm text-slate-900">Daftar Siswa dengan Skema Termin 1–6 Aktif</h3>
              <p className="text-xs text-slate-500">Pembayaran termin dapat langsung dilakukan melalui menu Pembayaran (mode Bayar Per Termin).</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                  <tr>
                    <th className="text-left px-4 py-2.5">Siswa</th>
                    <th className="text-left px-4 py-2.5">Paket &amp; Skema</th>
                    <th className="text-right px-4 py-2.5">Total Akumulasi</th>
                    <th className="text-right px-4 py-2.5">Terbayar</th>
                    <th className="text-right px-4 py-2.5">Sisa</th>
                    <th className="text-left px-4 py-2.5">Progres Termin</th>
                    <th className="text-right px-4 py-2.5">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {groupedPackages.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-slate-400">
                        Belum ada siswa yang menggunakan skema Termin 1–6 pada tahun ajaran ini.
                      </td>
                    </tr>
                  ) : (
                    groupedPackages.map((g) => (
                      <tr key={g.paket_id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5">
                          <div className="font-bold text-slate-900">{g.siswa_nama}</div>
                          <div className="text-[10px] text-slate-500">{g.unit_kode} • {g.nama_kelas || '-'} • {g.nis}</div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-bold text-indigo-800">{g.paket_id} ({g.total_termin} Termin{g.jumlah_tahun > 1 ? ` • ${g.jumlah_tahun} Thn` : ''})</div>
                          <div className="text-[10px] text-slate-500">{g.catatan}</div>
                          {g.diskon_pelunasan > 0 && (
                            <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                              Diskon Pelunasan: {formatRp(g.diskon_pelunasan)}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num font-bold">{formatRp(g.total_nominal)}</td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-emerald-700 font-semibold">{formatRp(g.total_terbayar)}</td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-amber-700 font-bold">{formatRp(g.total_sisa)}</td>
                        <td className="px-4 py-2.5">
                          <div className="flex flex-wrap gap-1">
                            {g.termins.map((tm: any) => (
                              <span
                                key={tm.id}
                                title={`Termin ${tm.termin_ke}: ${formatRp(tm.terbayar)} / ${formatRp(tm.nominal)} (JT: ${formatDate(tm.jatuh_tempo)})`}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  tm.status === 'LUNAS'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : tm.status === 'SEBAGIAN'
                                    ? 'bg-blue-100 text-blue-800'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                T{tm.termin_ke}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {canEditBill && (
                            <button
                              type="button"
                              onClick={() => handleCancelPaket(g.paket_id)}
                              className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-[11px] cursor-pointer"
                            >
                              Batalkan Skema
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 3. MASTER JENIS PEMBAYARAN (PER UNIT / YAYASAN) */}
      {sub === 'jenis' && (
        <div className="space-y-4 animate-page-enter">
          {(hasPerm(user, 'tarif:write') || hasPerm(user, 'tagihan:write')) && (
            <form onSubmit={submitCreateJenis} className="bg-white p-4 rounded-2xl border border-slate-200/80 grid grid-cols-1 md:grid-cols-6 gap-3 text-xs items-end">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Kode Unik *</label>
                <input
                  value={jenisForm.kode}
                  onChange={(e) => setJenisForm({ ...jenisForm, kode: e.target.value.toUpperCase() })}
                  placeholder="STUDY_TOUR / KELAS_KHUSUS"
                  required
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 uppercase font-mono-num"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block font-semibold text-slate-600 mb-1">Nama Jenis Pembayaran *</label>
                <input
                  value={jenisForm.nama}
                  onChange={(e) => setJenisForm({ ...jenisForm, nama: e.target.value })}
                  placeholder="Misal: Kelas Khusus Tahfidz / Study Tour SMP"
                  required
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Berlaku di Unit</label>
                <select
                  value={jenisForm.unit_id}
                  onChange={(e) => setJenisForm({ ...jenisForm, unit_id: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold"
                >
                  <option value="ALL">Semua Unit (Yayasan)</option>
                  {units.map((u) => <option key={u.id} value={u.id}>Khusus {u.kode} — {u.nama}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Sifat Tagihan</label>
                <select
                  value={jenisForm.sifat}
                  onChange={(e) => setJenisForm({ ...jenisForm, sifat: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                >
                  <option value="SEKALI">Sekali / Insidental</option>
                  <option value="BULANAN">Bulanan</option>
                  <option value="TAHUNAN">Tahunan</option>
                </select>
              </div>
              <div className="flex justify-end">
                <button type="submit" className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer">
                  <Plus className="w-3.5 h-3.5" /> Tambah Jenis
                </button>
              </div>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-xs">
            <div className="px-5 py-3.5 border-b border-slate-100">
              <h3 className="font-bold text-sm text-slate-900">Daftar Jenis Pembayaran (Wajib Inti &amp; Tambahan per Unit)</h3>
              <p className="text-xs text-slate-500">Setiap unit dapat memiliki jenis pembayaran tambahan yang berbeda (Kelas Khusus, Study Tour, Ekskul, Ujian, dll.).</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                  <tr>
                    <th className="text-left px-4 py-2.5">Kode</th>
                    <th className="text-left px-4 py-2.5">Nama Pembayaran</th>
                    <th className="text-left px-4 py-2.5">Cakupan Unit</th>
                    <th className="text-left px-4 py-2.5">Sifat &amp; Kategori</th>
                    <th className="text-center px-4 py-2.5">Status</th>
                    <th className="text-right px-4 py-2.5">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {jenisList.map((jp) => {
                    const isCore = ['JP-SPP', 'JP-UP', 'JP-UB', 'JP-DU'].includes(jp.id);
                    return (
                      <tr key={jp.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono-num font-bold text-slate-700">{jp.kode}</td>
                        <td className="px-4 py-2.5 font-bold text-slate-900">{jp.nama}</td>
                        <td className="px-4 py-2.5">
                          {jp.unit_kode ? (
                            <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 font-bold text-[10px]">
                              Khusus {jp.unit_kode}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold text-[10px]">
                              Semua Unit
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="font-semibold text-slate-700">{jp.sifat}</span>
                          {Number(jp.is_wajib) === 1 && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                              WAJIB ({jp.kategori_wajib === 'KELAS_AWAL' ? 'Kls A/1/7' : jp.kategori_wajib === 'KELAS_LANJUT' ? 'Kls B/2-6/8-9' : 'Semua'})
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${Number(jp.is_active) === 1 ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                            {Number(jp.is_active) === 1 ? 'AKTIF' : 'NONAKTIF'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right space-x-1.5">
                          {(hasPerm(user, 'tarif:write') || hasPerm(user, 'tagihan:write')) && (
                            <>
                              <button
                                type="button"
                                onClick={() => setEditJenisModal({ ...jp, unit_id: jp.unit_id || 'ALL' })}
                                className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-emerald-100 text-slate-700 font-semibold cursor-pointer"
                              >
                                Edit
                              </button>
                              {!isCore && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteJenis(jp)}
                                  className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold cursor-pointer"
                                >
                                  Hapus
                                </button>
                              )}
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 4. MATRIKS TARIF PENDIDIKAN */}
      {sub === 'tarif' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden animate-page-enter">
          <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-slate-900">Matriks Tarif Pendidikan (Unit × Jenjang × Level Orang Tua × Jenis)</h3>
              <p className="text-xs text-slate-500">Perubahan tarif wajib mencantumkan tanggal efektif &amp; alasan dan tidak mengubah tagihan lama secara otomatis.</p>
            </div>
            {hasPerm(user, 'tarif:write') && !isArchived && (
              <button
                type="button"
                onClick={() => {
                  const defaultUnit = units[0]?.id || '';
                  const firstJ = jenjangList.find((j) => j.unit_id === defaultUnit)?.id || '';
                  const firstL = levelList.find((l) => l.unit_id === defaultUnit)?.id || '';
                  setAddTarifForm({
                    unit_id: defaultUnit,
                    jenjang_id: firstJ,
                    level_id: firstL,
                    jenis_pembayaran_id: 'JP-DU',
                    nominal: 600000,
                    tanggal_efektif: '2026-07-01',
                  });
                  setAddTarifModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Tambah Tarif Baru
              </button>
            )}
          </div>
          <div className="overflow-x-auto max-h-[500px]">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[11px] sticky top-0">
                <tr>
                  <th className="text-left px-4 py-2.5">Unit &amp; Jenjang</th>
                  <th className="text-left px-4 py-2.5">Level Orang Tua</th>
                  <th className="text-left px-4 py-2.5">Komponen</th>
                  <th className="text-left px-4 py-2.5">Efektif</th>
                  <th className="text-right px-4 py-2.5">Nominal</th>
                  <th className="text-right px-4 py-2.5">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tarifs.map((tf) => (
                  <tr key={tf.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-semibold">{tf.unit_kode} • Jenjang {tf.jenjang_nama}</td>
                    <td className="px-4 py-2.5">{tf.nama_level} <span className="font-bold text-emerald-800">(Grade {tf.grade})</span></td>
                    <td className="px-4 py-2.5 font-semibold">{tf.jenis_nama}</td>
                    <td className="px-4 py-2.5 font-mono-num text-slate-500">{formatDate(tf.tanggal_efektif)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-bold text-slate-900">{formatRp(tf.nominal)}</td>
                    <td className="px-4 py-2.5 text-right space-x-2">
                      {hasPerm(user, 'tarif:write') && !isArchived && (
                        <button
                          onClick={() => {
                            setEditTarifModal(tf);
                            setEditTarifForm({ nominal: tf.nominal, tanggal_efektif: '2027-01-01', alasan: '' });
                          }}
                          className="text-emerald-700 font-semibold hover:underline cursor-pointer"
                        >
                          Ubah Tarif
                        </button>
                      )}
                      <button
                        onClick={async () => setRiwayatTarif(await apiFetch(`/tarif/${tf.id}/riwayat`))}
                        className="inline-flex items-center gap-1 text-slate-600 hover:underline cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5" /> Riwayat
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 5. POTONGAN & KERINGANAN */}
      {sub === 'potongan' && (
        <div className="space-y-4 animate-page-enter">
          {hasPerm(user, 'potongan:manage') && !isArchived && (
            <form onSubmit={submitPotongan} className="bg-white p-4 rounded-2xl border border-slate-200/80 grid grid-cols-1 md:grid-cols-6 gap-2.5 text-xs items-end">
              <div className="md:col-span-2">
                <label className="block font-semibold text-slate-600 mb-1">Cari Siswa</label>
                <StudentCombobox students={siswaList} value={potForm.siswa_id} onChange={(id) => setPotForm({ ...potForm, siswa_id: id })} />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Kategori</label>
                <select value={potForm.kategori} onChange={(e) => setPotForm({ ...potForm, kategori: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200">
                  <option value="YATIM">Yatim</option>
                  <option value="PIATU">Piatu</option>
                  <option value="YATIM_PIATU">Yatim Piatu</option>
                  <option value="KHUSUS_YAYASAN">Khusus Yayasan</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Tipe</label>
                <select value={potForm.tipe_potongan} onChange={(e) => setPotForm({ ...potForm, tipe_potongan: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200">
                  <option value="PERSEN">Persen (%)</option>
                  <option value="NOMINAL">Nominal Tetap (Rp)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Nilai</label>
                {potForm.tipe_potongan === 'NOMINAL' ? (
                  <RupiahInput value={potForm.nilai_potongan} onChange={(v) => setPotForm({ ...potForm, nilai_potongan: v })} required />
                ) : (
                  <input type="number" min={1} max={100} value={potForm.nilai_potongan} onChange={(e) => setPotForm({ ...potForm, nilai_potongan: Number(e.target.value) })} required className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono-num" />
                )}
              </div>
              <div className="md:col-span-4">
                <label className="block font-semibold text-slate-600 mb-1">Alasan &amp; Dasar Persetujuan *</label>
                <input value={potForm.alasan} onChange={(e) => setPotForm({ ...potForm, alasan: e.target.value })} required placeholder="No. SK / Keterangan keringanan..." className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div className="md:col-span-2 flex justify-end">
                <button type="submit" disabled={!potForm.siswa_id} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-50">
                  <Plus className="w-3.5 h-3.5" /> Simpan Potongan
                </button>
              </div>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                <tr>
                  <th className="text-left px-4 py-2.5">Siswa</th>
                  <th className="text-left px-4 py-2.5">Kategori</th>
                  <th className="text-left px-4 py-2.5">Nilai Potongan</th>
                  <th className="text-left px-4 py-2.5">Berlaku Untuk</th>
                  <th className="text-left px-4 py-2.5">Alasan &amp; Penyetuju</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {potongans.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-2.5 font-bold">{p.siswa_nama} <span className="text-slate-400">({p.unit_kode})</span></td>
                    <td className="px-4 py-2.5"><span className="px-2 py-0.5 rounded-full bg-teal-100 text-teal-800 font-bold text-[10px]">{p.kategori}</span></td>
                    <td className="px-4 py-2.5 font-mono-num font-bold">{p.tipe_potongan === 'PERSEN' ? `${p.nilai_potongan}%` : formatRp(p.nilai_potongan)}</td>
                    <td className="px-4 py-2.5 text-slate-600">SPP, Uang Bangunan &amp; Daftar Ulang (Uang Pangkal dikecualikan)</td>
                    <td className="px-4 py-2.5 text-slate-600">{p.alasan} — <span className="font-semibold">{p.penyetuju_nama}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Edit Tagihan Siswa Modal */}
      {editBillModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop">
          <form onSubmit={submitEditBill} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 text-xs shadow-2xl animate-modal-enter">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-sm">Edit Tagihan Siswa — {editBillModal.siswa_nama}</h3>
              <button type="button" onClick={() => setEditBillModal(null)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] flex justify-between">
              <span>Sudah Terbayar: <strong className="text-emerald-700">{formatRp(editBillModal.nominal_terbayar)}</strong></span>
              <span>Netto Baru: <strong className="text-slate-900">{formatRp(Math.max(0, editBillForm.nominal_awal - editBillForm.nominal_potongan))}</strong></span>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Jenis Pembayaran</label>
              <select value={editBillForm.jenis_pembayaran_id} onChange={(e) => setEditBillForm({ ...editBillForm, jenis_pembayaran_id: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200">
                {activeJenisList.map((j) => <option key={j.id} value={j.id}>{j.nama}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Label / Periode Tagihan</label>
              <input value={editBillForm.periode_label} onChange={(e) => setEditBillForm({ ...editBillForm, periode_label: e.target.value })} required className="w-full px-3 py-2 rounded-xl border border-slate-200" />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Nominal Awal (Rp)</label>
                <RupiahInput value={editBillForm.nominal_awal} onChange={(v) => setEditBillForm({ ...editBillForm, nominal_awal: v })} required />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Potongan (Rp)</label>
                <RupiahInput value={editBillForm.nominal_potongan} onChange={(v) => setEditBillForm({ ...editBillForm, nominal_potongan: v })} />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Jatuh Tempo</label>
              <input type="date" value={editBillForm.jatuh_tempo} onChange={(e) => setEditBillForm({ ...editBillForm, jatuh_tempo: e.target.value })} required className="w-full px-3 py-2 rounded-xl border border-slate-200" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Catatan &amp; Alasan Koreksi</label>
              <input value={editBillForm.alasan_edit} onChange={(e) => setEditBillForm({ ...editBillForm, alasan_edit: e.target.value })} placeholder="Penyesuaian nominal / potongan..." className="w-full px-3 py-2 rounded-xl border border-slate-200" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditBillModal(null)} className="px-4 py-2 rounded-xl border border-slate-200 cursor-pointer">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-700 text-white font-bold cursor-pointer">Simpan Perubahan</button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Jenis Pembayaran Modal */}
      {editJenisModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop">
          <form onSubmit={submitEditJenis} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 text-xs shadow-2xl animate-modal-enter">
            <h3 className="font-extrabold text-sm">Edit Jenis Pembayaran ({editJenisModal.kode})</h3>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Nama Pembayaran</label>
              <input value={editJenisModal.nama} onChange={(e) => setEditJenisModal({ ...editJenisModal, nama: e.target.value })} required className="w-full px-3 py-2 rounded-xl border border-slate-200" />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Sifat</label>
                <select value={editJenisModal.sifat} onChange={(e) => setEditJenisModal({ ...editJenisModal, sifat: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200">
                  <option value="SEKALI">Sekali</option>
                  <option value="BULANAN">Bulanan</option>
                  <option value="TAHUNAN">Tahunan</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Cakupan Unit</label>
                <select value={editJenisModal.unit_id || 'ALL'} onChange={(e) => setEditJenisModal({ ...editJenisModal, unit_id: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200">
                  <option value="ALL">Semua Unit</option>
                  {units.map((u) => <option key={u.id} value={u.id}>{u.kode}</option>)}
                </select>
              </div>
            </div>
            <label className="flex items-center gap-2 font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={Number(editJenisModal.is_active) === 1}
                onChange={(e) => setEditJenisModal({ ...editJenisModal, is_active: e.target.checked ? 1 : 0 })}
              />
              Status Aktif
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditJenisModal(null)} className="px-4 py-2 rounded-xl border border-slate-200 cursor-pointer">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-700 text-white font-bold cursor-pointer">Simpan</button>
            </div>
          </form>
        </div>
      )}

      {/* Add Tarif Modal */}
      {addTarifModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop">
          <form onSubmit={submitAddTarif} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 text-xs shadow-2xl animate-modal-enter">
            <h3 className="font-extrabold text-sm">Tambah Tarif Pendidikan Baru</h3>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Unit</label>
                <select
                  value={addTarifForm.unit_id}
                  onChange={(e) => {
                    const uId = e.target.value;
                    const j = jenjangList.find((x) => x.unit_id === uId)?.id || '';
                    const l = levelList.find((x) => x.unit_id === uId)?.id || '';
                    setAddTarifForm({ ...addTarifForm, unit_id: uId, jenjang_id: j, level_id: l });
                  }}
                  required
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                >
                  {units.map((u) => <option key={u.id} value={u.id}>{u.kode} — {u.nama}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Jenjang</label>
                <select value={addTarifForm.jenjang_id} onChange={(e) => setAddTarifForm({ ...addTarifForm, jenjang_id: e.target.value })} required className="w-full px-3 py-2 rounded-xl border border-slate-200">
                  {jenjangList.filter((j) => j.unit_id === addTarifForm.unit_id).map((j) => (
                    <option key={j.id} value={j.id}>Jenjang {j.nama}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Level Orang Tua</label>
              <select value={addTarifForm.level_id} onChange={(e) => setAddTarifForm({ ...addTarifForm, level_id: e.target.value })} required className="w-full px-3 py-2 rounded-xl border border-slate-200">
                {levelList.filter((l) => l.unit_id === addTarifForm.unit_id).map((l) => (
                  <option key={l.id} value={l.id}>{l.nama_level} (Grade {l.grade})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Jenis Pembayaran</label>
              <select value={addTarifForm.jenis_pembayaran_id} onChange={(e) => setAddTarifForm({ ...addTarifForm, jenis_pembayaran_id: e.target.value })} required className="w-full px-3 py-2 rounded-xl border border-slate-200">
                {activeJenisList.filter((j) => !j.unit_id || j.unit_id === addTarifForm.unit_id).map((j) => (
                  <option key={j.id} value={j.id}>{j.nama}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Nominal (Rp)</label>
                <RupiahInput value={addTarifForm.nominal} onChange={(v) => setAddTarifForm({ ...addTarifForm, nominal: v })} required />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Tanggal Efektif</label>
                <input type="date" value={addTarifForm.tanggal_efektif} onChange={(e) => setAddTarifForm({ ...addTarifForm, tanggal_efektif: e.target.value })} required className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAddTarifModal(false)} className="px-4 py-2 rounded-xl border border-slate-200 cursor-pointer">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-700 text-white font-bold cursor-pointer">Simpan Tarif</button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Tarif Modal */}
      {editTarifModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop">
          <form onSubmit={submitEditTarif} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 text-xs shadow-2xl animate-modal-enter">
            <h3 className="font-extrabold text-sm">Ubah Tarif ({editTarifModal.unit_kode} • {editTarifModal.jenis_nama})</h3>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Nominal Baru</label>
              <RupiahInput value={editTarifForm.nominal} onChange={(v) => setEditTarifForm({ ...editTarifForm, nominal: v })} required />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Tanggal Mulai Berlaku</label>
              <input type="date" value={editTarifForm.tanggal_efektif} onChange={(e) => setEditTarifForm({ ...editTarifForm, tanggal_efektif: e.target.value })} required className="w-full px-3 py-2 rounded-xl border border-slate-200" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Alasan Perubahan *</label>
              <input value={editTarifForm.alasan} onChange={(e) => setEditTarifForm({ ...editTarifForm, alasan: e.target.value })} required placeholder="Keputusan rapat yayasan..." className="w-full px-3 py-2 rounded-xl border border-slate-200" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditTarifModal(null)} className="px-4 py-2 rounded-xl border border-slate-200 cursor-pointer">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-700 text-white font-bold cursor-pointer">Simpan Perubahan</button>
            </div>
          </form>
        </div>
      )}

      {/* Riwayat Tarif Modal */}
      {riwayatTarif && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-3 text-xs shadow-2xl animate-modal-enter">
            <h3 className="font-extrabold text-sm">Riwayat Perubahan Tarif (PRD §14.3)</h3>
            {riwayatTarif.length === 0 ? (
              <p className="text-slate-500 py-4 text-center">Belum ada riwayat perubahan untuk tarif ini.</p>
            ) : (
              riwayatTarif.map((r) => (
                <div key={r.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="font-bold">{formatRp(r.nominal_sebelum)} → <span className="text-emerald-700">{formatRp(r.nominal_baru)}</span></div>
                  <div className="text-slate-600">Efektif: {formatDate(r.tanggal_efektif)} • Oleh: {r.diubah_oleh}</div>
                  <div className="text-slate-500">Alasan: {r.alasan}</div>
                </div>
              ))
            )}
            <div className="text-right">
              <button onClick={() => setRiwayatTarif(null)} className="px-4 py-2 rounded-xl bg-slate-900 text-white font-bold cursor-pointer">Tutup</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
