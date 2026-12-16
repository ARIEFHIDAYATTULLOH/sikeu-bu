import React, { useEffect, useState } from 'react';
import {
  Wallet,
  TrendingUp,
  TrendingDown,
  AlertCircle,
  PiggyBank,
  Users,
  Clock,
  CheckCircle2,
  Building2,
  ArrowRight,
  GraduationCap,
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts';
import { apiFetch, formatDate, formatRp } from '../lib/api';

interface Props {
  tahunAjaranId: string;
  units: any[];
  onNavigate: (tab: string) => void;
}

export const DashboardPage: React.FC<Props> = ({ tahunAjaranId, units, onNavigate }) => {
  const [unitFilter, setUnitFilter] = useState('ALL');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (tahunAjaranId) params.set('tahun_ajaran_id', tahunAjaranId);
    if (unitFilter !== 'ALL') params.set('unit_id', unitFilter);
    apiFetch(`/dashboard?${params.toString()}`)
      .then(setData)
      .finally(() => setLoading(false));
  }, [tahunAjaranId, unitFilter]);

  if (loading || !data) {
    return (
      <div className="space-y-5">
        <div className="h-20 rounded-2xl shimmer-box border border-slate-200/70" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-32 rounded-2xl shimmer-box border border-slate-200/70" />
          ))}
        </div>
        <div className="h-24 rounded-2xl shimmer-box border border-slate-200/70" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="h-72 rounded-2xl shimmer-box border border-slate-200/70" />
          <div className="h-72 rounded-2xl shimmer-box border border-slate-200/70" />
        </div>
      </div>
    );
  }

  const { kpi, pending_transfers, pending_expenses, recent_transactions, unit_summary, monthly_chart } = data;
  const totalKewajiban = Number(kpi.kewajiban_dialokasikan || 0) + Number(kpi.total_piutang || 0);
  const pctPelunasan = totalKewajiban > 0 ? Math.min(100, Math.round((Number(kpi.kewajiban_dialokasikan || 0) / totalKewajiban) * 100)) : 100;

  return (
    <div className="space-y-6">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900">Dashboard Keuangan Yayasan</h2>
          <p className="text-xs text-slate-500">
            Memisahkan secara transparan antara <strong>Penerimaan Kas Aktual</strong>, <strong>Penggunaan Tabungan</strong>, dan <strong>Kewajiban Dialokasikan</strong> (PRD §26.3).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs font-semibold text-slate-600">Filter Unit:</label>
          <select
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value)}
            className="text-xs font-semibold px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          >
            <option value="ALL">Seluruh Unit (6 Unit)</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.kode} — {u.nama}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="kpi-card bg-gradient-to-br from-emerald-900 to-emerald-800 text-white p-5 rounded-2xl shadow-sm border border-emerald-700/40">
          <div className="flex items-center justify-between text-emerald-200 text-xs font-semibold mb-2">
            <span>SALDO KAS SEKOLAH</span>
            <Wallet className="w-5 h-5 text-emerald-300" />
          </div>
          <div className="font-mono-num text-2xl font-extrabold">{formatRp(kpi.saldo_kas)}</div>
          <div className="text-[11px] text-emerald-200/80 mt-2">
            Kas Masuk Aktual: {formatRp(kpi.penerimaan_kas_aktual)}
          </div>
        </div>

        <div className="kpi-card bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold mb-2">
            <span>TOTAL PIUTANG / TUNGGAKAN</span>
            <AlertCircle className="w-5 h-5 text-amber-500" />
          </div>
          <div className="font-mono-num text-2xl font-extrabold text-slate-900">{formatRp(kpi.total_piutang)}</div>
          <div className="text-[11px] text-amber-700 mt-2 font-medium">
            Termasuk piutang tahun lalu &amp; alumni
          </div>
        </div>

        <div className="kpi-card bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold mb-2">
            <span>TOTAL TABUNGAN SISWA</span>
            <PiggyBank className="w-5 h-5 text-teal-600" />
          </div>
          <div className="font-mono-num text-2xl font-extrabold text-slate-900">{formatRp(kpi.total_tabungan_siswa)}</div>
          <div className="text-[11px] text-teal-700 mt-2 font-medium">
            Ledger terpisah • Dipakai bayar: {formatRp(kpi.penggunaan_tabungan)}
          </div>
        </div>

        <div className="kpi-card bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold mb-2">
            <span>PENGELUARAN DISETUJUI</span>
            <TrendingDown className="w-5 h-5 text-rose-500" />
          </div>
          <div className="font-mono-num text-2xl font-extrabold text-slate-900">{formatRp(kpi.pengeluaran_disetujui)}</div>
          <div className="text-[11px] text-slate-500 mt-2">
            Menunggu persetujuan: <strong className="text-amber-700">{pending_expenses.length} pengajuan</strong>
          </div>
        </div>
      </div>

      {/* Indikator Progres Pelunasan Yayasan */}
      <div className="kpi-card bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">Indikator Progres Pelunasan Kewajiban Pendidikan</h3>
            <p className="text-xs text-slate-500">
              Terbayar / Dialokasikan <strong className="font-mono-num text-emerald-700">{formatRp(kpi.kewajiban_dialokasikan)}</strong> dari total kewajiban{' '}
              <strong className="font-mono-num text-slate-800">{formatRp(totalKewajiban)}</strong>
            </p>
          </div>
          <div className="text-right">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono-num font-extrabold text-sm">
              {pctPelunasan}% Lunas
            </span>
          </div>
        </div>
        <div className="w-full h-3 rounded-full bg-slate-100 overflow-hidden border border-slate-200/70">
          <div
            className="progress-fill h-full rounded-full bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-400"
            style={{ width: `${pctPelunasan}%` }}
          />
        </div>
        <div className="flex justify-between text-[11px] text-slate-500 mt-2">
          <span>Terbayar: <strong className="font-mono-num text-emerald-700">{formatRp(kpi.kewajiban_dialokasikan)}</strong></span>
          <span>Sisa Piutang: <strong className="font-mono-num text-amber-700">{formatRp(kpi.total_piutang)}</strong></span>
        </div>
      </div>

      {/* Secondary KPI Strip (PRD §26.1 & §26.3 Transparency) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="kpi-card bg-white px-4 py-3 rounded-xl border border-slate-200/80">
          <div className="text-[11px] font-semibold text-slate-500">Kewajiban Dialokasikan</div>
          <div className="font-mono-num text-base font-bold text-emerald-800 mt-0.5">{formatRp(kpi.kewajiban_dialokasikan)}</div>
        </div>
        <div className="kpi-card bg-white px-4 py-3 rounded-xl border border-slate-200/80">
          <div className="text-[11px] font-semibold text-slate-500">Pembayaran Hari Ini</div>
          <div className="font-mono-num text-base font-bold text-slate-900 mt-0.5">{formatRp(kpi.pembayaran_hari_ini)}</div>
        </div>
        <div className="kpi-card bg-white px-4 py-3 rounded-xl border border-slate-200/80">
          <div className="text-[11px] font-semibold text-slate-500">Pembayaran Bulan Ini</div>
          <div className="font-mono-num text-base font-bold text-slate-900 mt-0.5">{formatRp(kpi.pembayaran_bulan_ini)}</div>
        </div>
        <div className="kpi-card bg-white px-4 py-3 rounded-xl border border-slate-200/80 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-semibold text-slate-500">Siswa Aktif</div>
            <div className="font-mono-num text-base font-bold text-slate-900 mt-0.5">{kpi.jumlah_siswa_aktif}</div>
          </div>
          <Users className="w-5 h-5 text-emerald-600" />
        </div>
        <div className="kpi-card bg-white px-4 py-3 rounded-xl border border-slate-200/80 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-semibold text-slate-500">Alumni Terdaftar</div>
            <div className="font-mono-num text-base font-bold text-slate-900 mt-0.5">{kpi.jumlah_alumni}</div>
          </div>
          <GraduationCap className="w-5 h-5 text-indigo-600" />
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-600" /> Arus Kas Bulanan (Pemasukan vs Pengeluaran)
            </h3>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthly_chart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="bulan" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                <Tooltip formatter={(val: any) => formatRp(val)} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="pemasukan" name="Pemasukan Kas" fill="#047857" radius={[6, 6, 0, 0]} />
                <Bar dataKey="pengeluaran" name="Pengeluaran" fill="#e11d48" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-emerald-600" /> Penerimaan Kas vs Tunggakan per Unit
            </h3>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={unit_summary}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="kode" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                <Tooltip formatter={(val: any) => formatRp(val)} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="penerimaan_kas" name="Penerimaan Kas" fill="#0f766e" radius={[6, 6, 0, 0]} />
                <Bar dataKey="tunggakan" name="Tunggakan" fill="#d97706" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Action Queues: Pending Transfer + Pending Expenses */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-600" /> Transfer Menunggu Verifikasi ({pending_transfers.length})
            </h3>
            <button
              onClick={() => onNavigate('transaksi')}
              className="text-xs font-semibold text-emerald-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              Proses <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {pending_transfers.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">Tidak ada transfer pending.</div>
          ) : (
            <div className="space-y-2">
              {pending_transfers.map((tr: any) => (
                <div key={tr.id} className="flex items-center justify-between p-3 rounded-xl bg-amber-50/70 border border-amber-200/70 text-xs">
                  <div>
                    <div className="font-bold text-slate-900">{tr.siswa_nama} <span className="text-slate-500">({tr.unit_kode})</span></div>
                    <div className="text-[11px] text-slate-500 font-mono-num">{tr.no_transaksi} • {formatDate(tr.tanggal)}</div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono-num font-bold text-amber-800">{formatRp(tr.total_bayar)}</div>
                    <span className="text-[10px] font-bold text-amber-700">PENDING</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-indigo-600" /> Pengeluaran Menunggu Persetujuan ({pending_expenses.length})
            </h3>
            <button
              onClick={() => onNavigate('kas')}
              className="text-xs font-semibold text-emerald-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              Tinjau <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {pending_expenses.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">Tidak ada pengajuan pending.</div>
          ) : (
            <div className="space-y-2">
              {pending_expenses.map((ex: any) => (
                <div key={ex.id} className="flex items-center justify-between p-3 rounded-xl bg-indigo-50/60 border border-indigo-200/70 text-xs">
                  <div>
                    <div className="font-bold text-slate-900">{ex.deskripsi}</div>
                    <div className="text-[11px] text-slate-500">
                      {ex.unit_kode} • {ex.kategori} • Pengaju: {ex.pengaju_nama}
                    </div>
                  </div>
                  <div className="font-mono-num font-bold text-indigo-800 shrink-0 ml-2">{formatRp(ex.nominal)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Unit Summary Table + Recent Transactions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 font-bold text-sm text-slate-900">
            Ringkasan Keuangan 6 Unit Pendidikan
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                <tr>
                  <th className="text-left px-4 py-2.5">Unit Pendidikan</th>
                  <th className="text-center px-3 py-2.5">Siswa</th>
                  <th className="text-right px-4 py-2.5">Kas Masuk</th>
                  <th className="text-right px-4 py-2.5">Pengeluaran</th>
                  <th className="text-right px-4 py-2.5">Tunggakan</th>
                  <th className="text-left px-4 py-2.5 w-36">Progres Lunas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {unit_summary.map((u: any) => {
                  const unitTot = Number(u.penerimaan_kas || 0) + Number(u.tunggakan || 0);
                  const unitPct = unitTot > 0 ? Math.min(100, Math.round((Number(u.penerimaan_kas || 0) / unitTot) * 100)) : 100;
                  return (
                  <tr key={u.unit_id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-4 py-2.5">
                      <span className="font-mono-num text-[11px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded mr-2">
                        {u.kode}
                      </span>
                      <span className="font-semibold text-slate-800">{u.nama}</span>
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono-num">{u.siswa_aktif}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-emerald-700">{formatRp(u.penerimaan_kas)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-rose-700">{formatRp(u.pengeluaran)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-amber-700">{formatRp(u.tunggakan)}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div className="progress-fill h-full rounded-full bg-emerald-600" style={{ width: `${unitPct}%` }} />
                        </div>
                        <span className="font-mono-num text-[10px] font-bold text-slate-600 w-8 text-right">{unitPct}%</span>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 font-bold text-sm text-slate-900">
            Transaksi Terbaru
          </div>
          <div className="divide-y divide-slate-100">
            {recent_transactions.map((tr: any) => (
              <div key={tr.id} className="px-4 py-3 flex items-center justify-between text-xs">
                <div className="min-w-0 pr-2">
                  <div className="font-bold text-slate-800 truncate">{tr.siswa_nama}</div>
                  <div className="text-[11px] text-slate-500 font-mono-num truncate">{tr.no_transaksi}</div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono-num font-bold text-slate-900">{formatRp(tr.total_bayar)}</div>
                  <span
                    className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      tr.status === 'SUCCESS'
                        ? 'bg-emerald-100 text-emerald-800'
                        : tr.status === 'PENDING_VERIFICATION'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {tr.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
