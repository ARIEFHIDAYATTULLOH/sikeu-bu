import React, { useEffect, useState } from 'react';
import { Tags, Percent, ReceiptText, Calculator, History, Plus, FileSpreadsheet } from 'lucide-react';
import { apiFetch, AuthUser, downloadWithAuth, formatDate, formatRp, hasPerm } from '../lib/api';

interface Props {
  user: AuthUser;
  tahunAjaranId: string;
  isArchived: boolean;
  onNotify: (msg: string, isErr?: boolean) => void;
}

export const BillingPage: React.FC<Props> = ({ user, tahunAjaranId, isArchived, onNotify }) => {
  const [sub, setSub] = useState<'tarif' | 'potongan' | 'tagihan' | 'paket'>('tagihan');
  const [tarifs, setTarifs] = useState<any[]>([]);
  const [potongans, setPotongans] = useState<any[]>([]);
  const [tagihans, setTagihans] = useState<any[]>([]);
  const [siswaList, setSiswaList] = useState<any[]>([]);
  const [riwayatTarif, setRiwayatTarif] = useState<any[] | null>(null);

  const [editTarifModal, setEditTarifModal] = useState<any>(null);
  const [editTarifForm, setEditTarifForm] = useState({ nominal: 0, tanggal_efektif: '2027-01-01', alasan: '' });

  const [potForm, setPotForm] = useState({
    siswa_id: '',
    kategori: 'YATIM',
    tipe_potongan: 'PERSEN',
    nilai_potongan: 50,
    berlaku_spp: true,
    berlaku_bangunan: true,
    alasan: '',
  });

  const [sppGen, setSppGen] = useState({ siswa_id: '', bulan_mulai: '2026-07', bulan_selesai: '2027-06', nominal_spp: 0 });

  const [paketForm, setPaketForm] = useState({
    siswa_id: '',
    spp_bulanan: 250000,
    jumlah_bulan_spp: 12,
    uang_bangunan: 1500000,
    uang_pangkal: 470000,
    jumlah_cicilan: 3,
    apply_diskon_pelunasan: false,
    tanggal_mulai_cicilan: '2026-07-10',
  });
  const [paketResult, setPaketResult] = useState<any>(null);

  async function loadAll() {
    const [tf, pt, tg, sw] = await Promise.all([
      apiFetch(`/tarif?tahun_ajaran_id=${tahunAjaranId}`),
      apiFetch(`/potongan?tahun_ajaran_id=${tahunAjaranId}`),
      apiFetch(`/tagihan?tahun_ajaran_id=${tahunAjaranId}`),
      apiFetch('/siswa'),
    ]);
    setTarifs(tf);
    setPotongans(pt);
    setTagihans(tg);
    setSiswaList(sw);
  }

  useEffect(() => {
    loadAll().catch((e) => onNotify(e.message, true));
  }, [tahunAjaranId]);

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

  async function submitGenerateSpp(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch('/tagihan/generate-spp', {
        method: 'POST',
        body: JSON.stringify({ ...sppGen, tahun_ajaran_id: tahunAjaranId }),
      });
      onNotify(`Berhasil menerbitkan ${res.created_count} tagihan SPP bulanan.`);
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function submitGeneratePaket(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch('/tagihan/generate-paket', {
        method: 'POST',
        body: JSON.stringify({ ...paketForm, tahun_ajaran_id: tahunAjaranId }),
      });
      setPaketResult(res);
      onNotify(`Paket cicilan ${res.termin} termin (${res.paket_id}) berhasil diterbitkan!`);
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2 bg-white p-2.5 rounded-2xl border border-slate-200/80 shadow-xs">
        {[
          { id: 'tagihan', label: 'Tagihan & Generator SPP', icon: ReceiptText },
          { id: 'paket', label: 'Paket Tahunan & Cicilan (1–6)', icon: Calculator },
          { id: 'tarif', label: 'Matriks Tarif Pendidikan', icon: Tags },
          { id: 'potongan', label: 'Potongan & Keringanan', icon: Percent },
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

      {/* 1. TAGIHAN & GENERATOR SPP BULANAN */}
      {sub === 'tagihan' && (
        <div className="space-y-4">
          {hasPerm(user, 'tagihan:write') && !isArchived && (
            <form onSubmit={submitGenerateSpp} className="bg-white p-4 rounded-2xl border border-slate-200/80 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-sm text-slate-900">Terbitkan Tagihan SPP Bulanan (PRD §16)</h3>
                  <p className="text-xs text-slate-500">Otomatis mengikuti periode tahun ajaran (Jul–Jun), prorata untuk siswa masuk tengah tahun, dan menerapkan potongan aktif.</p>
                </div>
                <button
                  type="button"
                  onClick={() => downloadWithAuth(`/excel/template/piutang?tahun_ajaran_id=${tahunAjaranId}`)}
                  className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Template Impor Piutang Lama
                </button>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 text-xs items-end">
                <div className="col-span-2">
                  <label className="block font-semibold text-slate-600 mb-1">Pilih Siswa</label>
                  <select value={sppGen.siswa_id} onChange={(e) => setSppGen({ ...sppGen, siswa_id: e.target.value })} required className="w-full px-3 py-2 rounded-xl border border-slate-200">
                    <option value="">-- Pilih Siswa --</option>
                    {siswaList.map((s) => (
                      <option key={s.id} value={s.id}>{s.nis} — {s.nama_lengkap} ({s.unit_kode})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Mulai Bulan</label>
                  <input type="month" value={sppGen.bulan_mulai} onChange={(e) => setSppGen({ ...sppGen, bulan_mulai: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Sampai Bulan</label>
                  <input type="month" value={sppGen.bulan_selesai} onChange={(e) => setSppGen({ ...sppGen, bulan_selesai: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
                <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer">
                  Terbitkan SPP
                </button>
              </div>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <div className="overflow-x-auto max-h-[520px]">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[11px] sticky top-0">
                  <tr>
                    <th className="text-left px-4 py-2.5">Siswa</th>
                    <th className="text-left px-4 py-2.5">Komponen &amp; Periode</th>
                    <th className="text-left px-4 py-2.5">Jatuh Tempo</th>
                    <th className="text-right px-4 py-2.5">Potongan</th>
                    <th className="text-right px-4 py-2.5">Tagihan</th>
                    <th className="text-right px-4 py-2.5">Terbayar</th>
                    <th className="text-right px-4 py-2.5">Sisa</th>
                    <th className="text-center px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tagihans.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5">
                        <div className="font-bold text-slate-900">{t.siswa_nama}</div>
                        <div className="text-[10px] text-slate-500">{t.unit_kode} • {t.nama_kelas || '-'} • {t.tahun_ajaran}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-800">{t.periode_label}</div>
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
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 2. PAKET TAHUNAN & CICILAN 1–6 TERMIN (PRD §17) */}
      {sub === 'paket' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form onSubmit={submitGeneratePaket} className="bg-white p-5 rounded-2xl border border-slate-200/80 space-y-4 text-xs">
            <div>
              <h3 className="font-extrabold text-sm text-slate-900">Kalkulator &amp; Penerbitan Paket Tahunan / Cicilan (PRD §17)</h3>
              <p className="text-slate-500 mt-0.5">
                Menggabungkan SPP (sesuai bulan berlaku) + Uang Bangunan + Uang Pangkal, lalu dibagi 1–6 cicilan. Sisa pembulatan otomatis ditempatkan di cicilan terakhir.
              </p>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Siswa</label>
              <select value={paketForm.siswa_id} onChange={(e) => setPaketForm({ ...paketForm, siswa_id: e.target.value })} required className="w-full px-3 py-2 rounded-xl border border-slate-200">
                <option value="">-- Pilih Siswa --</option>
                {siswaList.filter((s) => s.status === 'AKTIF').map((s) => (
                  <option key={s.id} value={s.id}>{s.nis} — {s.nama_lengkap} ({s.unit_kode})</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">SPP per Bulan (Rp)</label>
                <input type="number" value={paketForm.spp_bulanan} onChange={(e) => setPaketForm({ ...paketForm, spp_bulanan: Number(e.target.value) })} className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono-num" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Jumlah Bulan SPP (1–12)</label>
                <input type="number" min={1} max={12} value={paketForm.jumlah_bulan_spp} onChange={(e) => setPaketForm({ ...paketForm, jumlah_bulan_spp: Number(e.target.value) })} className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono-num" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Uang Bangunan (Rp)</label>
                <input type="number" value={paketForm.uang_bangunan} onChange={(e) => setPaketForm({ ...paketForm, uang_bangunan: Number(e.target.value) })} className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono-num" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Uang Pangkal (Rp — Tanpa Potongan Khusus)</label>
                <input type="number" value={paketForm.uang_pangkal} onChange={(e) => setPaketForm({ ...paketForm, uang_pangkal: Number(e.target.value) })} className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono-num" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Jumlah Cicilan (1–6 Termin)</label>
                <select value={paketForm.jumlah_cicilan} onChange={(e) => setPaketForm({ ...paketForm, jumlah_cicilan: Number(e.target.value) })} className="w-full px-3 py-2 rounded-xl border border-slate-200">
                  {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}x {n === 1 ? '(Pelunasan Sekaligus)' : 'Cicilan'}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Mulai Jatuh Tempo</label>
                <input type="date" value={paketForm.tanggal_mulai_cicilan} onChange={(e) => setPaketForm({ ...paketForm, tanggal_mulai_cicilan: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
            </div>
            {paketForm.jumlah_cicilan === 1 && paketForm.jumlah_bulan_spp === 12 && (
              <label className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 font-semibold text-emerald-900">
                <input type="checkbox" checked={paketForm.apply_diskon_pelunasan} onChange={(e) => setPaketForm({ ...paketForm, apply_diskon_pelunasan: e.target.checked })} />
                Terapkan Diskon Pelunasan (PRD §15.1 — berlaku untuk SPP 12 bln &amp; Uang Bangunan)
              </label>
            )}
            <button disabled={isArchived} type="submit" className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer disabled:opacity-50">
              Terbitkan Paket &amp; Jadwal Cicilan
            </button>
          </form>

          <div className="bg-white p-5 rounded-2xl border border-slate-200/80 space-y-3 text-xs">
            <h4 className="font-extrabold text-sm text-slate-900">Simulasi &amp; Hasil Pembagian Termin</h4>
            {(() => {
              const tot = paketForm.spp_bulanan * paketForm.jumlah_bulan_spp + paketForm.uang_bangunan + paketForm.uang_pangkal;
              const base = Math.floor(tot / paketForm.jumlah_cicilan);
              const rem = tot - base * paketForm.jumlah_cicilan;
              return (
                <div className="space-y-2">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                    <div className="flex justify-between"><span>SPP ({paketForm.jumlah_bulan_spp} bln)</span><strong className="font-mono-num">{formatRp(paketForm.spp_bulanan * paketForm.jumlah_bulan_spp)}</strong></div>
                    <div className="flex justify-between"><span>Uang Bangunan</span><strong className="font-mono-num">{formatRp(paketForm.uang_bangunan)}</strong></div>
                    <div className="flex justify-between"><span>Uang Pangkal</span><strong className="font-mono-num">{formatRp(paketForm.uang_pangkal)}</strong></div>
                    <div className="flex justify-between pt-2 border-t border-slate-200 text-sm font-extrabold text-emerald-900">
                      <span>Total Paket Bruto</span><span className="font-mono-num">{formatRp(tot)}</span>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {Array.from({ length: paketForm.jumlah_cicilan }).map((_, i) => {
                      const isLast = i === paketForm.jumlah_cicilan - 1;
                      return (
                        <div key={i} className="flex justify-between items-center p-2.5 rounded-xl border border-slate-200">
                          <span className="font-bold">Termin {i + 1} / {paketForm.jumlah_cicilan} {isLast && rem > 0 ? '(+ Sisa Pembulatan)' : ''}</span>
                          <span className="font-mono-num font-extrabold text-slate-900">{formatRp(isLast ? base + rem : base)}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
            {paketResult && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-semibold">
                Paket <strong>{paketResult.paket_id}</strong> berhasil diterbitkan! Total Netto setelah potongan: <strong className="font-mono-num">{formatRp(paketResult.total_net)}</strong>.
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. MATRIKS TARIF PENDIDIKAN (PRD §14) */}
      {sub === 'tarif' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100">
            <h3 className="font-bold text-sm text-slate-900">Matriks Tarif Pendidikan (Unit × Jenjang × Level Orang Tua × Jenis)</h3>
            <p className="text-xs text-slate-500">Perubahan tarif wajib mencantumkan tanggal efektif &amp; alasan dan tidak mengubah tagihan lama secara otomatis.</p>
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

      {/* 4. POTONGAN & KERINGANAN (PRD §15) */}
      {sub === 'potongan' && (
        <div className="space-y-4">
          {hasPerm(user, 'potongan:manage') && !isArchived && (
            <form onSubmit={submitPotongan} className="bg-white p-4 rounded-2xl border border-slate-200/80 grid grid-cols-2 md:grid-cols-6 gap-2.5 text-xs items-end">
              <div className="col-span-2">
                <label className="block font-semibold text-slate-600 mb-1">Siswa</label>
                <select value={potForm.siswa_id} onChange={(e) => setPotForm({ ...potForm, siswa_id: e.target.value })} required className="w-full px-3 py-2 rounded-xl border border-slate-200">
                  <option value="">-- Pilih Siswa --</option>
                  {siswaList.map((s) => <option key={s.id} value={s.id}>{s.nis} — {s.nama_lengkap}</option>)}
                </select>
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
                <input type="number" value={potForm.nilai_potongan} onChange={(e) => setPotForm({ ...potForm, nilai_potongan: Number(e.target.value) })} required className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono-num" />
              </div>
              <div className="col-span-2 md:col-span-4">
                <label className="block font-semibold text-slate-600 mb-1">Alasan &amp; Dasar Persetujuan *</label>
                <input value={potForm.alasan} onChange={(e) => setPotForm({ ...potForm, alasan: e.target.value })} required placeholder="No. SK / Keterangan keringanan..." className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div className="col-span-2 flex justify-end">
                <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 text-white font-bold cursor-pointer">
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
                    <td className="px-4 py-2.5 text-slate-600">SPP &amp; Uang Bangunan (Uang Pangkal dikecualikan)</td>
                    <td className="px-4 py-2.5 text-slate-600">{p.alasan} — <span className="font-semibold">{p.penyetuju_nama}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Edit Tarif Modal */}
      {editTarifModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop">
          <form onSubmit={submitEditTarif} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 text-xs shadow-2xl animate-modal-enter">
            <h3 className="font-extrabold text-sm">Ubah Tarif ({editTarifModal.unit_kode} • {editTarifModal.jenis_nama})</h3>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Nominal Baru (Rp)</label>
              <input type="number" value={editTarifForm.nominal} onChange={(e) => setEditTarifForm({ ...editTarifForm, nominal: Number(e.target.value) })} required className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono-num" />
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
