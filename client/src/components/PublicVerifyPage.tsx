import React, { useEffect, useState } from 'react';
import { ShieldCheck, ShieldX, ArrowLeft, Lock } from 'lucide-react';
import { formatDate, formatRp } from '../lib/api';

export const PublicVerifyPage: React.FC<{ token: string }> = ({ token }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/public/verify/${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then(setData)
      .catch(() => setData({ valid: false, status: 'ERROR', message: 'Gagal terhubung ke server verifikasi.' }))
      .finally(() => setLoading(false));
  }, [token]);

  return (
    <div className="min-h-screen bg-gradient-to-br from-emerald-950 via-emerald-900 to-slate-900 flex items-center justify-center p-4">
      <div className="max-w-lg w-full bg-white rounded-2xl shadow-2xl overflow-hidden animate-modal-enter">
        <div className="bg-emerald-900 text-white px-6 py-5 flex items-center gap-3.5">
          <div className="w-13 h-13 rounded-xl bg-white p-1.5 flex items-center justify-center shadow-md shrink-0">
            <img src="/logo-bu.png" alt="Logo Bustanul Ulum" className="w-full h-full object-contain" />
          </div>
          <div>
            <div className="text-xs uppercase tracking-wider text-emerald-200 font-semibold">Verifikasi Resmi SIKEU-BU</div>
            <h1 className="font-extrabold text-base">Yayasan Keluarga Muslim (Bustanul Ulum)</h1>
          </div>
        </div>

        <div className="p-6">
          {loading ? (
            <div className="space-y-3 py-4">
              <div className="h-16 rounded-xl shimmer-box" />
              <div className="h-36 rounded-xl shimmer-box" />
            </div>
          ) : data?.valid ? (
            <div className="space-y-4">
              <div className="flex items-center gap-3 p-4 rounded-xl bg-emerald-50 border border-emerald-200">
                <ShieldCheck className="w-9 h-9 text-emerald-700 shrink-0" />
                <div>
                  <div className="text-sm font-extrabold text-emerald-900">KWITANSI VALID & TERDAFTAR</div>
                  <div className="text-xs text-emerald-700">Dokumen ini sah diterbitkan oleh SIKEU-BU Yayasan Keluarga Muslim.</div>
                </div>
              </div>
              <div className="divide-y divide-slate-100 text-sm border border-slate-200 rounded-xl overflow-hidden">
                <div className="flex justify-between px-4 py-2.5 bg-slate-50">
                  <span className="text-slate-500">Nomor Kwitansi</span>
                  <strong className="font-mono-num text-slate-900">{data.no_kwitansi}</strong>
                </div>
                <div className="flex justify-between px-4 py-2.5">
                  <span className="text-slate-500">Status Dokumen</span>
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">{data.status}</span>
                </div>
                <div className="flex justify-between px-4 py-2.5 bg-slate-50">
                  <span className="text-slate-500">Unit Pendidikan</span>
                  <strong className="text-slate-900 text-right">{data.unit_nama}</strong>
                </div>
                <div className="flex justify-between px-4 py-2.5">
                  <span className="text-slate-500">Tanggal / TA</span>
                  <strong className="text-slate-900">
                    {formatDate(data.tanggal)} ({data.tahun_ajaran})
                  </strong>
                </div>
                <div className="flex justify-between px-4 py-2.5 bg-slate-50">
                  <span className="text-slate-500">Total Nominal</span>
                  <strong className="font-mono-num text-emerald-800 text-base">{formatRp(data.total_nominal)}</strong>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-3 p-4 rounded-xl bg-red-50 border border-red-200">
                <ShieldX className="w-9 h-9 text-red-600 shrink-0" />
                <div>
                  <div className="text-sm font-extrabold text-red-900">
                    STATUS: {data?.status || 'TIDAK VALID'}
                  </div>
                  <div className="text-xs text-red-700">
                    {data?.status === 'CANCELLED'
                      ? 'Kwitansi ini telah DIBATALKAN (Reversal) dan tidak lagi berlaku.'
                      : data?.message || 'Kwitansi tidak ditemukan.'}
                  </div>
                </div>
              </div>
              {data?.no_kwitansi && (
                <div className="text-xs text-slate-600 bg-slate-50 p-3 rounded-lg border border-slate-200">
                  No. Kwitansi: <strong className="font-mono-num">{data.no_kwitansi}</strong> • Unit: {data.unit_nama}
                </div>
              )}
            </div>
          )}

          <div className="mt-5 p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-500 flex items-start gap-2">
            <Lock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
            <span>{data?.catatan_privasi || 'Informasi sensitif siswa dan orang tua dilindungi dan tidak ditampilkan secara publik.'}</span>
          </div>

          <div className="mt-5 text-center">
            <a
              href="/"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:underline"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Aplikasi SIKEU-BU
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
