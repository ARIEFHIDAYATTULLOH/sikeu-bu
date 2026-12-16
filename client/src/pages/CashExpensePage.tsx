import React, { useEffect, useState } from 'react';
import { Wallet, FileCheck2, Lock, CheckCircle2, XCircle, Plus, ShieldAlert } from 'lucide-react';
import { apiFetch, AuthUser, formatDate, formatRp, hasPerm } from '../lib/api';
import { ConfirmModal, ConfirmModalConfig, RupiahInput } from '../components/UiKit';

interface Props {
  user: AuthUser;
  tahunAjaranId: string;
  units: any[];
  isArchived: boolean;
  onNotify: (msg: string, isErr?: boolean) => void;
}

export const CashExpensePage: React.FC<Props> = ({ user, tahunAjaranId, units, isArchived, onNotify }) => {
  const [sub, setSub] = useState<'pengeluaran' | 'kas' | 'penutupan'>('pengeluaran');
  const [kasData, setKasData] = useState<any>({ summary: { total_penerimaan: 0, total_pengeluaran: 0, saldo_kas: 0 }, mutasi: [], penutupan_kas: [] });
  const [expenses, setExpenses] = useState<any[]>([]);
  const [categories, setCategories] = useState<string[]>([]);

  const [expForm, setExpForm] = useState({
    unit_id: 'UNIT-SD1-TB',
    tanggal: new Date().toISOString().slice(0, 10),
    kategori: 'Operasional & ATK Sekolah',
    deskripsi: '',
    nominal: 250000,
    penerima: '',
    metode_pembayaran: 'TUNAI',
  });

  const [closeForm, setCloseForm] = useState({
    tanggal: new Date().toISOString().slice(0, 10),
    saldo_awal: 0,
    saldo_fisik: 0,
    catatan: '',
  });
  const [confirmCfg, setConfirmCfg] = useState<ConfirmModalConfig | null>(null);

  async function loadAll() {
    const [st] = await Promise.all([apiFetch('/settings')]);
    setCategories(st.expense_categories || []);
    if (hasPerm(user, 'kas:view')) {
      setKasData(await apiFetch(`/kas?tahun_ajaran_id=${tahunAjaranId}`));
    }
    if (hasPerm(user, 'pengeluaran:view')) {
      setExpenses(await apiFetch(`/pengeluaran?tahun_ajaran_id=${tahunAjaranId}`));
    }
  }

  useEffect(() => {
    loadAll().catch((e) => onNotify(e.message, true));
  }, [tahunAjaranId]);

  async function submitExpense(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch('/pengeluaran', {
        method: 'POST',
        body: JSON.stringify({ ...expForm, tahun_ajaran_id: tahunAjaranId }),
      });
      onNotify(`Pengajuan ${res.no_pengajuan} berstatus PENDING APPROVAL (belum mengurangi KAS SEKOLAH).`);
      setExpForm({ ...expForm, deskripsi: '', penerima: '' });
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  function handleDecide(ex: any, decision: 'APPROVED' | 'REJECTED') {
    setConfirmCfg({
      title: decision === 'APPROVED' ? `Setujui Pengeluaran ${ex.no_pengajuan}` : `Tolak Pengeluaran ${ex.no_pengajuan}`,
      description:
        decision === 'APPROVED'
          ? `Pengeluaran "${ex.deskripsi}" sebesar ${formatRp(ex.nominal)} untuk ${ex.penerima} akan disetujui dan langsung mengurangi saldo KAS SEKOLAH.`
          : `Pengajuan "${ex.deskripsi}" (${formatRp(ex.nominal)}) akan ditolak dan tidak memengaruhi KAS SEKOLAH.`,
      confirmLabel: decision === 'APPROVED' ? 'Ya, Setujui & Catat ke Kas' : 'Tolak Pengajuan',
      tone: decision === 'APPROVED' ? 'emerald' : 'danger',
      requireInput: decision === 'REJECTED',
      inputLabel: 'Alasan Penolakan *',
      inputPlaceholder: 'Contoh: Anggaran belum sesuai / lampiran kurang lengkap',
      onConfirm: async (reason) => {
        try {
          await apiFetch(`/pengeluaran/${ex.id}/decide`, {
            method: 'POST',
            body: JSON.stringify({ decision, alasan_penolakan: reason || undefined }),
          });
          onNotify(decision === 'APPROVED' ? 'Pengeluaran disetujui & otomatis tercatat pada KAS SEKOLAH!' : 'Pengajuan pengeluaran ditolak.');
          loadAll();
        } catch (err: any) {
          onNotify(err.message, true);
        }
      },
    });
  }

  async function submitCloseCash(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch('/kas/penutupan', {
        method: 'POST',
        body: JSON.stringify({ ...closeForm, tahun_ajaran_id: tahunAjaranId }),
      });
      onNotify(`Penutupan kas harian berhasil! Saldo akhir sistem: ${formatRp(res.saldo_akhir_sistem)}, Selisih: ${formatRp(res.selisih)}.`);
      setCloseForm({ ...closeForm, catatan: '' });
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  return (
    <div className="space-y-5">
      {/* Kas Sekolah Summary Banner */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="kpi-card bg-emerald-900 text-white p-5 rounded-2xl border border-emerald-700/40">
          <div className="text-xs text-emerald-200 font-semibold">SALDO BUKU KAS TUNGGAL — KAS SEKOLAH</div>
          <div className="font-mono-num text-2xl font-extrabold mt-1">{formatRp(kasData.summary.saldo_kas)}</div>
        </div>
        <div className="kpi-card bg-white p-5 rounded-2xl border border-slate-200/80">
          <div className="text-xs text-slate-500 font-semibold">TOTAL PENERIMAAN KAS (TANPA TABUNGAN)</div>
          <div className="font-mono-num text-xl font-extrabold text-emerald-700 mt-1">{formatRp(kasData.summary.total_penerimaan)}</div>
        </div>
        <div className="kpi-card bg-white p-5 rounded-2xl border border-slate-200/80">
          <div className="text-xs text-slate-500 font-semibold">TOTAL PENGELUARAN DISETUJUI</div>
          <div className="font-mono-num text-xl font-extrabold text-rose-700 mt-1">{formatRp(kasData.summary.total_pengeluaran)}</div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 bg-white p-2.5 rounded-2xl border border-slate-200/80">
        {[
          { id: 'pengeluaran', label: 'Pengeluaran & Persetujuan', icon: FileCheck2 },
          { id: 'kas', label: 'Buku Mutasi KAS SEKOLAH', icon: Wallet },
          { id: 'penutupan', label: 'Penutupan Kas Harian', icon: Lock },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setSub(t.id as any)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                sub === t.id ? 'bg-emerald-800 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* 1. PENGELUARAN & PERSETUJUAN (PRD §22) */}
      {sub === 'pengeluaran' && (
        <div className="space-y-4">
          {hasPerm(user, 'pengeluaran:create') && !isArchived && (
            <form onSubmit={submitExpense} className="bg-white p-4 rounded-2xl border border-slate-200/80 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-slate-900">Ajukan Pengeluaran Baru (PRD §22)</h3>
                <span className="text-[11px] text-amber-700 font-semibold">Pengajuan Pending tidak mengurangi saldo KAS SEKOLAH</span>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5 items-end">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Unit</label>
                  <select value={expForm.unit_id} onChange={(e) => setExpForm({ ...expForm, unit_id: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200">
                    {units.map((u) => <option key={u.id} value={u.id}>{u.kode}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Kategori</label>
                  <select value={expForm.kategori} onChange={(e) => setExpForm({ ...expForm, kategori: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200">
                    {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="block font-semibold text-slate-600 mb-1">Deskripsi Pengeluaran *</label>
                  <input value={expForm.deskripsi} onChange={(e) => setExpForm({ ...expForm, deskripsi: e.target.value })} required placeholder="Pembelian ATK / Perbaikan AC..." className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Penerima *</label>
                  <input value={expForm.penerima} onChange={(e) => setExpForm({ ...expForm, penerima: e.target.value })} required placeholder="Vendor / Toko" className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Nominal *</label>
                  <RupiahInput value={expForm.nominal} onChange={(v) => setExpForm({ ...expForm, nominal: v })} required />
                </div>
              </div>
              <div className="flex justify-end">
                <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer">
                  <Plus className="w-3.5 h-3.5" /> Kirim Pengajuan
                </button>
              </div>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                <tr>
                  <th className="text-left px-4 py-2.5">No. Pengajuan &amp; Tgl</th>
                  <th className="text-left px-4 py-2.5">Unit &amp; Kategori</th>
                  <th className="text-left px-4 py-2.5">Deskripsi &amp; Penerima</th>
                  <th className="text-right px-4 py-2.5">Nominal</th>
                  <th className="text-center px-4 py-2.5">Status</th>
                  <th className="text-right px-4 py-2.5">Persetujuan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {expenses.map((ex) => {
                  const isSelf = ex.pengaju_id === user.id;
                  return (
                    <tr key={ex.id}>
                      <td className="px-4 py-2.5">
                        <div className="font-mono-num font-bold">{ex.no_pengajuan}</div>
                        <div className="text-[10px] text-slate-500">{formatDate(ex.tanggal)} • Pengaju: {ex.pengaju_nama}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-bold">{ex.unit_kode}</div>
                        <div className="text-[10px] text-slate-500">{ex.kategori}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">{ex.deskripsi}</div>
                        <div className="text-[10px] text-slate-500">Penerima: {ex.penerima} ({ex.metode_pembayaran})</div>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-bold text-rose-700">{formatRp(ex.nominal)}</td>
                      <td className="px-4 py-2.5 text-center">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${ex.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800' : ex.status === 'PENDING_APPROVAL' ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-700'}`}>
                          {ex.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        {ex.status === 'PENDING_APPROVAL' && hasPerm(user, 'pengeluaran:approve') && !isArchived ? (
                          isSelf ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 bg-amber-50 px-2 py-1 rounded-lg border border-amber-200">
                              <ShieldAlert className="w-3.5 h-3.5" /> Tidak bisa setujui sendiri (Pejabat Alternatif)
                            </span>
                          ) : (
                            <div className="space-x-1.5">
                              <button onClick={() => handleDecide(ex, 'APPROVED')} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-700 text-white font-bold cursor-pointer">
                                <CheckCircle2 className="w-3 h-3" /> Setujui
                              </button>
                              <button onClick={() => handleDecide(ex, 'REJECTED')} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold cursor-pointer">
                                <XCircle className="w-3 h-3" /> Tolak
                              </button>
                            </div>
                          )
                        ) : (
                          <span className="text-[11px] text-slate-500">{ex.penyetuju_nama || '-'}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2. BUKU KAS SEKOLAH */}
      {sub === 'kas' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
              <tr>
                <th className="text-left px-4 py-2.5">No. Mutasi &amp; Tgl</th>
                <th className="text-left px-4 py-2.5">Jenis &amp; Metode</th>
                <th className="text-left px-4 py-2.5">Kategori &amp; Keterangan</th>
                <th className="text-left px-4 py-2.5">Unit</th>
                <th className="text-right px-4 py-2.5">Nominal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {kasData.mutasi.map((m: any) => (
                <tr key={m.id}>
                  <td className="px-4 py-2.5 font-mono-num">
                    <div className="font-bold">{m.no_mutasi}</div>
                    <div className="text-[10px] text-slate-500">{formatDate(m.tanggal)}</div>
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${m.jenis_transaksi === 'PENERIMAAN' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-700'}`}>
                      {m.jenis_transaksi}
                    </span>
                    <span className="ml-1.5 text-[10px] font-semibold text-slate-500">{m.metode}</span>
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="font-semibold text-slate-900">{m.kategori}</div>
                    <div className="text-[11px] text-slate-500">{m.keterangan}</div>
                  </td>
                  <td className="px-4 py-2.5 font-mono-num">{m.unit_kode || 'YAYASAN'}</td>
                  <td className={`px-4 py-2.5 text-right font-mono-num font-bold ${m.jenis_transaksi === 'PENERIMAAN' ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {m.jenis_transaksi === 'PENERIMAAN' ? '+' : '-'}{formatRp(m.nominal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 3. PENUTUPAN KAS HARIAN */}
      {sub === 'penutupan' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {hasPerm(user, 'kas:close') && !isArchived && (
            <form onSubmit={submitCloseCash} className="bg-white p-5 rounded-2xl border border-slate-200/80 space-y-3 text-xs">
              <h3 className="font-extrabold text-sm text-slate-900">Penutupan Kas Harian (PRD §21.3)</h3>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Tanggal Penutupan</label>
                  <input type="date" value={closeForm.tanggal} onChange={(e) => setCloseForm({ ...closeForm, tanggal: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Saldo Awal Hari Ini</label>
                  <RupiahInput value={closeForm.saldo_awal} onChange={(v) => setCloseForm({ ...closeForm, saldo_awal: v })} />
                </div>
                <div className="col-span-2">
                  <label className="block font-semibold text-slate-600 mb-1">Saldo Fisik Kasir</label>
                  <RupiahInput value={closeForm.saldo_fisik} onChange={(v) => setCloseForm({ ...closeForm, saldo_fisik: v })} />
                </div>
                <div className="col-span-2">
                  <label className="block font-semibold text-slate-600 mb-1">Catatan Pemeriksaan Selisih</label>
                  <input value={closeForm.catatan} onChange={(e) => setCloseForm({ ...closeForm, catatan: e.target.value })} placeholder="Sesuai / catatan selisih..." className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
              </div>
              <button type="submit" className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold cursor-pointer">
                Tutup Buku Kas Harian
              </button>
            </form>
          )}
          <div className="bg-white p-5 rounded-2xl border border-slate-200/80 space-y-2.5 text-xs">
            <h4 className="font-extrabold text-sm">Riwayat Penutupan Kas</h4>
            {kasData.penutupan_kas.length === 0 ? (
              <p className="text-slate-400 py-8 text-center">Belum ada catatan penutupan kas harian.</p>
            ) : (
              kasData.penutupan_kas.map((pk: any) => (
                <div key={pk.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="flex justify-between font-bold">
                    <span>{formatDate(pk.tanggal)}</span>
                    <span className={pk.selisih === 0 ? 'text-emerald-700' : 'text-rose-700'}>Selisih: {formatRp(pk.selisih)}</span>
                  </div>
                  <div className="text-slate-600">
                    Sistem: {formatRp(pk.saldo_akhir_sistem)} • Fisik: {formatRp(pk.saldo_fisik)} • Ditutup oleh: {pk.ditutup_oleh_nama}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
      <ConfirmModal config={confirmCfg} onClose={() => setConfirmCfg(null)} />
    </div>
  );
};
