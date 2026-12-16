import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Exact F4 Paper Dimensions in PDF points (1 mm = 2.83465 pt): 215mm x 330mm
const F4_WIDTH = 609.45;
const F4_HEIGHT = 935.43;

function formatRpPdf(val: number | string | null | undefined): string {
  const num = Number(val || 0);
  const abs = Math.abs(num);
  const formatted = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(abs);
  return num < 0 ? `-Rp ${formatted}` : `Rp ${formatted}`;
}

function formatDatePdf(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

function terbilang(n: number): string {
  const num = Math.floor(Math.abs(Number(n) || 0));
  if (num === 0) return 'Nol Rupiah';
  const satuan = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
  const conv = (x: number): string => {
    if (x < 12) return satuan[x];
    if (x < 20) return `${satuan[x - 10]} Belas`;
    if (x < 100) return `${satuan[Math.floor(x / 10)]} Puluh ${conv(x % 10)}`.trim();
    if (x < 200) return `Seratus ${conv(x - 100)}`.trim();
    if (x < 1000) return `${satuan[Math.floor(x / 100)]} Ratus ${conv(x % 100)}`.trim();
    if (x < 2000) return `Seribu ${conv(x - 1000)}`.trim();
    if (x < 1000000) return `${conv(Math.floor(x / 1000))} Ribu ${conv(x % 1000)}`.trim();
    if (x < 1000000000) return `${conv(Math.floor(x / 1000000))} Juta ${conv(x % 1000000)}`.trim();
    return `${conv(Math.floor(x / 1000000000))} Miliar ${conv(x % 1000000000)}`.trim();
  };
  return `${conv(num).replace(/\s+/g, ' ').trim()} Rupiah`;
}

function resolveBuLogoBuffer(): Buffer | null {
  const candidates = [
    path.resolve(__dirname, '../../assets/logo-bu.png'),
    path.resolve(__dirname, '../../../client/public/logo-bu.png'),
    path.resolve(process.cwd(), 'server/assets/logo-bu.png'),
    path.resolve(process.cwd(), 'assets/logo-bu.png'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return fs.readFileSync(p);
    }
  }
  return null;
}

function decodeDataUrlImage(dataUrl?: string | null): Buffer | null {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return null;
  const idx = dataUrl.indexOf('base64,');
  if (idx === -1) return null;
  try {
    return Buffer.from(dataUrl.slice(idx + 7), 'base64');
  } catch {
    return null;
  }
}

export interface ReceiptPdfInput {
  kwitansi: any;
  yayasan: any;
  allocations: any[];
  methods: any[];
  tabungan_detail: any;
  verify_url: string;
}

export async function generateReceiptF4PdfBuffer(input: ReceiptPdfInput): Promise<Buffer> {
  const { kwitansi: kw, yayasan, allocations, methods, tabungan_detail, verify_url } = input;
  const buLogoBuf = resolveBuLogoBuffer();
  const unitLogoBuf = decodeDataUrlImage(kw.unit_logo_url);
  const qrPngBuf = await QRCode.toBuffer(verify_url, { type: 'png', width: 180, margin: 1 });

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: [F4_WIDTH, F4_HEIGHT],
      margin: 0,
      autoFirstPage: true,
      info: {
        Title: `Kwitansi ${kw.no_kwitansi}`,
        Author: yayasan?.nama_yayasan || 'Yayasan Keluarga Muslim (Bustanul Ulum)',
        Subject: 'Bukti Pembayaran Resmi SIKEU-BU',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const cardX = 24;
    const cardW = F4_WIDTH - 48; // 561.45 pt
    const cardH = 428;

    const drawReceiptCopy = (topY: number, copyLabel: string, isArchive: boolean) => {
      const pad = 14;
      const innerX = cardX + pad;
      const innerW = cardW - pad * 2; // 533.45 pt

      // Outer rounded emerald frame
      doc.save();
      doc
        .roundedRect(cardX, topY, cardW, cardH, 8)
        .lineWidth(1.5)
        .strokeColor('#064E3B')
        .fillAndStroke('#FFFFFF', '#064E3B');
      doc.restore();

      // Subtle diagonal watermark (ARSIP or DIBATALKAN)
      if (isArchive || kw.status === 'CANCELLED') {
        doc.save();
        const wmText = kw.status === 'CANCELLED' ? 'DIBATALKAN' : 'ARSIP';
        const wmColor = kw.status === 'CANCELLED' ? '#B91C1C' : '#064E3B';
        const wmOpacity = kw.status === 'CANCELLED' ? 0.16 : 0.075;
        const cx = cardX + cardW / 2;
        const cy = topY + cardH / 2 + 10;
        doc.translate(cx, cy).rotate(-16);
        doc.opacity(wmOpacity);
        doc.roundedRect(-118, -32, 236, 64, 8).lineWidth(4).strokeColor(wmColor).stroke();
        doc
          .font('Helvetica-Bold')
          .fontSize(38)
          .fillColor(wmColor)
          .text(wmText, -118, -17, { width: 236, align: 'center' });
        doc.restore();
      }

      // 1. HEADER KOP
      let y = topY + 12;
      let textStartX = innerX;

      if (buLogoBuf) {
        doc.roundedRect(innerX, y, 46, 46, 6).lineWidth(0.8).strokeColor('#A7F3D0').fillAndStroke('#FFFFFF', '#A7F3D0');
        doc.image(buLogoBuf, innerX + 3, y + 3, { fit: [40, 40], align: 'center', valign: 'center' });
        textStartX += 53;
      }
      if (unitLogoBuf) {
        doc.roundedRect(textStartX, y + 2, 40, 40, 5).lineWidth(0.7).strokeColor('#CBD5E1').fillAndStroke('#FFFFFF', '#CBD5E1');
        try {
          doc.image(unitLogoBuf, textStartX + 2, y + 4, { fit: [36, 36], align: 'center', valign: 'center' });
          textStartX += 46;
        } catch {
          // ignore unsupported image format
        }
      }

      const rightBoxW = 160;
      const titleW = innerX + innerW - rightBoxW - textStartX - 6;

      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor('#065F46')
        .text((yayasan?.nama_yayasan || 'YAYASAN KELUARGA MUSLIM (BUSTANUL ULUM)').toUpperCase(), textStartX, y + 1, {
          width: titleW,
          ellipsis: true,
        });

      doc
        .font('Helvetica-Bold')
        .fontSize(12)
        .fillColor('#0F172A')
        .text(kw.unit_nama || '-', textStartX, y + 13, { width: titleW, ellipsis: true });

      const addrStr = `${kw.unit_alamat || yayasan?.alamat || ''}${kw.unit_telepon ? ` • Telp: ${kw.unit_telepon}` : ''}`;
      doc
        .font('Helvetica')
        .fontSize(7.8)
        .fillColor('#475569')
        .text(addrStr, textStartX, y + 29, { width: titleW, lineGap: 1, height: 20, ellipsis: true });

      // Right copy badge + doc number
      const badgeW = 112;
      const badgeX = innerX + innerW - badgeW;
      doc
        .roundedRect(badgeX, y, badgeW, 15, 7.5)
        .lineWidth(0.7)
        .fillAndStroke(isArchive ? '#FEF3C7' : '#D1FAE5', isArchive ? '#F59E0B' : '#34D399');
      doc
        .font('Helvetica-Bold')
        .fontSize(7.5)
        .fillColor(isArchive ? '#92400E' : '#065F46')
        .text(copyLabel, badgeX, y + 4, { width: badgeW, align: 'center' });

      doc
        .font('Helvetica-Bold')
        .fontSize(9.5)
        .fillColor('#0F172A')
        .text(kw.no_kwitansi, innerX + innerW - rightBoxW, y + 20, { width: rightBoxW, align: 'right' });

      doc
        .font('Helvetica')
        .fontSize(8.2)
        .fillColor('#475569')
        .text(`Tanggal: ${formatDatePdf(kw.tanggal)}`, innerX + innerW - rightBoxW, y + 33, { width: rightBoxW, align: 'right' });

      // Thick green separator
      y += 53;
      doc.moveTo(innerX, y).lineTo(innerX + innerW, y).lineWidth(1.6).strokeColor('#064E3B').stroke();

      // 2. STUDENT INFO GRID
      y += 8;
      const gridH = 34;
      doc.roundedRect(innerX, y, innerW, gridH, 5).lineWidth(0.7).fillAndStroke('#F8FAFC', '#E2E8F0');
      const col2X = innerX + innerW / 2 + 6;
      const halfW = innerW / 2 - 14;

      doc.font('Helvetica').fontSize(8.5).fillColor('#64748B').text('Nama Siswa: ', innerX + 8, y + 6, { continued: true });
      doc.font('Helvetica-Bold').fillColor('#0F172A').text(kw.siswa_nama || '-', { width: halfW, ellipsis: true });

      doc.font('Helvetica').fontSize(8.5).fillColor('#64748B').text('NIS / ID: ', col2X, y + 6, { continued: true });
      doc.font('Helvetica-Bold').fillColor('#0F172A').text(kw.nis || '-');

      doc.font('Helvetica').fontSize(8.5).fillColor('#64748B').text('Kelas: ', innerX + 8, y + 19, { continued: true });
      doc.font('Helvetica-Bold').fillColor('#0F172A').text(kw.nama_kelas || '-');

      doc.font('Helvetica').fontSize(8.5).fillColor('#64748B').text('Tahun Ajaran: ', col2X, y + 19, { continued: true });
      doc.font('Helvetica-Bold').fillColor('#0F172A').text(kw.tahun_ajaran || '-');

      // 3. ITEMS TABLE
      y += gridH + 9;
      const col1W = 155;
      const col3W = 112;
      const col2W = innerW - col1W - col3W;
      const isTabungan = kw.tipe === 'TABUNGAN';

      // Table Header
      doc.rect(innerX, y, innerW, 19).fill('#064E3B');
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#FFFFFF');
      doc.text(`Rincian ${isTabungan ? 'Tabungan' : 'Pembayaran'}`, innerX + 7, y + 5.5, { width: col1W - 10 });
      doc.text('Periode / Keterangan', innerX + col1W + 5, y + 5.5, { width: col2W - 10 });
      doc.text('Nominal', innerX + col1W + col2W, y + 5.5, { width: col3W - 7, align: 'right' });

      y += 19;

      const items: Array<{ jenis: string; ket: string; nominal: number }> = [];
      if (isTabungan && tabungan_detail) {
        items.push({
          jenis: `${tabungan_detail.jenis_mutasi} TABUNGAN`,
          ket: tabungan_detail.keterangan || tabungan_detail.no_mutasi,
          nominal: Number(kw.total_nominal),
        });
      } else if (allocations.length > 0) {
        for (const a of allocations) {
          items.push({
            jenis: a.jenis_nama || 'Pembayaran',
            ket: `${a.periode_label} (${a.ta_tagihan})`,
            nominal: Number(a.nominal_dialokasikan),
          });
        }
      } else {
        items.push({
          jenis: 'Pembayaran Pendidikan',
          ket: kw.tahun_ajaran || '-',
          nominal: Number(kw.total_nominal),
        });
      }

      // Max 7 rows nicely fitted inside card height
      const displayItems = items.slice(0, 7);
      const rowH = displayItems.length > 5 ? 16 : 19;

      displayItems.forEach((item, idx) => {
        if (idx % 2 === 1) {
          doc.rect(innerX, y, innerW, rowH).fill('#F8FAFC');
        }
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A').text(item.jenis, innerX + 7, y + 4.5, {
          width: col1W - 10,
          ellipsis: true,
        });
        doc.font('Helvetica').fontSize(8.5).fillColor('#334155').text(item.ket, innerX + col1W + 5, y + 4.5, {
          width: col2W - 10,
          ellipsis: true,
        });
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A').text(formatRpPdf(item.nominal), innerX + col1W + col2W, y + 4.5, {
          width: col3W - 7,
          align: 'right',
        });
        y += rowH;
        doc.moveTo(innerX, y).lineTo(innerX + innerW, y).lineWidth(0.5).strokeColor('#E2E8F0').stroke();
      });

      if (items.length > 7) {
        doc
          .font('Helvetica-Oblique')
          .fontSize(7.8)
          .fillColor('#64748B')
          .text(`... dan ${items.length - 7} rincian item lainnya.`, innerX + 7, y + 3);
        y += 14;
      }

      // 4. TERBILANG BAR (anchored cleanly above footer)
      const footerTopY = topY + cardH - 104;
      const terbilangY = Math.min(y + 8, footerTopY - 26);

      doc.roundedRect(innerX, terbilangY, innerW, 20, 4).lineWidth(0.6).fillAndStroke('#ECFDF5', '#A7F3D0');
      doc.font('Helvetica-Bold').fontSize(8.2).fillColor('#065F46').text('Terbilang: ', innerX + 8, terbilangY + 6, { continued: true });
      doc.font('Helvetica-Oblique').fillColor('#064E3B').text(terbilang(kw.total_nominal), { width: innerW - 60, ellipsis: true });

      // 5. FOOTER (Left Totals + Right Signature & QR)
      const fy = footerTopY + 4;
      const qrBoxSize = 68;
      const qrX = innerX + innerW - qrBoxSize;
      const signW = 112;
      const signX = qrX - signW - 14;
      const leftW = signX - innerX - 10;

      const metodeStr = methods.length > 0 ? methods.map((m: any) => `${m.metode} (${formatRpPdf(m.nominal)})`).join(' + ') : '';
      let ly = fy + 2;

      if (metodeStr) {
        doc.font('Helvetica').fontSize(8.2).fillColor('#64748B').text('Metode: ', innerX, ly, { continued: true });
        doc.font('Helvetica-Bold').fillColor('#1E293B').text(metodeStr, { width: leftW, ellipsis: true });
        ly += 15;
      }

      doc
        .font('Helvetica-Bold')
        .fontSize(11)
        .fillColor('#064E3B')
        .text(`Total ${isTabungan ? 'Mutasi' : 'Pembayaran'}: ${formatRpPdf(kw.total_nominal)}`, innerX, ly, { width: leftW });
      ly += 18;

      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor('#64748B')
        .text(isTabungan ? 'Saldo Tabungan Akhir: ' : 'Sisa Kewajiban Saat Ini: ', innerX, ly, { continued: true });
      doc.font('Helvetica-Bold').fillColor('#0F172A').text(formatRpPdf(kw.sisa_kewajiban));
      ly += 18;

      doc
        .font('Helvetica')
        .fontSize(7.4)
        .fillColor('#64748B')
        .text(`Cetakan ke-${kw.cetak_count} • Status: ${kw.status} • Dokumen sah SIKEU-BU`, innerX, topY + cardH - 22, { width: leftW });

      // Signature block
      doc.font('Helvetica').fontSize(8).fillColor('#475569').text('Petugas Penerima', signX, fy + 4, { width: signW, align: 'center' });
      const lineY = topY + cardH - 29;
      doc.moveTo(signX + 6, lineY).lineTo(signX + signW - 6, lineY).lineWidth(0.7).strokeColor('#64748B').stroke();
      doc
        .font('Helvetica-Bold')
        .fontSize(8.3)
        .fillColor('#0F172A')
        .text(kw.petugas_nama || '-', signX, lineY + 4, { width: signW, align: 'center', ellipsis: true });

      // QR Verification box
      const qrY = fy + 2;
      doc.roundedRect(qrX, qrY, qrBoxSize, qrBoxSize + 12, 5).lineWidth(0.7).fillAndStroke('#FFFFFF', '#CBD5E1');
      doc.image(qrPngBuf, qrX + 4, qrY + 3, { width: qrBoxSize - 8, height: qrBoxSize - 8 });
      doc
        .font('Helvetica-Bold')
        .fontSize(6.8)
        .fillColor('#475569')
        .text('Verifikasi QR', qrX, qrY + qrBoxSize + 1, { width: qrBoxSize, align: 'center' });
    };

    // TOP HALF: SALINAN ORANG TUA
    drawReceiptCopy(20, 'SALINAN ORANG TUA', false);

    // MIDDLE CUT LINE
    const cutY = 468;
    doc.save();
    doc.moveTo(cardX, cutY).lineTo(cardX + cardW, cutY).lineWidth(1).dash(5, { space: 4 }).strokeColor('#94A3B8').stroke();
    doc.undash();
    const labelW = 240;
    const labelX = cardX + (cardW - labelW) / 2;
    doc.rect(labelX, cutY - 7, labelW, 14).fill('#FFFFFF');
    doc
      .font('Helvetica-Bold')
      .fontSize(7.5)
      .fillColor('#64748B')
      .text('--- POTONG DI SINI (UKURAN KERTAS F4: 215 x 330 mm) ---', labelX, cutY - 3.5, { width: labelW, align: 'center' });
    doc.restore();

    // BOTTOM HALF: SALINAN ARSIP
    drawReceiptCopy(488, 'SALINAN ARSIP', true);

    doc.end();
  });
}
