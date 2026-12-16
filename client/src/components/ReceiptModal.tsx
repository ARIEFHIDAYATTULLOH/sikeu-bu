import React, { useEffect, useState } from 'react';
import { Printer, X, CheckCircle2, AlertTriangle, QrCode, ExternalLink, MessageCircle, Copy, ChevronDown, ChevronUp } from 'lucide-react';
import { apiFetch, formatDate, formatRp } from '../lib/api';

export interface WhatsAppReadyPayload {
  id: string;
  no_whatsapp: string;
  parent_name: string;
  pesan: string;
  wa_url: string;
  status: string;
}

interface Props {
  kwitansiId: string;
  whatsappReady?: WhatsAppReadyPayload | null;
  onNotify?: (msg: string) => void;
  onClose: () => void;
}

function terbilang(n: number): string {
  const num = Math.floor(Math.abs(Number(n) || 0));
  if (num === 0) return 'Nol Rupiah';
  const satuan = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
  const convert = (x: number): string => {
    if (x < 12) return satuan[x];
    if (x < 20) return `${satuan[x - 10]} Belas`;
    if (x < 100) return `${satuan[Math.floor(x / 10)]} Puluh ${convert(x % 10)}`.trim();
    if (x < 200) return `Seratus ${convert(x - 100)}`.trim();
    if (x < 1000) return `${satuan[Math.floor(x / 100)]} Ratus ${convert(x % 100)}`.trim();
    if (x < 2000) return `Seribu ${convert(x - 1000)}`.trim();
    if (x < 1000000) return `${convert(Math.floor(x / 1000))} Ribu ${convert(x % 1000)}`.trim();
    if (x < 1000000000) return `${convert(Math.floor(x / 1000000))} Juta ${convert(x % 1000000)}`.trim();
    return `${convert(Math.floor(x / 1000000000))} Miliar ${convert(x % 1000000000)}`.trim();
  };
  return `${convert(num).replace(/\s+/g, ' ').trim()} Rupiah`;
}

