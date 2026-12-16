import React, { useEffect, useState } from 'react';
import { MessageCircle, ExternalLink, CheckCircle2, X, Copy } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface Props {
  transaksiId: string;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export const WhatsAppModal: React.FC<Props> = ({ transaksiId, onClose, onNotify }) => {
  const [waData, setWaData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch('/whatsapp/prepare', {
      method: 'POST',
      body: JSON.stringify({ transaksi_id: transaksiId }),
    })
      .then(setWaData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [transaksiId]);

  async function markStatus(status: 'OPENED' | 'CONFIRMED_SENT') {
    if (!waData) return;
    await apiFetch(`/whatsapp/${waData.id}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status }),
    });
    setWaData({ ...waData, status });
    if (status === 'CONFIRMED_SENT') {
      onNotify('Pengiriman WhatsApp dikonfirmasi terkirim dan dicatat ke log.');
    }
  }

  function openWhatsAppWeb() {
    if (!waData) return;
    window.open(waData.wa_url, '_blank', 'noopener,noreferrer');
    markStatus('OPENED');
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-backdrop">
      <div className="bg-white rounded-2xl max-w-xl w-full shadow-2xl overflow-hidden animate-modal-enter">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-emerald-950 text-white">
          <div className="flex items-center gap-2.5">
            <MessageCircle className="w-5 h-5 text-emerald-400" />
            <div>
              <h3 className="font-bold text-sm">Kirim Notifikasi via WhatsApp Web (Gratis / Semi-Manual)</h3>
              <p className="text-[11px] text-emerald-200">PRD §24: Status tracking Prepared → Opened → Confirmed Sent</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {loading && (
            <div className="space-y-3 py-2">
              <div className="h-10 rounded-xl shimmer-box" />
              <div className="h-44 rounded-xl shimmer-box" />
            </div>
          )}
          {error && <div className="p-3 rounded-lg bg-red-50 text-red-700 text-sm">{error}</div>}
          {waData && (
            <>
              <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs">
                <div>
                  <span className="text-slate-500">Nomor WhatsApp Orang Tua: </span>
                  <strong className="font-mono-num text-slate-900">{waData.no_whatsapp || 'Belum terdaftar'}</strong>
                </div>
                <span
                  className={`px-2.5 py-0.5 rounded-full font-bold text-[11px] ${
                    waData.status === 'CONFIRMED_SENT'
                      ? 'bg-emerald-100 text-emerald-800'
                      : waData.status === 'OPENED'
                      ? 'bg-blue-100 text-blue-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {waData.status}
                </span>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-700">Isi Pesan Otomatis</label>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(waData.pesan);
                      onNotify('Teks pesan disalin ke clipboard.');
                    }}
                    className="inline-flex items-center gap-1 text-xs text-emerald-700 hover:underline cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> Salin Pesan
                  </button>
                </div>
                <textarea
                  rows={10}
                  value={waData.pesan}
                  onChange={(e) => setWaData({ ...waData, pesan: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 p-3 text-xs font-mono leading-relaxed bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <button
                  onClick={openWhatsAppWeb}
                  disabled={!waData.no_whatsapp}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  <ExternalLink className="w-4 h-4" /> 1. Buka WhatsApp Web
                </button>
                <button
                  onClick={() => markStatus('CONFIRMED_SENT')}
                  disabled={waData.status === 'CONFIRMED_SENT'}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" /> 2. Konfirmasi Sudah Terkirim
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Sesuai PRD §24.3, sistem tidak menganggap pesan terkirim hanya karena WhatsApp Web dibuka. Klik konfirmasi setelah Anda menekan kirim di WhatsApp.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
