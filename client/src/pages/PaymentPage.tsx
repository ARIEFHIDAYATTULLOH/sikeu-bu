import React, { useEffect, useMemo, useState } from 'react';
import {
  CreditCard,
  PiggyBank,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Printer,
  MessageCircle,
  Upload,
  Plus,
  Image as ImageIcon,
  Zap,
} from 'lucide-react';
import { apiFetch, AuthUser, formatDate, formatRp, hasPerm } from '../lib/api';
import {
  ConfirmModal,
  ConfirmModalConfig,
  ImagePreviewModal,
  RupiahInput,
  SortableTh,
  StudentCombobox,
  TablePagination,
  useTableState,
} from '../components/UiKit';

interface Props {
  user: AuthUser;
  tahunAjaranId: string;
  isArchived: boolean;
  onNotify: (msg: string, isErr?: boolean) => void;
  onOpenReceipt: (kwitansiId: string) => void;
  onOpenWhatsApp: (transaksiId: string) => void;
}

export const PaymentPage: React.FC<Props> = ({
  user,
  tahunAjaranId,
  isArchived,
  onNotify,
  onOpenReceipt,
  onOpenWhatsApp,
}) => {
  const [sub, setSub] = useState<'kasir' | 'riwayat' | 'tabungan'>('kasir');
  const [siswaList, setSiswaList] = useState<any[]>([]);
  const [selectedSiswaId, setSelectedSiswaId] = useState('');
  const [siswaDetail, setSiswaDetail] = useState<any>(null);
  const [selectedBillIds, setSelectedBillIds] = useState<string[]>([]);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [trxSearch, setTrxSearch] = useState('');
  const [trxStatusFilter, setTrxStatusFilter] = useState('ALL');
  const [tabunganData, setTabunganData] = useState<any>({ total_saldo: 0, balances: [], mutasi: [] });
  const [bankAccounts, setBankAccounts] = useState<any[]>([]);

  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [tunaiAmt, setTunaiAmt] = useState(0);
  const [transferAmt, setTransferAmt] = useState(0);
  const [tabunganAmt, setTabunganAmt] = useState(0);
  const [bankTujuan, setBankTujuan] = useState('BSI 7145829011');
  const [pengirim, setPengirim] = useState('');
  const [autoVerify, setAutoVerify] = useState(false);
  const [fileId, setFileId] = useState('');
  const [catatan, setCatatan] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [confirmCfg, setConfirmCfg] = useState<ConfirmModalConfig | null>(null);
  const [previewFileId, setPreviewFileId] = useState<string | null>(null);

  const [tabForm, setTabForm] = useState({
    siswa_id: '',
    tanggal: new Date().toISOString().slice(0, 10),
    jenis_mutasi: 'SETORAN',
    nominal: 100000,
    keterangan: '',
  });

  async function loadBase() {
    const [sw, tr, st] = await Promise.all([
      apiFetch('/siswa'),
      apiFetch(`/transaksi?tahun_ajaran_id=${tahunAjaranId}`),
      apiFetch('/settings'),
    ]);
    setSiswaList(sw);
    setTransactions(tr);
    const banks = st.bank_accounts || [];
    setBankAccounts(banks);
    if (banks.length > 0) setBankTujuan(`${banks[0].bank} — ${banks[0].no_rek}`);
    if (hasPerm(user, 'tabungan:view')) {
      setTabunganData(await apiFetch('/tabungan'));
    }
  }

  useEffect(() => {
    loadBase().catch((e) => onNotify(e.message, true));
  }, [tahunAjaranId]);

  useEffect(() => {
    if (!selectedSiswaId) {
      setSiswaDetail(null);
      setSelectedBillIds([]);
      return;
    }
    apiFetch(`/siswa/${selectedSiswaId}/detail`)
      .then((d) => {
        setSiswaDetail(d);
        const unpaid = d.tagihan.filter((t: any) => Number(t.sisa_tagihan) > 0);
        setSelectedBillIds(unpaid.length > 0 ? [unpaid[0].id] : []);
        setTunaiAmt(unpaid.length > 0 ? Number(unpaid[0].sisa_tagihan) : 0);
        setTransferAmt(0);
        setTabunganAmt(0);
      })
      .catch((e) => onNotify(e.message, true));
  }, [selectedSiswaId]);

  const unpaidBills = useMemo(
    () => (siswaDetail?.tagihan || []).filter((t: any) => Number(t.sisa_tagihan) > 0),
    [siswaDetail]
  );

  const selectedBillsSum = useMemo(
    () => unpaidBills.filter((b: any) => selectedBillIds.includes(b.id)).reduce((s: number, b: any) => s + Number(b.sisa_tagihan), 0),
    [unpaidBills, selectedBillIds]
  );

  const allUnpaidSum = useMemo(
    () => unpaidBills.reduce((s: number, b: any) => s + Number(b.sisa_tagihan), 0),
    [unpaidBills]
  );

  function toggleBill(id: string) {
    setSelectedBillIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function quickFill(amount: number, ids?: string[]) {
    if (ids) setSelectedBillIds(ids);
    setTunaiAmt(amount);
    setTransferAmt(0);
    setTabunganAmt(0);
  }

  async function handleUploadProof(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    fd.append('category', 'BUKTI_TRANSFER');
    try {
      const res = await apiFetch('/files/upload', { method: 'POST', body: fd });
      setFileId(res.id);
      onNotify(`Bukti transfer "${res.filename}" tersimpan privat (non-Google Drive).`);
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function submitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSiswaId) return;
    const methods: any[] = [];
    if (tunaiAmt > 0) methods.push({ metode: 'TUNAI', nominal: tunaiAmt });
    if (transferAmt > 0) {
      methods.push({
        metode: 'TRANSFER',
        nominal: transferAmt,
        bank_tujuan: bankTujuan,
        pengirim,
        tanggal_transfer: payDate,
        file_id: fileId || undefined,
        auto_verify_transfer: autoVerify,
      });
    }
    if (tabunganAmt > 0) methods.push({ metode: 'TABUNGAN', nominal: tabunganAmt });
    if (methods.length === 0) {
      onNotify('Isi minimal satu nominal metode pembayaran.', true);
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch('/transaksi', {
        method: 'POST',
        body: JSON.stringify({
          tahun_ajaran_id: tahunAjaranId,
          siswa_id: selectedSiswaId,
          tanggal: payDate,
          methods,
          selected_tagihan_ids: selectedBillIds.length > 0 ? selectedBillIds : undefined,
          idempotency_key: `PAY-${selectedSiswaId}-${Date.now()}`,
          catatan,
        }),
      });
      if (res.transaksi?.status === 'PENDING_VERIFICATION') {
        onNotify(`Transaksi ${res.transaksi.no_transaksi} dicatat sebagai PENDING VERIFICATION. Tagihan belum dianggap lunas sampai diverifikasi.`);
      } else {
        onNotify(`Pembayaran ${res.transaksi.no_transaksi} berhasil! Kwitansi ${res.kwitansi?.no_kwitansi} diterbitkan.`);
        if (res.kwitansi?.id) onOpenReceipt(res.kwitansi.id);
      }
      setCatatan('');
      setFileId('');
      loadBase();
      apiFetch(`/siswa/${selectedSiswaId}/detail`).then(setSiswaDetail);
    } catch (err: any) {
      onNotify(err.message, true);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyApproved(trx: any) {
    setConfirmCfg({
      title: `Verifikasi Transfer ${trx.no_transaksi}`,
      description: `Konfirmasi bahwa dana sebesar ${formatRp(trx.total_bayar)} atas nama ${trx.siswa_nama} sudah benar masuk ke rekening yayasan. Setelah diverifikasi, tagihan akan dilunasi, masuk KAS SEKOLAH, dan kwitansi final diterbitkan.`,
      confirmLabel: 'Ya, Verifikasi & Terbitkan Kwitansi',
      tone: 'emerald',
      onConfirm: async () => {
        try {
          const res = await apiFetch(`/transaksi/${trx.id}/verify`, {
            method: 'POST',
            body: JSON.stringify({ decision: 'VERIFIED' }),
          });
          onNotify(`Transfer diverifikasi & dialokasikan! Kwitansi: ${res.kwitansi?.no_kwitansi}`);
          loadBase();
        } catch (err: any) {
          onNotify(err.message, true);
        }
      },
    });
  }

  function handleVerifyRejected(trx: any) {
    setConfirmCfg({
      title: `Tolak Bukti Transfer ${trx.no_transaksi}`,
      description: `Transaksi atas nama ${trx.siswa_nama} (${formatRp(trx.total_bayar)}) akan ditolak dan tidak memengaruhi tagihan ataupun kas sekolah.`,
      confirmLabel: 'Tolak Transfer',
      tone: 'danger',
      requireInput: true,
      inputLabel: 'Alasan Penolakan *',
      inputPlaceholder: 'Contoh: Mutasi tidak ditemukan di rekening bank / nominal tidak cocok',
      onConfirm: async (reason) => {
        try {
          await apiFetch(`/transaksi/${trx.id}/verify`, {
            method: 'POST',
            body: JSON.stringify({ decision: 'REJECTED', reject_reason: reason }),
          });
          onNotify('Transfer ditolak dan dicatat ke Audit Log.');
          loadBase();
        } catch (err: any) {
          onNotify(err.message, true);
        }
      },
    });
  }

  function handleReverse(trx: any) {
    setConfirmCfg({
      title: `Reversal Transaksi ${trx.no_transaksi}`,
      description: `Data asli TIDAK dihapus. Sistem akan membuat transaksi pembalik sebesar -${formatRp(trx.total_bayar)}, mengembalikan sisa tagihan siswa, membalik mutasi kas/tabungan, dan menandai kwitansi sebagai CANCELLED.`,
      confirmLabel: 'Jalankan Reversal',
      tone: 'danger',
      requireInput: true,
      inputLabel: 'Alasan Koreksi / Reversal *',
      inputPlaceholder: 'Contoh: Salah pilih siswa / salah nominal input',
      onConfirm: async (alasan) => {
        try {
          const res = await apiFetch(`/transaksi/${trx.id}/reverse`, {
            method: 'POST',
            body: JSON.stringify({ alasan }),
          });
          onNotify(`Reversal ${res.no_reversal} berhasil! Tagihan dikembalikan & kwitansi CANCELLED.`);
          loadBase();
        } catch (err: any) {
          onNotify(err.message, true);
        }
      },
    });
  }

  async function submitTabungan(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch('/tabungan', {
        method: 'POST',
        body: JSON.stringify({ ...tabForm, tahun_ajaran_id: tahunAjaranId }),
      });
      onNotify(`Mutasi tabungan ${res.mutasi.no_mutasi} berhasil dicatat!`);
      if (res.kwitansi?.id) onOpenReceipt(res.kwitansi.id);
      setTabForm({ ...tabForm, keterangan: '' });
      loadBase();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  const filteredTrx = useMemo(() => {
    const q = trxSearch.trim().toLowerCase();
    return transactions.filter((t) => {
      if (trxStatusFilter !== 'ALL' && t.status !== trxStatusFilter) return false;
      if (!q) return true;
      return (
        String(t.no_transaksi).toLowerCase().includes(q) ||
        String(t.siswa_nama).toLowerCase().includes(q) ||
        String(t.nis).toLowerCase().includes(q) ||
        String(t.unit_kode).toLowerCase().includes(q)
      );
    });
  }, [transactions, trxSearch, trxStatusFilter]);

  const trxTable = useTableState(filteredTrx, 'tanggal', 25);
  const totalCombined = Number(tunaiAmt || 0) + Number(transferAmt || 0) + Number(tabunganAmt || 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2 bg-white p-2.5 rounded-2xl border border-slate-200/80 shadow-xs">
        {[
          { id: 'kasir', label: 'Kasir Pembayaran & Kombinasi', icon: CreditCard },
          { id: 'riwayat', label: `Riwayat & Verifikasi Transfer (${transactions.filter((t) => t.status === 'PENDING_VERIFICATION').length} Pending)`, icon: CheckCircle2 },
          { id: 'tabungan', label: 'Tabungan Siswa (Ledger Terpisah)', icon: PiggyBank },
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

      {/* 1. KASIR PEMBAYARAN */}
      {sub === 'kasir' && (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-5 animate-page-enter">
          <div className="lg:col-span-3 bg-white p-5 rounded-2xl border border-slate-200/80 space-y-4 shadow-xs">
            <div>
              <h3 className="font-extrabold text-sm text-slate-900">1. Cari Siswa (Autocomplete) &amp; Pilih Kewajiban (FIFO Tertua Dulu)</h3>
              <p className="text-xs text-slate-500">Ketik nama, NIS, kelas, atau kode unit. Default alokasi dimulai dari piutang tahun ajaran &amp; jatuh tempo tertua.</p>
            </div>

            <StudentCombobox
              students={siswaList}
              value={selectedSiswaId}
              onChange={setSelectedSiswaId}
              placeholder="Ketik Nama / NIS / Kelas / Unit siswa (Aktif atau Alumni)..."
            />

            {siswaDetail && (
              <div className="space-y-3">
                <div className="flex flex-wrap justify-between gap-2 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs">
                  <div>
                    <strong className="text-emerald-950 text-sm">{siswaDetail.siswa.nama_lengkap}</strong>
                    <div className="text-[11px] text-emerald-700 mt-0.5">
                      {siswaDetail.siswa.unit_nama} • Kelas {siswaDetail.siswa.nama_kelas || '-'} • Status: <strong>{siswaDetail.siswa.status}</strong>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-emerald-700">Saldo Tabungan Tersedia</div>
                    <div className="font-mono-num font-extrabold text-sm text-emerald-900">{formatRp(siswaDetail.saldo_tabungan)}</div>
                  </div>
                </div>

                {/* Quick Fill Shortcuts */}
                {unpaidBills.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="font-bold text-slate-500 inline-flex items-center gap-1"><Zap className="w-3.5 h-3.5 text-amber-500" /> Isi Cepat:</span>
                    <button
                      type="button"
                      onClick={() => quickFill(Number(unpaidBills[0].sisa_tagihan), [unpaidBills[0].id])}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-100 hover:text-emerald-900 font-bold cursor-pointer transition"
                    >
                      Tagihan Tertua ({formatRp(unpaidBills[0].sisa_tagihan)})
                    </button>
                    {selectedBillIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => quickFill(selectedBillsSum)}
                        className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100 font-bold cursor-pointer transition"
                      >
                        Sesuai Tercentang ({formatRp(selectedBillsSum)})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => quickFill(allUnpaidSum, unpaidBills.map((b: any) => b.id))}
                      className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100 font-bold cursor-pointer transition"
                    >
                      Lunas Semua ({formatRp(allUnpaidSum)})
                    </button>
                  </div>
                )}

                <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 sticky top-0">
                      <tr>
                        <th className="w-9 px-3 py-2 text-center">✓</th>
                        <th className="text-left px-3 py-2">TA</th>
                        <th className="text-left px-3 py-2">Kewajiban</th>
                        <th className="text-left px-3 py-2">Jatuh Tempo</th>
                        <th className="text-right px-3 py-2">Sisa Tagihan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {unpaidBills.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-emerald-700 font-semibold">
                            Alhamdulillah, seluruh tagihan siswa ini sudah lunas!
                          </td>
                        </tr>
                      ) : (
                        unpaidBills.map((t: any, idx: number) => {
                          const checked = selectedBillIds.includes(t.id);
                          return (
                            <tr
                              key={t.id}
                              onClick={() => toggleBill(t.id)}
                              className={`cursor-pointer transition ${checked ? 'bg-emerald-50/70' : idx === 0 ? 'bg-amber-50/40 hover:bg-slate-50' : 'hover:bg-slate-50'}`}
                            >
                              <td className="px-3 py-2 text-center">
                                <input type="checkbox" checked={checked} onChange={() => {}} className="accent-emerald-700" />
                              </td>
                              <td className="px-3 py-2 font-mono-num text-[11px]">{t.tahun_ajaran}</td>
                              <td className="px-3 py-2 font-semibold">
                                {t.periode_label}
                                {t.is_piutang_lama ? <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-bold">PIUTANG LAMA</span> : null}
                              </td>
                              <td className="px-3 py-2 font-mono-num text-slate-500">{formatDate(t.jatuh_tempo)}</td>
                              <td className="px-3 py-2 text-right font-mono-num font-bold text-amber-700">{formatRp(t.sisa_tagihan)}</td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Payment Combination Form */}
          <form onSubmit={submitPayment} className="lg:col-span-2 bg-white p-5 rounded-2xl border border-slate-200/80 space-y-3.5 text-xs shadow-xs">
            <h3 className="font-extrabold text-sm text-slate-900">2. Input Pembayaran (Format Rupiah Otomatis)</h3>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Tanggal Bayar</label>
              <input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tunai</label>
                <RupiahInput value={tunaiAmt} onChange={setTunaiAmt} />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Transfer Bank</label>
                <RupiahInput value={transferAmt} onChange={setTransferAmt} />
              </div>
              {transferAmt > 0 && (
                <div className="space-y-2 pl-3 border-l-2 border-emerald-500">
                  {bankAccounts.length > 0 ? (
                    <select value={bankTujuan} onChange={(e) => setBankTujuan(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white">
                      {bankAccounts.map((b: any, i: number) => (
                        <option key={i} value={`${b.bank} — ${b.no_rek}`}>{b.bank} ({b.no_rek})</option>
                      ))}
                    </select>
                  ) : (
                    <input value={bankTujuan} onChange={(e) => setBankTujuan(e.target.value)} placeholder="Bank Tujuan" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white" />
                  )}
                  <input value={pengirim} onChange={(e) => setPengirim(e.target.value)} placeholder="Nama Pengirim di Bukti Transfer" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white" />
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-800 cursor-pointer hover:underline">
                    <Upload className="w-3.5 h-3.5" /> {fileId ? 'Bukti Foto Terunggah ✓' : 'Unggah Foto Bukti Transfer (Privat)'}
                    <input type="file" accept="image/*,.pdf" onChange={handleUploadProof} className="hidden" />
                  </label>
                  {hasPerm(user, 'transaksi:verify_transfer') && (
                    <label className="flex items-center gap-2 text-[11px] text-slate-700">
                      <input type="checkbox" checked={autoVerify} onChange={(e) => setAutoVerify(e.target.checked)} />
                      Langsung Verifikasi (jika mutasi bank sudah dicek)
                    </label>
                  )}
                </div>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Potongan Tabungan Siswa — <span className="text-teal-700">Bukan Kas Baru</span>
                </label>
                <RupiahInput value={tabunganAmt} onChange={setTabunganAmt} />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-600 mb-1">Catatan</label>
              <input value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="Keterangan tambahan..." className="w-full px-3 py-2 rounded-xl border border-slate-200" />
            </div>

            <div className="p-3.5 rounded-xl bg-emerald-900 text-white flex justify-between items-center">
              <span className="font-semibold">Total Pembayaran</span>
              <span className="font-mono-num text-base font-extrabold">{formatRp(totalCombined)}</span>
            </div>

            <button
              type="submit"
              disabled={submitting || !selectedSiswaId || totalCombined <= 0 || isArchived || !hasPerm(user, 'transaksi:create')}
              className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Memproses...' : transferAmt > 0 && !autoVerify ? 'Simpan (Menunggu Verifikasi Transfer)' : 'Proses Pembayaran & Terbitkan Kwitansi'}
            </button>
          </form>
        </div>
      )}

      {/* 2. RIWAYAT TRANSAKSI, VERIFIKASI TRANSFER + PREVIEW FOTO BUKTI & REVERSAL */}
      {sub === 'riwayat' && (
        <div className="space-y-3 animate-page-enter">
          <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
            <input
              value={trxSearch}
              onChange={(e) => setTrxSearch(e.target.value)}
              placeholder="Cari no. transaksi, nama siswa, NIS, unit..."
              className="px-3 py-2 rounded-xl border border-slate-200 w-64"
            />
            <select value={trxStatusFilter} onChange={(e) => setTrxStatusFilter(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold">
              <option value="ALL">Semua Status</option>
              <option value="PENDING_VERIFICATION">Pending Verification</option>
              <option value="SUCCESS">Success</option>
              <option value="REVERSED">Reversed</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                  <tr>
                    <SortableTh label="No. Transaksi & Tgl" sortKey="tanggal" activeKey={trxTable.sortKey} dir={trxTable.sortDir} onSort={trxTable.toggleSort} />
                    <SortableTh label="Siswa & Unit" sortKey="siswa_nama" activeKey={trxTable.sortKey} dir={trxTable.sortDir} onSort={trxTable.toggleSort} />
                    <th className="text-left px-4 py-2.5">Rincian Metode &amp; Bukti</th>
                    <SortableTh label="Total Bayar" sortKey="total_bayar" activeKey={trxTable.sortKey} dir={trxTable.sortDir} onSort={trxTable.toggleSort} align="right" />
                    <SortableTh label="Status" sortKey="status" activeKey={trxTable.sortKey} dir={trxTable.sortDir} onSort={trxTable.toggleSort} align="center" />
                    <th className="text-right px-4 py-2.5">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {trxTable.paged.map((tr) => {
                    const proofMethod = (tr.metode_list || []).find((m: any) => m.file_id);
                    return (
                      <tr key={tr.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5">
                          <div className="font-mono-num font-bold text-slate-900">{tr.no_transaksi}</div>
                          <div className="text-[11px] text-slate-500">{formatDate(tr.tanggal)} • {tr.operator_nama}</div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-bold text-slate-800">{tr.siswa_nama}</div>
                          <div className="text-[11px] text-slate-500">{tr.unit_kode} • {tr.nama_kelas || '-'}</div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {(tr.metode_list || []).map((m: any) => (
                              <span key={m.id} className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-semibold">
                                {m.metode}: {formatRp(m.nominal)}
                              </span>
                            ))}
                            {proofMethod?.file_id && (
                              <button
                                onClick={() => setPreviewFileId(proofMethod.file_id)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10px] font-bold hover:bg-indigo-100 cursor-pointer"
                              >
                                <ImageIcon className="w-3 h-3" /> Lihat Bukti
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num font-bold text-slate-900">{formatRp(tr.total_bayar)}</td>
                        <td className="px-4 py-2.5 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              tr.status === 'SUCCESS'
                                ? 'bg-emerald-100 text-emerald-800'
                                : tr.status === 'PENDING_VERIFICATION'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-red-100 text-red-700'
                            }`}
                          >
                            {tr.status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
                          {tr.status === 'PENDING_VERIFICATION' && hasPerm(user, 'transaksi:verify_transfer') && !isArchived && (
                            <>
                              <button onClick={() => handleVerifyApproved(tr)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer">
                                <CheckCircle2 className="w-3 h-3" /> Verifikasi
                              </button>
                              <button onClick={() => handleVerifyRejected(tr)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer">
                                <XCircle className="w-3 h-3" /> Tolak
                              </button>
                            </>
                          )}
                          {tr.kwitansi_id && (
                            <button onClick={() => onOpenReceipt(tr.kwitansi_id)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold cursor-pointer">
                              <Printer className="w-3 h-3" /> Kwitansi
                            </button>
                          )}
                          {hasPerm(user, 'whatsapp:send') && (
                            <button onClick={() => onOpenWhatsApp(tr.id)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold cursor-pointer">
                              <MessageCircle className="w-3 h-3" /> WA
                            </button>
                          )}
                          {tr.status === 'SUCCESS' && !tr.is_reversal && hasPerm(user, 'transaksi:reverse') && !isArchived && (
                            <button onClick={() => handleReverse(tr)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold cursor-pointer">
                              <RotateCcw className="w-3 h-3" /> Reversal
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={trxTable.page}
              totalPages={trxTable.totalPages}
              totalItems={trxTable.totalItems}
              pageSize={trxTable.pageSize}
              onPageChange={trxTable.setPage}
              onPageSizeChange={trxTable.setPageSize}
            />
          </div>
        </div>
      )}

      {/* 3. TABUNGAN SISWA */}
      {sub === 'tabungan' && (
        <div className="space-y-4 animate-page-enter">
          <div className="kpi-card bg-gradient-to-r from-teal-900 to-emerald-900 text-white p-5 rounded-2xl flex items-center justify-between">
            <div>
              <div className="text-xs text-teal-200 font-semibold">TOTAL SALDO TABUNGAN SELURUH SISWA (LEDGER TERPISAH)</div>
              <div className="font-mono-num text-2xl font-extrabold mt-1">{formatRp(tabunganData.total_saldo)}</div>
            </div>
            <PiggyBank className="w-10 h-10 text-teal-300 opacity-80" />
          </div>

          {hasPerm(user, 'tabungan:write') && !isArchived && (
            <form onSubmit={submitTabungan} className="bg-white p-4 rounded-2xl border border-slate-200/80 grid grid-cols-1 md:grid-cols-6 gap-2.5 text-xs items-end">
              <div className="md:col-span-2">
                <label className="block font-semibold text-slate-600 mb-1">Cari Siswa</label>
                <StudentCombobox
                  students={tabunganData.balances.map((b: any) => ({ ...b, total_tunggakan: 0, status: `Saldo ${formatRp(b.saldo)}` }))}
                  value={tabForm.siswa_id}
                  onChange={(id) => setTabForm({ ...tabForm, siswa_id: id })}
                  placeholder="Ketik nama / NIS siswa..."
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Jenis Mutasi</label>
                <select value={tabForm.jenis_mutasi} onChange={(e) => setTabForm({ ...tabForm, jenis_mutasi: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200">
                  <option value="SETORAN">Setoran</option>
                  <option value="PENARIKAN">Penarikan</option>
                  <option value="SALDO_AWAL">Saldo Awal</option>
                  <option value="KOREKSI">Koreksi</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Nominal</label>
                <RupiahInput value={tabForm.nominal} onChange={(v) => setTabForm({ ...tabForm, nominal: v })} required />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Keterangan</label>
                <input value={tabForm.keterangan} onChange={(e) => setTabForm({ ...tabForm, keterangan: e.target.value })} placeholder="Setoran / penarikan" className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <button type="submit" disabled={!tabForm.siswa_id || tabForm.nominal <= 0} className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold cursor-pointer disabled:opacity-50">
                <Plus className="w-3.5 h-3.5" /> Simpan Mutasi
              </button>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                <tr>
                  <th className="text-left px-4 py-2.5">No. Mutasi &amp; Tgl</th>
                  <th className="text-left px-4 py-2.5">Siswa</th>
                  <th className="text-center px-4 py-2.5">Jenis</th>
                  <th className="text-right px-4 py-2.5">Nominal</th>
                  <th className="text-right px-4 py-2.5">Saldo Akhir</th>
                  <th className="text-right px-4 py-2.5">Bukti</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tabunganData.mutasi.map((m: any) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono-num">
                      <div className="font-bold">{m.no_mutasi}</div>
                      <div className="text-[10px] text-slate-500">{formatDate(m.tanggal)}</div>
                    </td>
                    <td className="px-4 py-2.5 font-bold">{m.siswa_nama} <span className="text-slate-400">({m.unit_kode})</span></td>
                    <td className="px-4 py-2.5 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${m.jenis_mutasi === 'SETORAN' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                        {m.jenis_mutasi}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-bold">{formatRp(m.nominal)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-teal-800 font-bold">{formatRp(m.saldo_sesudah)}</td>
                    <td className="px-4 py-2.5 text-right">
                      {m.kwitansi_id && (
                        <button onClick={() => onOpenReceipt(m.kwitansi_id)} className="text-emerald-700 font-semibold hover:underline cursor-pointer">
                          Cetak Bukti
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmModal config={confirmCfg} onClose={() => setConfirmCfg(null)} />
      <ImagePreviewModal fileId={previewFileId} onClose={() => setPreviewFileId(null)} />
    </div>
  );
};