function escapeHtml(str: any): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildF4ReceiptHtml(data: any, cetakCount: number): string {
  const { kwitansi: kw, yayasan, allocations = [], methods = [], tabungan_detail, qr_data_url } = data;
  const origin = window.location.origin;
  const logoBuUrl = `${origin}/logo-bu.png`;
  const unitLogoUrl = kw.unit_logo_url || '';
  const yayasanName = yayasan?.nama_yayasan || 'YAYASAN KELUARGA MUSLIM (BUSTANUL ULUM)';
  const alamat = kw.unit_alamat || yayasan?.alamat || '';
  const telepon = kw.unit_telepon || yayasan?.telepon || '';
  const isTabungan = kw.tipe === 'TABUNGAN';
  const metodeText = methods.length > 0 ? methods.map((m: any) => `${m.metode} (${formatRp(m.nominal)})`).join(' + ') : '';
  const terbilangText = terbilang(kw.total_nominal);

  const rowsHtml =
    isTabungan && tabungan_detail
      ? `<tr>
           <td class="cell bold">${escapeHtml(tabungan_detail.jenis_mutasi)} TABUNGAN</td>
           <td class="cell">${escapeHtml(tabungan_detail.keterangan || tabungan_detail.no_mutasi)}</td>
           <td class="cell right mono bold">${escapeHtml(formatRp(kw.total_nominal))}</td>
         </tr>`
      : allocations.length > 0
      ? allocations
          .map(
            (a: any) => `<tr>
           <td class="cell bold">${escapeHtml(a.jenis_nama)}</td>
           <td class="cell">${escapeHtml(a.periode_label)} <span class="muted">(${escapeHtml(a.ta_tagihan)})</span></td>
           <td class="cell right mono bold">${escapeHtml(formatRp(a.nominal_dialokasikan))}</td>
         </tr>`
          )
          .join('')
      : `<tr>
           <td class="cell bold">Pembayaran Pendidikan</td>
           <td class="cell">${escapeHtml(kw.tahun_ajaran)}</td>
           <td class="cell right mono bold">${escapeHtml(formatRp(kw.total_nominal))}</td>
         </tr>`;

  const renderCopyHtml = (copyLabel: string, isArchive: boolean) => `
    <div class="receipt-card">
      ${isArchive ? `<div class="watermark watermark-arsip"><span>ARSIP</span></div>` : ''}
      ${kw.status === 'CANCELLED' ? `<div class="watermark watermark-cancel"><span>DIBATALKAN</span></div>` : ''}

      <div class="header">
        <div class="brand">
          <div class="logo-box"><img src="${logoBuUrl}" alt="Logo Bustanul Ulum" /></div>
          ${unitLogoUrl ? `<div class="logo-box logo-unit"><img src="${unitLogoUrl}" alt="Logo Unit" /></div>` : ''}
          <div>
            <div class="org-name">${escapeHtml(yayasanName)}</div>
            <div class="unit-name">${escapeHtml(kw.unit_nama)}</div>
            <div class="org-addr">${escapeHtml(alamat)}${telepon ? ` • Telp: ${escapeHtml(telepon)}` : ''}</div>
          </div>
        </div>
        <div class="doc-meta">
          <div class="badge ${isArchive ? 'badge-arsip' : 'badge-ortu'}">${escapeHtml(copyLabel)}</div>
          <div class="doc-no mono">${escapeHtml(kw.no_kwitansi)}</div>
          <div class="doc-date">Tanggal: ${escapeHtml(formatDate(kw.tanggal))}</div>
        </div>
      </div>

      <div class="student-grid">
        <div><span class="lbl">Nama Siswa:</span> <strong>${escapeHtml(kw.siswa_nama)}</strong></div>
        <div><span class="lbl">NIS / ID:</span> <strong class="mono">${escapeHtml(kw.nis)}</strong></div>
        <div><span class="lbl">Kelas:</span> <strong>${escapeHtml(kw.nama_kelas || '-')}</strong></div>
        <div><span class="lbl">Tahun Ajaran:</span> <strong>${escapeHtml(kw.tahun_ajaran)}</strong></div>
      </div>

      <table class="items-table">
        <thead>
          <tr>
            <th style="width: 30%;">Rincian ${isTabungan ? 'Tabungan' : 'Pembayaran'}</th>
            <th style="width: 48%;">Periode / Keterangan</th>
            <th class="right" style="width: 22%;">Nominal</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <div class="terbilang-box">
        <span class="lbl">Terbilang:</span> <em>${escapeHtml(terbilangText)}</em>
      </div>

      <div class="footer">
        <div class="totals">
          ${metodeText ? `<div class="line"><span class="lbl">Metode:</span> <strong>${escapeHtml(metodeText)}</strong></div>` : ''}
          <div class="total-main">
            Total ${isTabungan ? 'Mutasi' : 'Pembayaran'}: <span class="mono">${escapeHtml(formatRp(kw.total_nominal))}</span>
          </div>
          <div class="line">
            <span class="lbl">${isTabungan ? 'Saldo Tabungan Akhir:' : 'Sisa Kewajiban Saat Ini:'}</span>
            <strong class="mono">${escapeHtml(formatRp(kw.sisa_kewajiban))}</strong>
          </div>
          <div class="footnote">
            Cetakan ke-${cetakCount} • Status: ${escapeHtml(kw.status)} • Dokumen sah diterbitkan oleh SIKEU-BU
          </div>
        </div>

        <div class="sign-qr">
          <div class="sign-box">
            <div class="sign-role">Petugas Penerima</div>
            <div class="sign-space"></div>
            <div class="sign-name">${escapeHtml(kw.petugas_nama)}</div>
          </div>
          ${
            qr_data_url
              ? `<div class="qr-box">
                   <img src="${qr_data_url}" alt="QR Verifikasi" />
                   <div class="qr-lbl">Verifikasi QR</div>
                 </div>`
              : ''
          }
        </div>
      </div>
    </div>
  `;

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <title>Kwitansi ${escapeHtml(kw.no_kwitansi)}</title>
  <style>
    @page {
      size: 215mm 330mm;
      margin: 8mm 10mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #0f172a;
      font-family: 'Segoe UI', Arial, Helvetica, sans-serif;
      font-size: 11px;
      line-height: 1.38;
    }
    .page-wrap {
      width: 100%;
    }
    .receipt-card {
      position: relative;
      border: 1.8px solid #064e3b;
      border-radius: 8px;
      padding: 12px 15px;
      background: #ffffff;
      overflow: hidden;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .cut-line {
      position: relative;
      border-top: 1.5px dashed #94a3b8;
      margin: 14px 0;
      text-align: center;
    }
    .cut-line span {
      position: relative;
      top: -8px;
      background: #ffffff;
      padding: 0 10px;
      font-size: 9px;
      font-weight: 700;
      color: #64748b;
      letter-spacing: 0.08em;
    }
    .watermark {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
      z-index: 0;
    }
    .watermark span {
      font-size: 54px;
      font-weight: 900;
      letter-spacing: 0.3em;
      transform: rotate(-14deg);
      padding: 6px 26px;
      border-radius: 8px;
    }
    .watermark-arsip span {
      color: rgba(6, 78, 59, 0.085);
      border: 6px solid rgba(6, 78, 59, 0.085);
    }
    .watermark-cancel span {
      color: rgba(185, 28, 28, 0.18);
      border: 6px solid rgba(185, 28, 28, 0.18);
    }
    .header, .student-grid, .items-table, .terbilang-box, .footer {
      position: relative;
      z-index: 1;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      border-bottom: 2px solid #064e3b;
      padding-bottom: 9px;
      margin-bottom: 9px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .logo-box {
      width: 48px;
      height: 48px;
      border: 1px solid #a7f3d0;
      border-radius: 8px;
      padding: 3px;
      background: #ffffff;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .logo-unit {
      width: 42px;
      height: 42px;
      border-color: #cbd5e1;
    }
    .logo-box img {
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
    .org-name {
      font-size: 10px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #065f46;
    }
    .unit-name {
      font-size: 14px;
      font-weight: 800;
      color: #0f172a;
      margin-top: 1px;
    }
    .org-addr {
      font-size: 9.5px;
      color: #475569;
      margin-top: 1px;
    }
    .doc-meta {
      text-align: right;
      flex-shrink: 0;
    }
    .badge {
      display: inline-block;
      font-size: 9px;
      font-weight: 800;
      padding: 2px 9px;
      border-radius: 999px;
      margin-bottom: 4px;
    }
    .badge-ortu {
      background: #d1fae5;
      color: #065f46;
      border: 1px solid #6ee7b7;
    }
    .badge-arsip {
      background: #fef3c7;
      color: #92400e;
      border: 1px solid #fcd34d;
    }
    .doc-no {
      font-size: 11px;
      font-weight: 800;
      color: #0f172a;
    }
    .doc-date {
      font-size: 9.5px;
      color: #475569;
      margin-top: 1px;
    }
    .student-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px 18px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 7px 10px;
      margin-bottom: 9px;
      font-size: 10.5px;
    }
    .lbl {
      color: #64748b;
    }
    .mono {
      font-family: 'Consolas', 'Courier New', monospace;
      font-variant-numeric: tabular-nums;
    }
    .bold { font-weight: 700; }
    .right { text-align: right; }
    .muted { color: #64748b; font-size: 9.5px; }
    .items-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 8px;
      font-size: 10.5px;
    }
    .items-table thead th {
      background: #064e3b;
      color: #ffffff;
      text-align: left;
      padding: 6px 8px;
      font-weight: 700;
      font-size: 10px;
    }
    .items-table thead th.right {
      text-align: right;
    }
    .items-table .cell {
      padding: 5.5px 8px;
      border-bottom: 1px solid #e2e8f0;
    }
    .terbilang-box {
      background: #ecfdf5;
      border: 1px solid #a7f3d0;
      border-radius: 6px;
      padding: 5px 9px;
      font-size: 10px;
      color: #064e3b;
      margin-bottom: 9px;
    }
    .footer {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 14px;
    }
    .totals {
      flex: 1;
      font-size: 10.5px;
    }
    .totals .line {
      margin-bottom: 3px;
    }
    .total-main {
      font-size: 13px;
      font-weight: 800;
      color: #064e3b;
      margin: 4px 0;
    }
    .footnote {
      font-size: 8.5px;
      color: #64748b;
      margin-top: 5px;
    }
    .sign-qr {
      display: flex;
      align-items: flex-end;
      gap: 12px;
      flex-shrink: 0;
    }
    .sign-box {
      text-align: center;
      min-width: 115px;
    }
    .sign-role {
      font-size: 9.5px;
      color: #475569;
    }
    .sign-space {
      height: 36px;
    }
    .sign-name {
      border-top: 1px solid #64748b;
      padding-top: 3px;
      font-size: 10px;
      font-weight: 700;
      color: #0f172a;
    }
    .qr-box {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 4px;
      text-align: center;
      background: #ffffff;
    }
    .qr-box img {
      width: 60px;
      height: 60px;
      display: block;
    }
    .qr-lbl {
      font-size: 7.5px;
      font-weight: 700;
      color: #475569;
      margin-top: 2px;
    }
  </style>
</head>
<body>
  <div class="page-wrap">
    ${renderCopyHtml('SALINAN ORANG TUA', false)}
    <div class="cut-line"><span>✂ POTONG DI SINI (UKURAN KERTAS F4 — 215 × 330 mm)</span></div>
    ${renderCopyHtml('SALINAN ARSIP', true)}
  </div>
</body>
</html>`;
}

export const ReceiptModal: React.FC<Props> = ({ kwitansiId, whatsappReady, onNotify, onClose }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [waState, setWaState] = useState<WhatsAppReadyPayload | null>(whatsappReady || null);
  const [showWaPreview, setShowWaPreview] = useState(false);

  useEffect(() => {
    setWaState(whatsappReady || null);
  }, [whatsappReady]);

  async function updateWaStatus(status: 'OPENED' | 'CONFIRMED_SENT') {
    if (!waState) return;
    try {
      await apiFetch(`/whatsapp/${waState.id}/status`, { method: 'PUT', body: JSON.stringify({ status }) });
      setWaState({ ...waState, status });
      if (status === 'CONFIRMED_SENT') onNotify?.('Pengiriman notifikasi WhatsApp dikonfirmasi terkirim.');
    } catch {
      // ignore
    }
  }

  function handleSendWa() {
    if (!waState) return;
    window.open(waState.wa_url, '_blank', 'noopener,noreferrer');
    updateWaStatus('OPENED');
  }

  useEffect(() => {
    setLoading(true);
    apiFetch(`/kwitansi/${kwitansiId}`)
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [kwitansiId]);

  async function handlePrint() {
    if (!data) return;
    let nextCount = Number(data.kwitansi?.cetak_count || 1);
    try {
      const res = await apiFetch(`/kwitansi/${kwitansiId}/reprint`, { method: 'POST' });
      nextCount = res.cetak_count;
      setData((prev: any) =>
        prev ? { ...prev, kwitansi: { ...prev.kwitansi, cetak_count: res.cetak_count } } : prev
      );
    } catch {
      // Allow printing even if reprint counter fails
    }

    // Print via dedicated hidden iframe so modal scroll/overflow NEVER clips the F4 receipt!
    const html = buildF4ReceiptHtml(data, nextCount);
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc || !iframe.contentWindow) {
      iframe.remove();
      window.print();
      return;
    }

    doc.open();
    doc.write(html);
    doc.close();

    // Wait for logo & QR images inside iframe to finish loading before opening print dialog
    const imgs = Array.from(doc.images);
    await Promise.all(
      imgs.map(
        (img) =>
          img.complete
            ? Promise.resolve()
            : new Promise<void>((resolve) => {
                img.onload = () => resolve();
                img.onerror = () => resolve();
                setTimeout(resolve, 1500);
              })
      )
    );

    iframe.contentWindow.focus();
    iframe.contentWindow.print();
    setTimeout(() => {
      iframe.remove();
    }, 3000);
  }

  const renderCopy = (copyLabel: 'SALINAN ORANG TUA' | 'SALINAN ARSIP', isArchive: boolean) => {
    const { kwitansi: kw, yayasan, allocations, methods, tabungan_detail, qr_data_url } = data;
    return (
      <div className="relative border-2 border-emerald-900 rounded-lg p-5 bg-white overflow-hidden">
        {isArchive && (
          <div className="pointer-events-none select-none absolute inset-0 flex items-center justify-center opacity-[0.09]">
            <span className="text-7xl font-black tracking-[0.35em] text-emerald-900 -rotate-12 border-8 border-emerald-900 px-8 py-3">
              ARSIP
            </span>
          </div>
        )}
        {kw.status === 'CANCELLED' && (
          <div className="pointer-events-none select-none absolute inset-0 flex items-center justify-center opacity-20">
            <span className="text-6xl font-black tracking-[0.25em] text-red-700 -rotate-12 border-8 border-red-700 px-6 py-2">
              DIBATALKAN
            </span>
          </div>
        )}

        {/* Header Kop */}
        <div className="flex items-start justify-between border-b-2 border-emerald-900 pb-3 mb-3">
          <div className="flex items-center gap-3">
            <div className="w-14 h-14 rounded-xl bg-white border border-emerald-200 p-1.5 flex items-center justify-center shrink-0">
              <img src="/logo-bu.png" alt="Logo Bustanul Ulum" className="w-full h-full object-contain" />
            </div>
            {kw.unit_logo_url && (
              <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 p-1 flex items-center justify-center shrink-0">
                <img src={kw.unit_logo_url} alt={`Logo ${kw.unit_kode}`} className="w-full h-full object-contain" />
              </div>
            )}
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                {yayasan?.nama_yayasan || 'Yayasan Keluarga Muslim (Bustanul Ulum)'}
              </div>
              <div className="text-base font-extrabold text-slate-900">{kw.unit_nama}</div>
              <div className="text-[11px] text-slate-500">{kw.unit_alamat || yayasan?.alamat}</div>
            </div>
          </div>
          <div className="text-right">
            <span
              className={`inline-block text-[10px] font-bold px-2.5 py-0.5 rounded-full mb-1 ${
                isArchive ? 'bg-amber-100 text-amber-800 border border-amber-300' : 'bg-emerald-100 text-emerald-800'
              }`}
            >
              {copyLabel}
            </span>
            <div className="font-mono-num text-xs font-bold text-slate-900">{kw.no_kwitansi}</div>
            <div className="text-[11px] text-slate-500">Tanggal: {formatDate(kw.tanggal)}</div>
          </div>
        </div>

        {/* Identitas Siswa */}
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs mb-3 bg-slate-50 p-2.5 rounded-md border border-slate-200">
          <div>
            <span className="text-slate-500">Nama Siswa:</span>{' '}
            <strong className="text-slate-900">{kw.siswa_nama}</strong>
          </div>
          <div>
            <span className="text-slate-500">NIS / ID:</span>{' '}
            <strong className="font-mono-num text-slate-900">{kw.nis}</strong>
          </div>
          <div>
            <span className="text-slate-500">Kelas:</span>{' '}
            <strong className="text-slate-900">{kw.nama_kelas || '-'}</strong>
          </div>
          <div>
            <span className="text-slate-500">Tahun Ajaran:</span>{' '}
            <strong className="text-slate-900">{kw.tahun_ajaran}</strong>
          </div>
        </div>

        {/* Rincian */}
        <table className="w-full text-xs border-collapse mb-2.5">
          <thead>
            <tr className="bg-emerald-900 text-white">
              <th className="text-left py-1.5 px-2.5 rounded-tl">Rincian {kw.tipe === 'TABUNGAN' ? 'Tabungan' : 'Pembayaran'}</th>
              <th className="text-left py-1.5 px-2.5">Periode / Keterangan</th>
              <th className="text-right py-1.5 px-2.5 rounded-tr">Nominal</th>
            </tr>
          </thead>
          <tbody>
            {kw.tipe === 'TABUNGAN' && tabungan_detail ? (
              <tr className="border-b border-slate-200">
                <td className="py-1.5 px-2.5 font-semibold">{tabungan_detail.jenis_mutasi} TABUNGAN</td>
                <td className="py-1.5 px-2.5">{tabungan_detail.keterangan || tabungan_detail.no_mutasi}</td>
                <td className="py-1.5 px-2.5 text-right font-mono-num font-bold">{formatRp(kw.total_nominal)}</td>
              </tr>
            ) : allocations.length > 0 ? (
              allocations.map((a: any) => (
                <tr key={a.id} className="border-b border-slate-200">
                  <td className="py-1.5 px-2.5 font-medium">{a.jenis_nama}</td>
                  <td className="py-1.5 px-2.5">
                    {a.periode_label} <span className="text-slate-400">({a.ta_tagihan})</span>
                  </td>
                  <td className="py-1.5 px-2.5 text-right font-mono-num font-semibold">
                    {formatRp(a.nominal_dialokasikan)}
                  </td>
                </tr>
              ))
            ) : (
              <tr className="border-b border-slate-200">
                <td className="py-1.5 px-2.5">Pembayaran Pendidikan</td>
                <td className="py-1.5 px-2.5">{kw.tahun_ajaran}</td>
                <td className="py-1.5 px-2.5 text-right font-mono-num font-semibold">{formatRp(kw.total_nominal)}</td>
              </tr>
            )}
          </tbody>
        </table>

        {/* Terbilang */}
        <div className="mb-3 px-2.5 py-1.5 rounded-md bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900">
          <span className="text-emerald-700 font-semibold">Terbilang:</span> <em>{terbilang(kw.total_nominal)}</em>
        </div>

        {/* Total, Metode, Sisa & QR */}
        <div className="flex items-end justify-between gap-4">
          <div className="text-xs space-y-1 flex-1">
            {methods.length > 0 && (
              <div>
                <span className="text-slate-500">Metode: </span>
                <span className="font-semibold text-slate-800">
                  {methods.map((m: any) => `${m.metode} (${formatRp(m.nominal)})`).join(' + ')}
                </span>
              </div>
            )}
            <div className="text-sm font-extrabold text-emerald-900">
              Total {kw.tipe === 'TABUNGAN' ? 'Mutasi' : 'Pembayaran'}:{' '}
              <span className="font-mono-num">{formatRp(kw.total_nominal)}</span>
            </div>
            <div>
              <span className="text-slate-500">
                {kw.tipe === 'TABUNGAN' ? 'Saldo Tabungan Akhir: ' : 'Sisa Kewajiban Saat Ini: '}
              </span>
              <strong className="font-mono-num text-slate-900">{formatRp(kw.sisa_kewajiban)}</strong>
            </div>
            <div className="text-[10px] text-slate-400 pt-1">
              Cetakan ke-{kw.cetak_count} • Petugas Penerima: <strong className="text-slate-600">{kw.petugas_nama}</strong>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-center">
              <div className="text-[10px] text-slate-500 mb-6">Petugas Keuangan</div>
              <div className="border-t border-slate-400 pt-1 text-[11px] font-bold text-slate-800 px-2">
                {kw.petugas_nama}
              </div>
            </div>
            <div className="text-center border border-slate-200 rounded p-1 bg-white">
              {qr_data_url && <img src={qr_data_url} alt="QR Verifikasi" className="w-16 h-16" />}
              <div className="text-[8px] font-semibold text-slate-500">Verifikasi QR</div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto animate-backdrop">
      <div className="bg-slate-100 rounded-2xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden animate-modal-enter">
        <div className="no-print flex items-center justify-between px-5 py-3.5 bg-white border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <QrCode className="w-5 h-5 text-emerald-700" />
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Pratinjau Kwitansi Resmi (Format F4 — 2 Salinan)</h3>
              <p className="text-xs text-slate-500">Salinan Orang Tua &amp; Salinan ARSIP. Cetak ulang tidak membuat transaksi baru.</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {data?.verify_url && (
              <a
                href={`/?verify=${data.kwitansi.verify_token}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Uji Halaman QR
              </a>
            )}
            <button
              onClick={handlePrint}
              disabled={!data}
              className="inline-flex items-center gap-1.5 text-xs font-bold px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer disabled:opacity-50"
            >
              <Printer className="w-4 h-4" /> Cetak / PDF (F4)
            </button>
            <button onClick={onClose} className="p-2 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {/* Auto-Prepared WhatsApp Notification Banner (only shown when parent has registered WhatsApp!) */}
          {waState && (
            <div className="no-print bg-emerald-50 border-2 border-emerald-300 rounded-2xl p-4 space-y-2.5 animate-page-enter">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <MessageCircle className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-xs font-extrabold text-emerald-950">
                      Notifikasi WhatsApp Orang Tua Siap Dikirim
                    </div>
                    <div className="text-[11px] text-emerald-800">
                      Penerima: <strong>{waState.parent_name}</strong> (<span className="font-mono-num">{waState.no_whatsapp}</span>) • Status:{' '}
                      <span className="font-bold uppercase">{waState.status}</span>
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSendWa}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Kirim via WhatsApp Web
                  </button>
                  {waState.status !== 'CONFIRMED_SENT' && (
                    <button
                      type="button"
                      onClick={() => updateWaStatus('CONFIRMED_SENT')}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Konfirmasi Terkirim
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowWaPreview((s) => !s)}
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-white border border-emerald-200 text-emerald-900 text-xs font-semibold hover:bg-emerald-100/50 cursor-pointer"
                  >
                    {showWaPreview ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />} Pesan
                  </button>
                </div>
              </div>
              {showWaPreview && (
                <div className="pt-2 border-t border-emerald-200 space-y-1.5">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(waState.pesan);
                        onNotify?.('Pesan WhatsApp disalin ke clipboard.');
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 hover:underline cursor-pointer"
                    >
                      <Copy className="w-3 h-3" /> Salin Teks
                    </button>
                  </div>
                  <pre className="p-3 rounded-xl bg-white border border-emerald-200 text-[11px] font-mono whitespace-pre-wrap text-slate-700">
                    {waState.pesan}
                  </pre>
                </div>
              )}
            </div>
          )}

          {loading && (
            <div className="space-y-4">
              <div className="h-56 rounded-xl shimmer-box" />
              <div className="h-56 rounded-xl shimmer-box" />
            </div>
          )}
          {error && (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" /> {error}
            </div>
          )}
          {data && (
            <div id="receipt-print-area" className="space-y-4">
              {renderCopy('SALINAN ORANG TUA', false)}
              <div className="border-t-2 border-dashed border-slate-400 relative my-3">
                <span className="absolute left-1/2 -translate-x-1/2 -top-2.5 bg-slate-100 px-3 text-[10px] font-semibold text-slate-500">
                  ✂ POTONG DI SINI (UKURAN KERTAS F4)
                </span>
              </div>
              {renderCopy('SALINAN ARSIP', true)}
            </div>
          )}
          {data && (
            <div className="no-print mt-4 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              Status Verifikasi QR Publik: <strong>{data.kwitansi.status}</strong> — QR hanya menampilkan nomor, tanggal, unit, nominal &amp; status (tanpa data sensitif siswa/wali).
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
