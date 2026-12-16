import React, { useEffect, useState } from 'react';
import { GraduationCap, Printer, PiggyBank, AlertCircle, CheckCircle2 } from 'lucide-react';
import { apiFetch, formatDate, formatRp } from '../lib/api';

export const ParentPortalPage: React.FC<{ onOpenReceipt: (kwitansiId: string) => void }> = ({ onOpenReceipt }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch('/portal-ortu')
      .then(setData)
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="space-y-5">
        <div className="h-32 rounded-2xl shimmer-box" />
        <div className="h-72 rounded-2xl shimmer-box" />
      </div>
    );
  }
  if (!data?.orang_tua) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-600">
        Akun Anda belum terhubung ke data orang tua/wali. Hubungi administrasi Yayasan Keluarga Muslim.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Welcome Banner */}
      <div className="bg-gradient-to-r from-emerald-900 to-teal-800 text-white p-6 rounded-2xl shadow-sm flex items-center gap-4">
        <div className="w-16 h-16 rounded-2xl bg-white p-1.5 flex items-center justify-center shadow-lg shrink-0">
          <img src="/logo-bu.png" alt="Logo Bustanul Ulum" className="w-full h-full object-contain" />
        </div>
        <div>
          <div className="text-xs uppercase tracking-wider text-emerald-200 font-bold">Portal Orang Tua / Wali — SIKEU-BU</div>
          <h2 className="text-xl sm:text-2xl font-extrabold mt-0.5">Assalamu&apos;alaikum, {data.orang_tua.nama_lengkap}</h2>
          <p className="text-xs text-emerald-100/85 mt-1">
            Terhubung dengan <strong>{data.anak.length} anak</strong> (termasuk riwayat alumni). Anda hanya dapat melihat informasi keuangan putra/putri Anda sendiri.
          </p>
        </div>
      </div>

      {/* Each Linked Child Card */}
      {data.anak.map((child: any) => {
        const totTagihan = (child.tagihan || []).reduce((s: number, t: any) => s + Number(t.nominal_tagihan || 0), 0);
        const totTerbayar = (child.tagihan || []).reduce((s: number, t: any) => s + Number(t.nominal_terbayar || 0), 0);
        const childPct = totTagihan > 0 ? Math.min(100, Math.round((totTerbayar / totTagihan) * 100)) : 100;
        return (
        <div key={child.id} className="kpi-card bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
          <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center">
                <GraduationCap className="w-6 h-6" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-extrabold text-base text-slate-900">{child.nama_lengkap}</h3>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${child.status === 'AKTIF' ? 'bg-emerald-100 text-emerald-800' : 'bg-indigo-100 text-indigo-800'}`}>
                    {child.status}
                  </span>
                </div>
                <div className="text-xs text-slate-500">
                  NIS {child.nis} • {child.unit_nama} • Jenjang {child.jenjang_nama} • Kelas {child.nama_kelas || '-'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-4 text-xs">
              <div className="px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-200">
                <div className="text-[10px] font-bold text-amber-700 flex items-center gap-1"><AlertCircle className="w-3 h-3" /> Total Tunggakan</div>
                <div className="font-mono-num font-extrabold text-sm text-amber-900">{formatRp(child.total_tunggakan)}</div>
              </div>
              <div className="px-3.5 py-2 rounded-xl bg-teal-50 border border-teal-200">
                <div className="text-[10px] font-bold text-teal-700 flex items-center gap-1"><PiggyBank className="w-3 h-3" /> Saldo Tabungan</div>
                <div className="font-mono-num font-extrabold text-sm text-teal-900">{formatRp(child.saldo_tabungan)}</div>
              </div>
            </div>
          </div>

          {/* Indikator Progres Pelunasan Anak */}
          <div className="px-6 py-3 bg-white border-b border-slate-100">
            <div className="flex items-center justify-between text-[11px] mb-1.5">
              <span className="font-semibold text-slate-600">
                Progres Pelunasan Tagihan ({formatRp(totTerbayar)} / {formatRp(totTagihan)})
              </span>
              <span className="font-mono-num font-extrabold text-emerald-700">{childPct}% Lunas</span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
              <div
                className="progress-fill h-full rounded-full bg-gradient-to-r from-emerald-600 to-teal-400"
                style={{ width: `${childPct}%` }}
              />
            </div>
          </div>

          <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
            {/* Tagihan */}
            <div>
              <h4 className="font-bold text-slate-800 mb-2">Rincian Tagihan &amp; Tunggakan</h4>
              <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-xl">
                <table className="w-full">
                  <thead className="bg-slate-50 sticky top-0 text-[11px] text-slate-600">
                    <tr>
                      <th className="text-left px-3 py-2">Periode</th>
                      <th className="text-right px-3 py-2">Tagihan</th>
                      <th className="text-right px-3 py-2">Sisa</th>
                      <th className="text-center px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {child.tagihan.map((t: any) => (
                      <tr key={t.id}>
                        <td className="px-3 py-2">
                          <div className="font-semibold text-slate-900">{t.periode_label}</div>
                          <div className="text-[10px] text-slate-500">TA {t.tahun_ajaran} • JT {formatDate(t.jatuh_tempo)}</div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono-num">{formatRp(t.nominal_tagihan)}</td>
                        <td className="px-3 py-2 text-right font-mono-num font-bold text-amber-700">{formatRp(t.sisa_tagihan)}</td>
                        <td className="px-3 py-2 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${t.status === 'LUNAS' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                            {t.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Riwayat Pembayaran & Kwitansi */}
            <div>
              <h4 className="font-bold text-slate-800 mb-2">Riwayat Pembayaran &amp; Unduh Kwitansi</h4>
              {child.transaksi.length === 0 ? (
                <div className="p-6 text-center text-slate-400 border border-dashed border-slate-200 rounded-xl">
                  Belum ada transaksi pembayaran tercatat.
                </div>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {child.transaksi.map((tr: any) => (
                    <div key={tr.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between">
                      <div>
                        <div className="font-bold text-slate-900 flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          <span className="font-mono-num">{formatRp(tr.total_bayar)}</span>
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono-num">{tr.no_transaksi} • {formatDate(tr.tanggal)}</div>
                      </div>
                      {tr.kwitansi_id && (
                        <button
                          onClick={() => onOpenReceipt(tr.kwitansi_id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" /> Kwitansi PDF
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
        );
      })}
    </div>
  );
};
