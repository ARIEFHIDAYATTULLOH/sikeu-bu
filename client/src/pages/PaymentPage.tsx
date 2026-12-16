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
  Banknote,
  Building,
  Layers,
  AlertCircle,
  Pencil,
  CalendarRange,
  X,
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
  onOpenReceipt: (kwitansiId: string, whatsappReady?: any) => void;
  onOpenWhatsApp: (opts: { transaksiId?: string; tabunganMutasiId?: string; initialData?: any }) => void;
}

type PaymentMethodMode = 'TUNAI' | 'TRANSFER' | 'TABUNGAN' | 'KOMBINASI';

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
  // Per-bill custom payment amount map (supports partial Uang Bangunan 1jt + full SPP 200rb in 1 transaction!)
  const [billPayMap, setBillPayMap] = useState<Record<string, number>>({});
  // Active Termin 1-6 (Akumulasi) schedule for selected student
  const [studentTermins, setStudentTermins] = useState<any[]>([]);
  const [kasirScopeMode, setKasirScopeMode] = useState<'ITEM' | 'TERMIN'>('ITEM');
  const [selectedTerminIds, setSelectedTerminIds] = useState<string[]>([]);

  // Edit Pembayaran Siswa Modal state
  const [editTrxModal, setEditTrxModal] = useState<any>(null);
  const [editTrxBusy, setEditTrxBusy] = useState(false);
  const [editTrxForm, setEditTrxForm] = useState({
    tanggal: '',
    mode: 'TUNAI' as PaymentMethodMode,
    tunai: 0,
    transfer: 0,
    tabungan: 0,
    bank_tujuan: '',
    pengirim: '',
    auto_verify_transfer: true,
    catatan: '',
    alasan_edit: '',
    allocMap: {} as Record<string, number>,
  });

  const [transactions, setTransactions] = useState<any[]>([]);
  const [trxSearch, setTrxSearch] = useState('');
  const [trxStatusFilter, setTrxStatusFilter] = useState('ALL');
  const [tabunganData, setTabunganData] = useState<any>({ total_saldo: 0, balances: [], mutasi: [] });
  const [bankAccounts, setBankAccounts] = useState<any[]>([]);

  // Combobox Payment Mode & Smart Cashier Fields
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [payMode, setPayMode] = useState<PaymentMethodMode>('TUNAI');

  // Jumlah Bayar = total tagihan tercentang (otomatis berubah saat ceklis)
  const [jumlahBayar, setJumlahBayar] = useState(0);
  // Untuk TUNAI: Jumlah Dibayar (uang diterima dari orang tua) -> Kembalian otomatis
  const [jumlahDibayarTunai, setJumlahDibayarTunai] = useState(0);
  // Untuk TRANSFER: Nominal sesuai bukti transfer
  const [nominalTransfer, setNominalTransfer] = useState(0);
  // Untuk TABUNGAN: Nominal potong tabungan
  const [nominalTabungan, setNominalTabungan] = useState(0);

  // Untuk KOMBINASI: porsi masing-masing + uang tunai diterima
  const [kombTunai, setKombTunai] = useState(0);
  const [kombTunaiDiterima, setKombTunaiDiterima] = useState(0);
  const [kombTransfer, setKombTransfer] = useState(0);
  const [kombTabungan, setKombTabungan] = useState(0);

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
      setStudentTermins([]);
      setSelectedTerminIds([]);
      setKasirScopeMode('ITEM');
      setSelectedBillIds([]);
      setBillPayMap({});
      setJumlahBayar(0);
      setJumlahDibayarTunai(0);
      setNominalTransfer(0);
      setNominalTabungan(0);
      return;
    }
    Promise.all([
      apiFetch(`/siswa/${selectedSiswaId}/detail`),
      apiFetch(`/paket-cicilan?siswa_id=${selectedSiswaId}&tahun_ajaran_id=${tahunAjaranId}`),
    ])
      .then(([d, pk]) => {
        setSiswaDetail(d);
        const terminRows = Array.isArray(pk) ? pk : [];
        setStudentTermins(terminRows);
        const unpaidTermins = terminRows.filter((tm: any) => Number(tm.sisa) > 0);
        const unpaid = d.tagihan.filter((t: any) => Number(t.sisa_tagihan) > 0);
        const saldoTab = Number(d.saldo_tabungan || 0);

        if (unpaidTermins.length > 0) {
          setKasirScopeMode('TERMIN');
          setSelectedTerminIds([unpaidTermins[0].id]);
          setSelectedBillIds([]);
          setBillPayMap({});
          syncAmountsFromTotal(Number(unpaidTermins[0].sisa), saldoTab);
        } else {
          setKasirScopeMode('ITEM');
          setSelectedTerminIds([]);
          const initialIds = unpaid.length > 0 ? [unpaid[0].id] : [];
          const initialMap: Record<string, number> = {};
          if (unpaid.length > 0) initialMap[unpaid[0].id] = Number(unpaid[0].sisa_tagihan);
          const initialSum = unpaid.length > 0 ? Number(unpaid[0].sisa_tagihan) : 0;
          setSelectedBillIds(initialIds);
          setBillPayMap(initialMap);
          syncAmountsFromTotal(initialSum, saldoTab);
        }
      })
      .catch((e) => onNotify(e.message, true));
  }, [selectedSiswaId, tahunAjaranId]);

  const unpaidBills = useMemo(
    () => (siswaDetail?.tagihan || []).filter((t: any) => Number(t.sisa_tagihan) > 0),
    [siswaDetail]
  );

  const saldoTabungan = Number(siswaDetail?.saldo_tabungan || 0);

  const selectedBillsSum = useMemo(
    () =>
      unpaidBills
        .filter((b: any) => selectedBillIds.includes(b.id))
        .reduce((s: number, b: any) => s + Number(billPayMap[b.id] ?? b.sisa_tagihan), 0),
    [unpaidBills, selectedBillIds, billPayMap]
  );

  const allUnpaidSum = useMemo(
    () => unpaidBills.reduce((s: number, b: any) => s + Number(b.sisa_tagihan), 0),
    [unpaidBills]
  );

  function computeMapSum(ids: string[], map: Record<string, number>, bills = unpaidBills) {
    return bills
      .filter((b: any) => ids.includes(b.id))
      .reduce((s: number, b: any) => s + Number(map[b.id] ?? b.sisa_tagihan), 0);
  }

  function syncAmountsFromTotal(total: number, availTab = saldoTabungan) {
    setJumlahBayar(total);
    setJumlahDibayarTunai(total);
    setNominalTransfer(total);
    setNominalTabungan(Math.min(total, availTab));
    const tabPart = Math.min(total, availTab);
    const rem = Math.max(0, total - tabPart);
    setKombTabungan(tabPart);
    setKombTunai(rem);
    setKombTunaiDiterima(rem);
    setKombTransfer(0);
  }

  function toggleBill(id: string) {
    const bill = unpaidBills.find((b: any) => b.id === id);
    const isChecked = selectedBillIds.includes(id);
    const nextIds = isChecked ? selectedBillIds.filter((x) => x !== id) : [...selectedBillIds, id];
    const nextMap = { ...billPayMap };
    if (isChecked) {
      delete nextMap[id];
    } else if (bill) {
      nextMap[id] = Number(bill.sisa_tagihan);
    }
    setSelectedBillIds(nextIds);
    setBillPayMap(nextMap);
    syncAmountsFromTotal(computeMapSum(nextIds, nextMap));
  }

  function updateBillCustomAmount(billId: string, maxDue: number, rawVal: number) {
    const clamped = Math.max(0, Math.min(maxDue, rawVal));
    const nextMap = { ...billPayMap, [billId]: clamped };
    const nextIds = selectedBillIds.includes(billId) ? selectedBillIds : [...selectedBillIds, billId];
    setSelectedBillIds(nextIds);
    setBillPayMap(nextMap);
    syncAmountsFromTotal(computeMapSum(nextIds, nextMap));
  }

  function toggleAllBills() {
    if (selectedBillIds.length === unpaidBills.length) {
      setSelectedBillIds([]);
      setBillPayMap({});
      syncAmountsFromTotal(0);
    } else {
      const allIds = unpaidBills.map((b: any) => b.id);
      const fullMap: Record<string, number> = {};
      for (const b of unpaidBills) fullMap[b.id] = Number(b.sisa_tagihan);
      setSelectedBillIds(allIds);
      setBillPayMap(fullMap);
      syncAmountsFromTotal(allUnpaidSum);
    }
  }

  function switchToCombinationWithSavings() {
    setPayMode('KOMBINASI');
    const tabPart = Math.min(jumlahBayar, saldoTabungan);
    const sisa = Math.max(0, jumlahBayar - tabPart);
    setKombTabungan(tabPart);
    setKombTunai(sisa);
    setKombTunaiDiterima(sisa);
    setKombTransfer(0);
  }

  // Computed change / effective recorded amount per mode
  const tunaiKembalian = Math.max(0, jumlahDibayarTunai - jumlahBayar);
  const tunaiKurang = Math.max(0, jumlahBayar - jumlahDibayarTunai);
  // Recorded cash payment: if parent pays Rp400.000 for Rp300.000 bill, cash recorded = Rp300.000 (Rp100.000 is change!)
  // If parent pays partial Rp200.000 for Rp300.000 bill, cash recorded = Rp200.000!
  const tunaiRecorded = jumlahBayar > 0 ? Math.min(jumlahDibayarTunai, jumlahBayar) : jumlahDibayarTunai;

  const tabunganSisaSaldo = saldoTabungan - nominalTabungan;
  const tabunganKurangDariTagihan = Math.max(0, jumlahBayar - nominalTabungan);
  const tabunganOverBalance = nominalTabungan > saldoTabungan;

  const transferSelisih = nominalTransfer - jumlahBayar;

  const kombTotalDicatat = Number(kombTunai || 0) + Number(kombTransfer || 0) + Number(kombTabungan || 0);
  const kombKembalian = Math.max(0, Number(kombTunaiDiterima || 0) - Number(kombTunai || 0));

  const effectiveTotalToRecord =
    payMode === 'TUNAI'
      ? tunaiRecorded
      : payMode === 'TRANSFER'
      ? nominalTransfer
      : payMode === 'TABUNGAN'
      ? nominalTabungan
      : kombTotalDicatat;

  const hasUnverifiedTransfer =
    (payMode === 'TRANSFER' && nominalTransfer > 0 && !autoVerify) ||
    (payMode === 'KOMBINASI' && kombTransfer > 0 && !autoVerify);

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
    let autoNote = catatan.trim();

    if (payMode === 'TUNAI') {
      if (tunaiRecorded <= 0) {
        onNotify('Masukkan nominal uang diterima (lebih dari Rp 0).', true);
        return;
      }
      methods.push({ metode: 'TUNAI', nominal: tunaiRecorded });
      const changeInfo = `Uang diterima: ${formatRp(jumlahDibayarTunai)}${tunaiKembalian > 0 ? ` | Kembalian: ${formatRp(tunaiKembalian)}` : ''}`;
      autoNote = autoNote ? `${autoNote} (${changeInfo})` : changeInfo;
    } else if (payMode === 'TRANSFER') {
      if (nominalTransfer <= 0) {
        onNotify('Masukkan nominal transfer bank (lebih dari Rp 0).', true);
        return;
      }
      methods.push({
        metode: 'TRANSFER',
        nominal: nominalTransfer,
        bank_tujuan: bankTujuan,
        pengirim,
        tanggal_transfer: payDate,
        file_id: fileId || undefined,
        auto_verify_transfer: autoVerify,
      });
    } else if (payMode === 'TABUNGAN') {
      if (nominalTabungan <= 0) {
        onNotify('Masukkan nominal potong tabungan (lebih dari Rp 0).', true);
        return;
      }
      if (nominalTabungan > saldoTabungan) {
        onNotify(`Saldo tabungan tidak cukup (${formatRp(saldoTabungan)}). Gunakan mode Kombinasi untuk sisanya.`, true);
        return;
      }
      methods.push({ metode: 'TABUNGAN', nominal: nominalTabungan });
    } else {
      // KOMBINASI
      if (kombTunai > 0) methods.push({ metode: 'TUNAI', nominal: kombTunai });
      if (kombTransfer > 0) {
        methods.push({
          metode: 'TRANSFER',
          nominal: kombTransfer,
          bank_tujuan: bankTujuan,
          pengirim,
          tanggal_transfer: payDate,
          file_id: fileId || undefined,
          auto_verify_transfer: autoVerify,
        });
      }
      if (kombTabungan > 0) {
        if (kombTabungan > saldoTabungan) {
          onNotify(`Porsi tabungan melebihi saldo tersedia (${formatRp(saldoTabungan)}).`, true);
          return;
        }
        methods.push({ metode: 'TABUNGAN', nominal: kombTabungan });
      }
      if (kombTunai > 0 && kombKembalian > 0) {
        const cInfo = `Tunai diterima: ${formatRp(kombTunaiDiterima)} | Kembalian: ${formatRp(kombKembalian)}`;
        autoNote = autoNote ? `${autoNote} (${cInfo})` : cInfo;
      }
    }

    if (methods.length === 0) {
      onNotify('Isi minimal satu nominal metode pembayaran.', true);
      return;
    }

    // Build explicit per-bill partial allocations OR pass paket_id when paying in Termin (Akumulasi) mode
    const activePaketId =
      kasirScopeMode === 'TERMIN' && studentTermins.length > 0 ? studentTermins[0].paket_id : undefined;
    const customAllocations =
      kasirScopeMode === 'ITEM'
        ? unpaidBills
            .filter((b: any) => selectedBillIds.includes(b.id))
            .map((b: any) => ({
              tagihan_id: b.id,
              nominal: Number(billPayMap[b.id] ?? b.sisa_tagihan),
            }))
            .filter((a: any) => a.nominal > 0)
        : [];

    setSubmitting(true);
    try {
      const res = await apiFetch('/transaksi', {
        method: 'POST',
        body: JSON.stringify({
          tahun_ajaran_id: tahunAjaranId,
          siswa_id: selectedSiswaId,
          tanggal: payDate,
          methods,
          paket_id: activePaketId,
          selected_tagihan_ids: kasirScopeMode === 'ITEM' && selectedBillIds.length > 0 ? selectedBillIds : undefined,
          custom_allocations: customAllocations.length > 0 ? customAllocations : undefined,
          idempotency_key: `PAY-${selectedSiswaId}-${Date.now()}`,
          catatan: autoNote,
        }),
      });
      if (res.transaksi?.status === 'PENDING_VERIFICATION') {
        onNotify(`Transaksi ${res.transaksi.no_transaksi} dicatat sebagai PENDING VERIFICATION. Tagihan belum dianggap lunas sampai diverifikasi.`);
        if (res.whatsapp_ready) {
          onOpenWhatsApp({ initialData: res.whatsapp_ready });
        }
      } else {
        const kembalianMsg =
          payMode === 'TUNAI' && tunaiKembalian > 0
            ? ` Kembalian: ${formatRp(tunaiKembalian)}.`
            : payMode === 'KOMBINASI' && kombKembalian > 0
            ? ` Kembalian tunai: ${formatRp(kombKembalian)}.`
            : '';
        onNotify(`Pembayaran ${res.transaksi.no_transaksi} berhasil! Kwitansi ${res.kwitansi?.no_kwitansi} diterbitkan.${kembalianMsg}`);
        if (res.kwitansi?.id) onOpenReceipt(res.kwitansi.id, res.whatsapp_ready);
      }
      setCatatan('');
      setFileId('');
      loadBase();
      Promise.all([
        apiFetch(`/siswa/${selectedSiswaId}/detail`),
        apiFetch(`/paket-cicilan?siswa_id=${selectedSiswaId}&tahun_ajaran_id=${tahunAjaranId}`),
      ]).then(([d, pk]) => {
        setSiswaDetail(d);
        const terminRows = Array.isArray(pk) ? pk : [];
        setStudentTermins(terminRows);
        const unpaidTermins = terminRows.filter((tm: any) => Number(tm.sisa) > 0);
        const remaining = d.tagihan.filter((t: any) => Number(t.sisa_tagihan) > 0);
        if (kasirScopeMode === 'TERMIN' && unpaidTermins.length > 0) {
          setSelectedTerminIds([unpaidTermins[0].id]);
          syncAmountsFromTotal(Number(unpaidTermins[0].sisa), Number(d.saldo_tabungan || 0));
        } else {
          if (kasirScopeMode === 'TERMIN' && unpaidTermins.length === 0) setKasirScopeMode('ITEM');
          const nextIds = remaining.length > 0 ? [remaining[0].id] : [];
          const nextMap: Record<string, number> = {};
          if (remaining.length > 0) nextMap[remaining[0].id] = Number(remaining[0].sisa_tagihan);
          const nextSum = remaining.length > 0 ? Number(remaining[0].sisa_tagihan) : 0;
          setSelectedBillIds(nextIds);
          setBillPayMap(nextMap);
          syncAmountsFromTotal(nextSum, Number(d.saldo_tabungan || 0));
        }
      });
    } catch (err: any) {
      onNotify(err.message, true);
    } finally {
      setSubmitting(false);
    }
  }

  function handleVerifyApproved(trx: any) {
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
          if (res.kwitansi?.id) onOpenReceipt(res.kwitansi.id, res.whatsapp_ready);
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

  async function openEditTrxModal(trx: any) {
    try {
      const detail = await apiFetch(`/transaksi/${trx.id}`);
      const methods = detail.metode_list || [];
      const tunai = methods.filter((m: any) => m.metode === 'TUNAI').reduce((s: number, m: any) => s + Number(m.nominal || 0), 0);
      const transfer = methods.filter((m: any) => m.metode === 'TRANSFER').reduce((s: number, m: any) => s + Number(m.nominal || 0), 0);
      const tabungan = methods.filter((m: any) => m.metode === 'TABUNGAN').reduce((s: number, m: any) => s + Number(m.nominal || 0), 0);
      const nonZeroCount = [tunai, transfer, tabungan].filter((v) => v > 0).length;
      const mode: PaymentMethodMode =
        nonZeroCount > 1 ? 'KOMBINASI' : transfer > 0 ? 'TRANSFER' : tabungan > 0 ? 'TABUNGAN' : 'TUNAI';
      const tfObj = methods.find((m: any) => m.metode === 'TRANSFER');
      const allocMap: Record<string, number> = {};
      for (const a of detail.allocations || []) {
        allocMap[a.tagihan_id] = (allocMap[a.tagihan_id] || 0) + Number(a.nominal_dialokasikan || 0);
      }
      setEditTrxForm({
        tanggal: detail.transaksi.tanggal,
        mode,
        tunai,
        transfer,
        tabungan,
        bank_tujuan: tfObj?.bank_tujuan || bankTujuan,
        pengirim: tfObj?.pengirim || '',
        auto_verify_transfer: detail.transaksi.status === 'SUCCESS',
        catatan: detail.transaksi.catatan || '',
        alasan_edit: '',
        allocMap,
      });
      setEditTrxModal(detail);
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function submitEditTransaction(e: React.FormEvent) {
    e.preventDefault();
    if (!editTrxModal) return;
    if (!editTrxForm.alasan_edit.trim()) {
      onNotify('Alasan koreksi pembayaran wajib diisi.', true);
      return;
    }
    const methods: any[] = [];
    if (editTrxForm.mode === 'TUNAI') {
      if (editTrxForm.tunai > 0) methods.push({ metode: 'TUNAI', nominal: editTrxForm.tunai });
    } else if (editTrxForm.mode === 'TRANSFER') {
      if (editTrxForm.transfer > 0) {
        methods.push({
          metode: 'TRANSFER',
          nominal: editTrxForm.transfer,
          bank_tujuan: editTrxForm.bank_tujuan,
          pengirim: editTrxForm.pengirim,
          tanggal_transfer: editTrxForm.tanggal,
          auto_verify_transfer: editTrxForm.auto_verify_transfer,
        });
      }
    } else if (editTrxForm.mode === 'TABUNGAN') {
      if (editTrxForm.tabungan > 0) methods.push({ metode: 'TABUNGAN', nominal: editTrxForm.tabungan });
    } else {
      if (editTrxForm.tunai > 0) methods.push({ metode: 'TUNAI', nominal: editTrxForm.tunai });
      if (editTrxForm.transfer > 0) {
        methods.push({
          metode: 'TRANSFER',
          nominal: editTrxForm.transfer,
          bank_tujuan: editTrxForm.bank_tujuan,
          pengirim: editTrxForm.pengirim,
          tanggal_transfer: editTrxForm.tanggal,
          auto_verify_transfer: editTrxForm.auto_verify_transfer,
        });
      }
      if (editTrxForm.tabungan > 0) methods.push({ metode: 'TABUNGAN', nominal: editTrxForm.tabungan });
    }
    if (methods.length === 0) {
      onNotify('Nominal metode pembayaran harus lebih dari Rp 0.', true);
      return;
    }
    const customAllocations = Object.entries(editTrxForm.allocMap)
      .filter(([, v]) => Number(v) > 0)
      .map(([tagihan_id, nominal]) => ({ tagihan_id, nominal: Number(nominal) }));

    setEditTrxBusy(true);
    try {
      const res = await apiFetch(`/transaksi/${editTrxModal.transaksi.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          tanggal: editTrxForm.tanggal,
          methods,
          custom_allocations: customAllocations.length > 0 ? customAllocations : undefined,
          catatan: editTrxForm.catatan,
          alasan_edit: editTrxForm.alasan_edit,
        }),
      });
      onNotify(`Transaksi ${editTrxModal.transaksi.no_transaksi} berhasil dikoreksi! Tagihan, Kas Sekolah, Kwitansi & Audit Log telah disinkronkan.`);
      setEditTrxModal(null);
      loadBase();
      if (res.kwitansi?.id) onOpenReceipt(res.kwitansi.id);
    } catch (err: any) {
      onNotify(err.message, true);
    } finally {
      setEditTrxBusy(false);
    }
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
      if (res.kwitansi?.id) onOpenReceipt(res.kwitansi.id, res.whatsapp_ready);
      else if (res.whatsapp_ready) onOpenWhatsApp({ initialData: res.whatsapp_ready });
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

  // Smart quick cash denomination suggestions (e.g. Uang Pas, round up to 50rb / 100rb)
  const cashSuggestions = useMemo(() => {
    if (jumlahBayar <= 0) return [];
    const set = new Set<number>([jumlahBayar]);
    const next50k = Math.ceil(jumlahBayar / 50000) * 50000;
    const next100k = Math.ceil(jumlahBayar / 100000) * 100000;
    if (next50k > jumlahBayar) set.add(next50k);
    if (next100k > jumlahBayar) set.add(next100k);
    if (next100k + 100000 <= jumlahBayar + 150000) set.add(next100k + 100000);
    return Array.from(set).slice(0, 4);
  }, [jumlahBayar]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2 bg-white p-2.5 rounded-2xl border border-slate-200/80 shadow-xs">
        {[
          { id: 'kasir', label: 'Kasir Pembayaran', icon: CreditCard },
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
          {/* Left: Search Student + Multi-Check Bills */}
          <div className="lg:col-span-3 bg-white p-5 rounded-2xl border border-slate-200/80 space-y-4 shadow-xs">
            <div>
              <h3 className="font-extrabold text-sm text-slate-900">1. Cari Siswa &amp; Ceklis Tagihan yang Dibayar</h3>
              <p className="text-xs text-slate-500">
                Ceklis 1 atau beberapa tagihan sekaligus — kolom <strong>Jumlah Bayar</strong> di kanan otomatis menjumlahkan tagihan tercentang.
              </p>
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
                    <div className="font-mono-num font-extrabold text-sm text-emerald-900">{formatRp(saldoTabungan)}</div>
                  </div>
                </div>

                {/* Mode Switcher when student has active Termin 1–6 (Akumulasi) */}
                {studentTermins.length > 0 && (
                  <div className="p-2 rounded-xl bg-indigo-50 border border-indigo-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="inline-flex items-center gap-1.5 font-bold text-indigo-950">
                      <CalendarRange className="w-4 h-4 text-indigo-700" />
                      Skema Termin Aktif ({studentTermins[0].paket_id} • {studentTermins[0].total_termin} Termin)
                    </div>
                    <div className="flex bg-white rounded-lg p-0.5 border border-indigo-200">
                      <button
                        type="button"
                        onClick={() => {
                          setKasirScopeMode('TERMIN');
                          const unpaidT = studentTermins.filter((tm: any) => Number(tm.sisa) > 0);
                          if (unpaidT.length > 0) {
                            setSelectedTerminIds([unpaidT[0].id]);
                            syncAmountsFromTotal(Number(unpaidT[0].sisa));
                          }
                        }}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${kasirScopeMode === 'TERMIN' ? 'bg-indigo-700 text-white' : 'text-indigo-800'}`}
                      >
                        Bayar Per Termin
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setKasirScopeMode('ITEM');
                          if (unpaidBills.length > 0) {
                            setSelectedBillIds([unpaidBills[0].id]);
                            setBillPayMap({ [unpaidBills[0].id]: Number(unpaidBills[0].sisa_tagihan) });
                            syncAmountsFromTotal(Number(unpaidBills[0].sisa_tagihan));
                          }
                        }}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${kasirScopeMode === 'ITEM' ? 'bg-emerald-700 text-white' : 'text-slate-700'}`}
                      >
                        Bayar Per Item Tagihan
                      </button>
                    </div>
                  </div>
                )}

                {kasirScopeMode === 'TERMIN' && studentTermins.length > 0 ? (
                  <div className="space-y-2">
                    <div className="text-[11px] text-indigo-900 bg-indigo-50/50 border border-indigo-100 rounded-xl px-3 py-2">
                      Ceklis 1 atau beberapa termin di bawah. Dana pembayaran termin otomatis dialokasikan ke komponen tagihan (<strong>Uang Pangkal/Daftar Ulang → Bangunan → SPP berurutan</strong>).
                    </div>
                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 text-slate-600">
                          <tr>
                            <th className="w-10 px-3 py-2 text-center">Pilih</th>
                            <th className="text-left px-3 py-2">Termin</th>
                            <th className="text-left px-3 py-2">Jatuh Tempo</th>
                            <th className="text-right px-3 py-2">Nominal</th>
                            <th className="text-right px-3 py-2">Sisa</th>
                            <th className="text-center px-3 py-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {studentTermins.map((tm: any) => {
                            const sisa = Number(tm.sisa || 0);
                            const isPaid = sisa <= 0;
                            const checked = selectedTerminIds.includes(tm.id);
                            return (
                              <tr
                                key={tm.id}
                                onClick={() => {
                                  if (isPaid) return;
                                  const next = checked
                                    ? selectedTerminIds.filter((id) => id !== tm.id)
                                    : [...selectedTerminIds, tm.id];
                                  setSelectedTerminIds(next);
                                  const sum = studentTermins
                                    .filter((x: any) => next.includes(x.id))
                                    .reduce((s: number, x: any) => s + Number(x.sisa || 0), 0);
                                  syncAmountsFromTotal(sum);
                                }}
                                className={isPaid ? 'bg-emerald-50/40 text-slate-400' : checked ? 'bg-indigo-50 cursor-pointer' : 'hover:bg-slate-50 cursor-pointer'}
                              >
                                <td className="px-3 py-2.5 text-center">
                                  <input type="checkbox" disabled={isPaid} checked={checked} onChange={() => {}} className="accent-indigo-700" />
                                </td>
                                <td className="px-3 py-2.5 font-bold text-slate-900">
                                  Termin {tm.termin_ke} / {tm.total_termin}
                                </td>
                                <td className="px-3 py-2.5 font-mono-num text-slate-600">{formatDate(tm.jatuh_tempo)}</td>
                                <td className="px-3 py-2.5 text-right font-mono-num">{formatRp(tm.nominal)}</td>
                                <td className="px-3 py-2.5 text-right font-mono-num font-bold text-amber-700">{formatRp(sisa)}</td>
                                <td className="px-3 py-2.5 text-center">
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${tm.status === 'LUNAS' ? 'bg-emerald-100 text-emerald-800' : tm.status === 'SEBAGIAN' ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-800'}`}>
                                    {tm.status}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <>
                {/* Quick Selection Bar */}
                {unpaidBills.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-slate-500 inline-flex items-center gap-1">
                        <Zap className="w-3.5 h-3.5 text-amber-500" /> Pilih Cepat:
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const ids = [unpaidBills[0].id];
                          const nextMap = { [unpaidBills[0].id]: Number(unpaidBills[0].sisa_tagihan) };
                          setSelectedBillIds(ids);
                          setBillPayMap(nextMap);
                          syncAmountsFromTotal(Number(unpaidBills[0].sisa_tagihan));
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-100 hover:text-emerald-900 font-bold cursor-pointer transition"
                      >
                        1 Tagihan Tertua
                      </button>
                      <button
                        type="button"
                        onClick={toggleAllBills}
                        className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100 font-bold cursor-pointer transition"
                      >
                        {selectedBillIds.length === unpaidBills.length
                          ? 'Kosongkan Ceklis'
                          : `Ceklis Semua (${formatRp(allUnpaidSum)})`}
                      </button>
                    </div>
                    <span className="font-bold text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
                      {selectedBillIds.length} dipilih • Total: <span className="font-mono-num">{formatRp(selectedBillsSum)}</span>
                    </span>
                  </div>
                )}

                <div className="max-h-80 overflow-y-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 sticky top-0">
                      <tr>
                        <th className="w-10 px-3 py-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={unpaidBills.length > 0 && selectedBillIds.length === unpaidBills.length}
                            onChange={toggleAllBills}
                            className="accent-emerald-700 cursor-pointer"
                            title="Pilih / Batal Semua"
                          />
                        </th>
                        <th className="text-left px-3 py-2.5">TA</th>
                        <th className="text-left px-3 py-2.5">Kewajiban</th>
                        <th className="text-right px-3 py-2.5">Sisa Tagihan</th>
                        <th className="text-right px-3 py-2.5 w-44">Nominal Bayar (Bisa Sebagian)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {unpaidBills.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-emerald-700 font-semibold">
                            Alhamdulillah, seluruh tagihan siswa ini sudah lunas!
                          </td>
                        </tr>
                      ) : (
                        unpaidBills.map((t: any, idx: number) => {
                          const checked = selectedBillIds.includes(t.id);
                          const due = Number(t.sisa_tagihan);
                          const payVal = checked ? Number(billPayMap[t.id] ?? due) : 0;
                          const sisaAfter = Math.max(0, due - payVal);
                          return (
                            <tr
                              key={t.id}
                              onClick={() => toggleBill(t.id)}
                              className={`cursor-pointer transition ${
                                checked ? 'bg-emerald-50/80' : idx === 0 ? 'bg-amber-50/35 hover:bg-slate-50' : 'hover:bg-slate-50'
                              }`}
                            >
                              <td className="px-3 py-2.5 text-center">
                                <input type="checkbox" checked={checked} onChange={() => {}} className="accent-emerald-700 cursor-pointer" />
                              </td>
                              <td className="px-3 py-2.5 font-mono-num text-[11px]">{t.tahun_ajaran}</td>
                              <td className="px-3 py-2.5">
                                <div className="font-semibold text-slate-900">
                                  {t.periode_label}
                                  {t.is_piutang_lama ? (
                                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-bold">
                                      PIUTANG LAMA
                                    </span>
                                  ) : null}
                                </div>
                                <div className="text-[10px] text-slate-500">JT: {formatDate(t.jatuh_tempo)}</div>
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono-num font-bold text-amber-700">
                                {formatRp(due)}
                              </td>
                              <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                                {checked ? (
                                  <div className="space-y-0.5">
                                    <RupiahInput
                                      value={payVal}
                                      onChange={(v) => updateBillCustomAmount(t.id, due, v)}
                                    />
                                    {sisaAfter > 0 && (
                                      <div className="text-[10px] font-semibold text-blue-700">
                                        Sebagian • Sisa: {formatRp(sisaAfter)}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-slate-400">Ceklis untuk isi</span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Right: Smart Combobox Payment Form with Auto Jumlah Bayar, Jumlah Dibayar & Kembalian */}
          <form onSubmit={submitPayment} className="lg:col-span-2 bg-white p-5 rounded-2xl border border-slate-200/80 space-y-3.5 text-xs shadow-xs">
            <h3 className="font-extrabold text-sm text-slate-900">2. Detail Pembayaran &amp; Hitung Kembalian</h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Tanggal Bayar</label>
                <input
                  type="date"
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                />
              </div>

              {/* Payment Method Combobox */}
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Metode Pembayaran *</label>
                <select
                  value={payMode}
                  onChange={(e) => {
                    const nextMode = e.target.value as PaymentMethodMode;
                    setPayMode(nextMode);
                    if (nextMode === 'TUNAI') {
                      setJumlahDibayarTunai(jumlahBayar);
                    } else if (nextMode === 'TRANSFER') {
                      setNominalTransfer(jumlahBayar);
                    } else if (nextMode === 'TABUNGAN') {
                      setNominalTabungan(Math.min(jumlahBayar, saldoTabungan));
                    } else {
                      const tabPart = Math.min(jumlahBayar, saldoTabungan);
                      const rem = Math.max(0, jumlahBayar - tabPart);
                      setKombTabungan(tabPart);
                      setKombTunai(rem);
                      setKombTunaiDiterima(rem);
                      setKombTransfer(0);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl border-2 border-emerald-600/60 bg-emerald-50/40 font-bold text-emerald-950 focus:outline-none focus:ring-2 focus:ring-emerald-600 cursor-pointer"
                >
                  <option value="TUNAI">Tunai (Cash)</option>
                  <option value="TRANSFER">Transfer Bank</option>
                  <option value="TABUNGAN">Potong Tabungan Siswa</option>
                  <option value="KOMBINASI">Kombinasi (Campuran)</option>
                </select>
              </div>
            </div>

            {/* Jumlah Bayar Box (Otomatis dari ceklis tagihan — tampil jelas untuk semua metode!) */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold text-slate-700">
                    Jumlah Bayar{' '}
                    <span className="font-normal text-slate-500">
                      ({selectedBillIds.length} tagihan diceklis)
                    </span>
                  </label>
                  {selectedBillsSum > 0 && jumlahBayar !== selectedBillsSum && (
                    <button
                      type="button"
                      onClick={() => syncAmountsFromTotal(selectedBillsSum)}
                      className="text-[10px] font-bold text-emerald-700 hover:underline cursor-pointer"
                    >
                      Reset ke {formatRp(selectedBillsSum)}
                    </button>
                  )}
                </div>
                <RupiahInput
                  value={jumlahBayar}
                  onChange={(v) => {
                    setJumlahBayar(v);
                    if (payMode === 'TRANSFER') setNominalTransfer(v);
                    if (payMode === 'TABUNGAN') setNominalTabungan(Math.min(v, saldoTabungan));
                  }}
                />
              </div>

              {/* MODE 1: TUNAI — Jumlah Bayar, Jumlah Dibayar (Uang Diterima), Kembalian */}
              {payMode === 'TUNAI' && (
                <div className="space-y-3 pt-2 border-t border-slate-200">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="font-bold text-slate-800 inline-flex items-center gap-1.5">
                        <Banknote className="w-3.5 h-3.5 text-emerald-700" /> Jumlah Dibayar (Uang Diterima)
                      </label>
                    </div>
                    <RupiahInput
                      value={jumlahDibayarTunai}
                      onChange={setJumlahDibayarTunai}
                      placeholder="Masukkan uang yang diberikan"
                    />
                    {/* Quick cash denomination buttons */}
                    {cashSuggestions.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {cashSuggestions.map((amt, idx) => (
                          <button
                            key={amt}
                            type="button"
                            onClick={() => setJumlahDibayarTunai(amt)}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition cursor-pointer ${
                              jumlahDibayarTunai === amt
                                ? 'bg-emerald-700 text-white border-emerald-700'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-500'
                            }`}
                          >
                            {idx === 0 ? 'Uang Pas' : formatRp(amt)}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Kembalian Textbox (Read-only highlighted) */}
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Kembalian</label>
                    <div className="relative flex items-center">
                      <span className="pointer-events-none select-none absolute left-3 text-[11px] font-bold text-emerald-700">
                        Rp
                      </span>
                      <input
                        type="text"
                        readOnly
                        value={new Intl.NumberFormat('id-ID').format(tunaiKembalian)}
                        className={`w-full pl-9 pr-3 py-2.5 rounded-xl border font-mono-num text-sm font-extrabold focus:outline-none ${
                          tunaiKembalian > 0
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                            : 'bg-slate-100 border-slate-200 text-slate-600'
                        }`}
                      />
                    </div>
                  </div>

                  {tunaiKurang > 0 && jumlahDibayarTunai > 0 && (
                    <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-[11px] text-blue-800 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                      <span>
                        <strong>Pembayaran Sebagian:</strong> Uang diterima kurang{' '}
                        <strong className="font-mono-num">{formatRp(tunaiKurang)}</strong> dari total ceklis. Sistem akan mencatat pembayaran{' '}
                        <strong className="font-mono-num">{formatRp(tunaiRecorded)}</strong> dan sisanya tetap menjadi tunggakan.
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* MODE 2: TRANSFER BANK */}
              {payMode === 'TRANSFER' && (
                <div className="space-y-2.5 pt-2 border-t border-slate-200">
                  <div>
                    <label className="font-bold text-slate-800 inline-flex items-center gap-1.5 mb-1">
                      <Building className="w-3.5 h-3.5 text-emerald-700" /> Nominal Transfer (Sesuai Bukti Bank)
                    </label>
                    <RupiahInput value={nominalTransfer} onChange={setNominalTransfer} />
                    {transferSelisih !== 0 && nominalTransfer > 0 && (
                      <div className={`mt-1.5 text-[11px] font-semibold ${transferSelisih > 0 ? 'text-teal-700' : 'text-blue-700'}`}>
                        {transferSelisih > 0
                          ? `Lebih ${formatRp(transferSelisih)} dari tagihan tercentang (otomatis dialokasikan ke kewajiban berikutnya).`
                          : `Pembayaran sebagian (kurang ${formatRp(Math.abs(transferSelisih))} dari tagihan tercentang).`}
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Rekening Bank Tujuan</label>
                    {bankAccounts.length > 0 ? (
                      <select
                        value={bankTujuan}
                        onChange={(e) => setBankTujuan(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                      >
                        {bankAccounts.map((b: any, i: number) => (
                          <option key={i} value={`${b.bank} — ${b.no_rek}`}>
                            {b.bank} ({b.no_rek})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        value={bankTujuan}
                        onChange={(e) => setBankTujuan(e.target.value)}
                        placeholder="Bank Tujuan"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                      />
                    )}
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Nama Pengirim di Rekening</label>
                    <input
                      value={pengirim}
                      onChange={(e) => setPengirim(e.target.value)}
                      placeholder="Nama pemilik rekening pengirim"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                    />
                  </div>

                  <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-800 cursor-pointer hover:underline">
                    <Upload className="w-3.5 h-3.5" /> {fileId ? 'Bukti Foto Terunggah ✓' : 'Unggah Foto Bukti Transfer (Privat)'}
                    <input type="file" accept="image/*,.pdf" onChange={handleUploadProof} className="hidden" />
                  </label>

                  {hasPerm(user, 'transaksi:verify_transfer') && (
                    <label className="flex items-center gap-2 text-[11px] text-slate-700 pt-1">
                      <input type="checkbox" checked={autoVerify} onChange={(e) => setAutoVerify(e.target.checked)} className="accent-emerald-700" />
                      Langsung Verifikasi (jika mutasi bank sudah dicek)
                    </label>
                  )}
                </div>
              )}

              {/* MODE 3: POTONG TABUNGAN SISWA */}
              {payMode === 'TABUNGAN' && (
                <div className="space-y-3 pt-2 border-t border-slate-200">
                  <div className="p-3 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-between">
                    <span className="font-semibold text-teal-900">Saldo Tabungan Siswa</span>
                    <strong className="font-mono-num text-sm text-teal-900">{formatRp(saldoTabungan)}</strong>
                  </div>

                  <div>
                    <label className="font-bold text-slate-800 inline-flex items-center gap-1.5 mb-1">
                      <PiggyBank className="w-3.5 h-3.5 text-teal-700" /> Nominal Potong Tabungan
                    </label>
                    <RupiahInput value={nominalTabungan} onChange={setNominalTabungan} />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Estimasi Sisa Saldo Tabungan</label>
                    <div className="relative flex items-center">
                      <span className="pointer-events-none select-none absolute left-3 text-[11px] font-bold text-teal-700">Rp</span>
                      <input
                        type="text"
                        readOnly
                        value={tabunganOverBalance ? 'Saldo Tidak Cukup' : new Intl.NumberFormat('id-ID').format(Math.max(0, tabunganSisaSaldo))}
                        className={`w-full pl-9 pr-3 py-2.5 rounded-xl border font-mono-num text-sm font-extrabold focus:outline-none ${
                          tabunganOverBalance
                            ? 'bg-rose-50 border-rose-300 text-rose-700'
                            : 'bg-teal-50/70 border-teal-200 text-teal-900'
                        }`}
                      />
                    </div>
                  </div>

                  {(tabunganOverBalance || (tabunganKurangDariTagihan > 0 && saldoTabungan < jumlahBayar)) && (
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 space-y-2">
                      <div>
                        Saldo tabungan ({formatRp(saldoTabungan)}) belum cukup melunasi penuh {formatRp(jumlahBayar)} (kurang{' '}
                        <strong className="font-mono-num">{formatRp(Math.max(0, jumlahBayar - saldoTabungan))}</strong>).
                      </div>
                      <button
                        type="button"
                        onClick={switchToCombinationWithSavings}
                        className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
                      >
                        Lanjutkan Pakai Kombinasi (Tabungan + Tunai)
                      </button>
                    </div>
                  )}
                  <p className="text-[10px] text-teal-700 font-medium">
                    Sesuai PRD §20.3, potong tabungan mengurangi saldo tabungan &amp; tagihan siswa tanpa dihitung dobel sebagai penerimaan kas baru.
                  </p>
                </div>
              )}

              {/* MODE 4: KOMBINASI (PRD §19.4) */}
              {payMode === 'KOMBINASI' && (
                <div className="space-y-2.5 pt-2 border-t border-slate-200">
                  <div className="text-[11px] font-bold text-emerald-900 inline-flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-emerald-700" /> Rincian Metode Kombinasi (PRD §19.4)
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">Porsi Tunai</label>
                      <RupiahInput
                        value={kombTunai}
                        onChange={(v) => {
                          setKombTunai(v);
                          if (kombTunaiDiterima < v) setKombTunaiDiterima(v);
                        }}
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">Uang Tunai Diterima</label>
                      <RupiahInput value={kombTunaiDiterima} onChange={setKombTunaiDiterima} />
                    </div>
                  </div>
                  {kombKembalian > 0 && (
                    <div className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800 flex justify-between">
                      <span>Kembalian Tunai:</span>
                      <span className="font-mono-num">{formatRp(kombKembalian)}</span>
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">Porsi Transfer Bank</label>
                      <RupiahInput value={kombTransfer} onChange={setKombTransfer} />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">
                        Potong Tabungan <span className="text-[10px] text-teal-700">(Maks {formatRp(saldoTabungan)})</span>
                      </label>
                      <RupiahInput value={kombTabungan} onChange={setKombTabungan} />
                    </div>
                  </div>
                  {kombTransfer > 0 && (
                    <div className="space-y-2 pl-2.5 border-l-2 border-emerald-500 pt-1">
                      <select value={bankTujuan} onChange={(e) => setBankTujuan(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white">
                        {bankAccounts.map((b: any, i: number) => (
                          <option key={i} value={`${b.bank} — ${b.no_rek}`}>{b.bank} ({b.no_rek})</option>
                        ))}
                      </select>
                      <input value={pengirim} onChange={(e) => setPengirim(e.target.value)} placeholder="Nama Pengirim Transfer" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white" />
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-800 cursor-pointer">
                        <Upload className="w-3.5 h-3.5" /> {fileId ? 'Bukti Terunggah ✓' : 'Unggah Bukti Transfer'}
                        <input type="file" accept="image/*,.pdf" onChange={handleUploadProof} className="hidden" />
                      </label>
                      {hasPerm(user, 'transaksi:verify_transfer') && (
                        <label className="flex items-center gap-2 text-[11px] text-slate-700">
                          <input type="checkbox" checked={autoVerify} onChange={(e) => setAutoVerify(e.target.checked)} className="accent-emerald-700" />
                          Langsung Verifikasi Transfer
                        </label>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block font-semibold text-slate-600 mb-1">Catatan (Opsional)</label>
              <input
                value={catatan}
                onChange={(e) => setCatatan(e.target.value)}
                placeholder="Keterangan tambahan..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>

            {/* Live Summary Bar */}
            <div className="p-3.5 rounded-xl bg-emerald-950 text-white space-y-1">
              <div className="flex justify-between items-center">
                <span className="text-[11px] text-emerald-200 font-semibold">Nominal Dicatat ke Sistem</span>
                <span className="font-mono-num text-base font-extrabold">{formatRp(effectiveTotalToRecord)}</span>
              </div>
              {payMode === 'TUNAI' && tunaiKembalian > 0 && (
                <div className="flex justify-between items-center text-[11px] text-amber-300 font-bold pt-1 border-t border-white/10">
                  <span>Kembalian ke Orang Tua</span>
                  <span className="font-mono-num">{formatRp(tunaiKembalian)}</span>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={
                submitting ||
                !selectedSiswaId ||
                effectiveTotalToRecord <= 0 ||
                (payMode === 'TABUNGAN' && tabunganOverBalance) ||
                isArchived ||
                !hasPerm(user, 'transaksi:create')
              }
              className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer disabled:opacity-50"
            >
              {submitting
                ? 'Memproses...'
                : hasUnverifiedTransfer
                ? 'Simpan (Menunggu Verifikasi Transfer)'
                : 'Proses Pembayaran & Terbitkan Kwitansi'}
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
                          {!tr.is_reversal && tr.status !== 'REVERSED' && hasPerm(user, 'transaksi:edit') && !isArchived && (
                            <button onClick={() => openEditTrxModal(tr)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-bold cursor-pointer">
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                          )}
                          {tr.kwitansi_id && (
                            <button onClick={() => onOpenReceipt(tr.kwitansi_id)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold cursor-pointer">
                              <Printer className="w-3 h-3" /> Kwitansi
                            </button>
                          )}
                          {hasPerm(user, 'whatsapp:send') && (
                            <button onClick={() => onOpenWhatsApp({ transaksiId: tr.id })} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold cursor-pointer">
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
                    <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2">
                      {m.kwitansi_id && (
                        <button onClick={() => onOpenReceipt(m.kwitansi_id)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold cursor-pointer">
                          <Printer className="w-3 h-3" /> Bukti
                        </button>
                      )}
                      {hasPerm(user, 'whatsapp:send') && (m.jenis_mutasi === 'SETORAN' || m.jenis_mutasi === 'PENARIKAN') && (
                        <button
                          onClick={() => onOpenWhatsApp({ tabunganMutasiId: m.id })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold cursor-pointer"
                        >
                          <MessageCircle className="w-3 h-3" /> WA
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

      {/* Edit Pembayaran Siswa Modal */}
      {editTrxModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop">
          <form onSubmit={submitEditTransaction} className="bg-white rounded-2xl max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl animate-modal-enter text-xs">
            <div className="px-5 py-3.5 bg-emerald-950 text-white flex items-center justify-between">
              <div>
                <h3 className="font-extrabold text-sm">Edit Pembayaran Siswa — {editTrxModal.transaksi.no_transaksi}</h3>
                <p className="text-[11px] text-emerald-200">
                  {editTrxModal.transaksi.siswa_nama} ({editTrxModal.transaksi.unit_kode} • {editTrxModal.transaksi.nama_kelas || '-'}) • Saldo Tabungan: {formatRp(editTrxModal.saldo_tabungan || 0)}
                </p>
              </div>
              <button type="button" onClick={() => setEditTrxModal(null)} className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Tanggal Pembayaran</label>
                  <input type="date" value={editTrxForm.tanggal} onChange={(e) => setEditTrxForm({ ...editTrxForm, tanggal: e.target.value })} required className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Metode Pembayaran</label>
                  <select
                    value={editTrxForm.mode}
                    onChange={(e) => {
                      const nextMode = e.target.value as PaymentMethodMode;
                      const currentTotal =
                        (editTrxForm.mode === 'TUNAI'
                          ? editTrxForm.tunai
                          : editTrxForm.mode === 'TRANSFER'
                          ? editTrxForm.transfer
                          : editTrxForm.mode === 'TABUNGAN'
                          ? editTrxForm.tabungan
                          : editTrxForm.tunai + editTrxForm.transfer + editTrxForm.tabungan) || Number(editTrxModal.transaksi.total_bayar);
                      setEditTrxForm({
                        ...editTrxForm,
                        mode: nextMode,
                        tunai: nextMode === 'TUNAI' ? currentTotal : nextMode === 'KOMBINASI' ? editTrxForm.tunai : 0,
                        transfer: nextMode === 'TRANSFER' ? currentTotal : nextMode === 'KOMBINASI' ? editTrxForm.transfer : 0,
                        tabungan: nextMode === 'TABUNGAN' ? currentTotal : nextMode === 'KOMBINASI' ? editTrxForm.tabungan : 0,
                      });
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-emerald-500 bg-emerald-50/40 font-bold text-emerald-950"
                  >
                    <option value="TUNAI">Tunai (Cash)</option>
                    <option value="TRANSFER">Transfer Bank</option>
                    <option value="TABUNGAN">Potong Tabungan Siswa</option>
                    <option value="KOMBINASI">Kombinasi (Campuran)</option>
                  </select>
                </div>
              </div>

              {/* Method Amounts */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                {editTrxForm.mode === 'TUNAI' && (
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Nominal Pembayaran Tunai (Rp)</label>
                    <RupiahInput value={editTrxForm.tunai} onChange={(v) => setEditTrxForm({ ...editTrxForm, tunai: v })} />
                  </div>
                )}
                {editTrxForm.mode === 'TRANSFER' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Nominal Transfer (Rp)</label>
                      <RupiahInput value={editTrxForm.transfer} onChange={(v) => setEditTrxForm({ ...editTrxForm, transfer: v })} />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">Bank Tujuan</label>
                      <input value={editTrxForm.bank_tujuan} onChange={(e) => setEditTrxForm({ ...editTrxForm, bank_tujuan: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white" />
                    </div>
                    <div className="sm:col-span-2 flex items-center justify-between gap-2">
                      <input value={editTrxForm.pengirim} onChange={(e) => setEditTrxForm({ ...editTrxForm, pengirim: e.target.value })} placeholder="Nama pengirim di rekening" className="flex-1 px-3 py-2 rounded-xl border border-slate-200 bg-white" />
                      <label className="flex items-center gap-1.5 font-semibold text-slate-700 shrink-0">
                        <input type="checkbox" checked={editTrxForm.auto_verify_transfer} onChange={(e) => setEditTrxForm({ ...editTrxForm, auto_verify_transfer: e.target.checked })} />
                        Terverifikasi (SUCCESS)
                      </label>
                    </div>
                  </div>
                )}
                {editTrxForm.mode === 'TABUNGAN' && (
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Nominal Potong Tabungan (Rp)</label>
                    <RupiahInput value={editTrxForm.tabungan} onChange={(v) => setEditTrxForm({ ...editTrxForm, tabungan: v })} />
                  </div>
                )}
                {editTrxForm.mode === 'KOMBINASI' && (
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">Tunai</label>
                      <RupiahInput value={editTrxForm.tunai} onChange={(v) => setEditTrxForm({ ...editTrxForm, tunai: v })} />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">Transfer</label>
                      <RupiahInput value={editTrxForm.transfer} onChange={(v) => setEditTrxForm({ ...editTrxForm, transfer: v })} />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">Tabungan</label>
                      <RupiahInput value={editTrxForm.tabungan} onChange={(v) => setEditTrxForm({ ...editTrxForm, tabungan: v })} />
                    </div>
                  </div>
                )}
              </div>

              {/* Per-bill Allocation Editor */}
              {(() => {
                const oldAllocByBill: Record<string, number> = {};
                for (const a of editTrxModal.allocations || []) {
                  oldAllocByBill[a.tagihan_id] = (oldAllocByBill[a.tagihan_id] || 0) + Number(a.nominal_dialokasikan || 0);
                }
                const editableBills = (editTrxModal.student_bills || []).filter(
                  (b: any) => Number(b.sisa_tagihan) > 0 || (oldAllocByBill[b.id] || 0) > 0
                );
                const sumAlloc = Object.values(editTrxForm.allocMap).reduce((s, v) => s + Number(v || 0), 0);
                return (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-800">Penyesuaian Alokasi Tagihan (Total Alokasi: <span className="font-mono-num text-emerald-700">{formatRp(sumAlloc)}</span>)</span>
                      <button
                        type="button"
                        onClick={() => {
                          if (editTrxForm.mode === 'TUNAI') setEditTrxForm({ ...editTrxForm, tunai: sumAlloc });
                          else if (editTrxForm.mode === 'TRANSFER') setEditTrxForm({ ...editTrxForm, transfer: sumAlloc });
                          else if (editTrxForm.mode === 'TABUNGAN') setEditTrxForm({ ...editTrxForm, tabungan: sumAlloc });
                        }}
                        className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                      >
                        Samakan Nominal Metode ke {formatRp(sumAlloc)}
                      </button>
                    </div>
                    <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-xl">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 text-slate-600 sticky top-0">
                          <tr>
                            <th className="text-left px-3 py-2">Komponen Tagihan</th>
                            <th className="text-right px-3 py-2">Maks Tersedia</th>
                            <th className="text-right px-3 py-2 w-40">Nominal Dialokasikan</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {editableBills.map((b: any) => {
                            const maxAvail = Number(b.sisa_tagihan || 0) + (oldAllocByBill[b.id] || 0);
                            const val = Number(editTrxForm.allocMap[b.id] || 0);
                            return (
                              <tr key={b.id}>
                                <td className="px-3 py-2">
                                  <div className="font-semibold text-slate-900">{b.periode_label}</div>
                                  <div className="text-[10px] text-slate-500">{b.jenis_nama}</div>
                                </td>
                                <td className="px-3 py-2 text-right font-mono-num text-slate-600">{formatRp(maxAvail)}</td>
                                <td className="px-3 py-1.5 text-right">
                                  <RupiahInput
                                    value={val}
                                    onChange={(v) => {
                                      const clamped = Math.max(0, Math.min(maxAvail, v));
                                      setEditTrxForm({
                                        ...editTrxForm,
                                        allocMap: { ...editTrxForm.allocMap, [b.id]: clamped },
                                      });
                                    }}
                                  />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Catatan Transaksi</label>
                  <input value={editTrxForm.catatan} onChange={(e) => setEditTrxForm({ ...editTrxForm, catatan: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
                <div>
                  <label className="block font-bold text-rose-800 mb-1">Alasan Koreksi / Edit (Wajib untuk Audit Log) *</label>
                  <input
                    value={editTrxForm.alasan_edit}
                    onChange={(e) => setEditTrxForm({ ...editTrxForm, alasan_edit: e.target.value })}
                    required
                    placeholder="Contoh: Salah input nominal / metode seharusnya Transfer"
                    className="w-full px-3 py-2 rounded-xl border border-rose-300 bg-rose-50/40"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                Otomatis menyinkronkan Tagihan, Kas Sekolah, Tabungan, Kwitansi PDF &amp; Audit Log.
              </span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setEditTrxModal(null)} className="px-4 py-2 rounded-xl border border-slate-200 bg-white font-semibold cursor-pointer">Batal</button>
                <button type="submit" disabled={editTrxBusy} className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer disabled:opacity-50">
                  {editTrxBusy ? 'Menyimpan...' : 'Simpan Koreksi Pembayaran'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal config={confirmCfg} onClose={() => setConfirmCfg(null)} />
      <ImagePreviewModal fileId={previewFileId} onClose={() => setPreviewFileId(null)} />
    </div>
  );
};
