import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Database,
  ReceiptText,
  CreditCard,
  Wallet,
  FileBarChart2,
  ShieldCheck,
  GraduationCap,
  LogOut,
  Menu,
  X,
  Lock,
  CheckCircle2,
  AlertTriangle,
  Calendar,
  Bell,
  PanelLeftClose,
  PanelLeftOpen,
  KeyRound,
  RefreshCw,
} from 'lucide-react';
import { apiFetch, AuthUser, formatRp, getToken, hasPerm, setToken } from './lib/api';
import { LoginPage } from './components/LoginPage';
import { PublicVerifyPage } from './components/PublicVerifyPage';
import { ReceiptModal } from './components/ReceiptModal';
import { WhatsAppModal } from './components/WhatsAppModal';
import { ChangePasswordModal } from './components/UiKit';
import { DashboardPage } from './pages/DashboardPage';
import { MasterDataPage } from './pages/MasterDataPage';
import { BillingPage } from './pages/BillingPage';
import { PaymentPage } from './pages/PaymentPage';
import { CashExpensePage } from './pages/CashExpensePage';
import { ReportsPage } from './pages/ReportsPage';
import { ParentPortalPage } from './pages/ParentPortalPage';
import { SystemAdminPage } from './pages/SystemAdminPage';

export function App() {
  const verifyToken = new URLSearchParams(window.location.search).get('verify');
  if (verifyToken) {
    return <PublicVerifyPage token={verifyToken} />;
  }

  const [user, setUser] = useState<AuthUser | null>(null);
  const [dbInfo, setDbInfo] = useState<any>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [refreshTick, setRefreshTick] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [years, setYears] = useState<any[]>([]);
  const [selectedYearId, setSelectedYearId] = useState('TA-2026-2027');
  const [units, setUnits] = useState<any[]>([]);

  const [pendingNotif, setPendingNotif] = useState<any>({ total_pending: 0, pending_transfers: [], pending_expenses: [] });
  const [bellOpen, setBellOpen] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);

  const [receiptModal, setReceiptModal] = useState<{ kwitansiId: string; whatsappReady?: any } | null>(null);
  const [waModal, setWaModal] = useState<{ transaksiId?: string; tabunganMutasiId?: string; initialData?: any } | null>(null);
  const [changePwOpen, setChangePwOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; isErr?: boolean } | null>(null);

  function notify(msg: string, isErr = false) {
    setToast({ msg, isErr });
    setTimeout(() => setToast(null), 4500);
  }

  function refreshPendingNotif(u?: AuthUser | null) {
    const target = u ?? user;
    if (!target || target.role_code === 'ORANG_TUA') return;
    apiFetch('/notifications/pending').then(setPendingNotif).catch(() => {});
  }

  async function loadBootstrapMeta(u: AuthUser) {
    const [taList, unitList] = await Promise.all([apiFetch('/tahun-ajaran'), apiFetch('/units')]);
    setYears(taList);
    setUnits(unitList);
    const activeTa = taList.find((t: any) => Number(t.is_archived) === 0) || taList[0];
    if (activeTa) setSelectedYearId(activeTa.id);
    if (u.role_code === 'ORANG_TUA') {
      setActiveTab('portal_ortu');
    } else {
      setActiveTab('dashboard');
      refreshPendingNotif(u);
    }
  }

  useEffect(() => {
    const onUnauthorized = () => setUser(null);
    const onOutsideClick = (e: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) setBellOpen(false);
    };
    window.addEventListener('sikeu-unauthorized', onUnauthorized);
    document.addEventListener('mousedown', onOutsideClick);

    if (getToken()) {
      apiFetch('/auth/me')
        .then((res) => {
          setUser(res.user);
          setDbInfo(res.database);
          return loadBootstrapMeta(res.user);
        })
        .catch(() => setToken(null))
        .finally(() => setAuthChecked(true));
    } else {
      setAuthChecked(true);
    }
    return () => {
      window.removeEventListener('sikeu-unauthorized', onUnauthorized);
      document.removeEventListener('mousedown', onOutsideClick);
    };
  }, []);

  useEffect(() => {
    if (user && user.role_code !== 'ORANG_TUA') {
      refreshPendingNotif(user);
    }
  }, [activeTab, refreshTick]);

  async function handleLogout() {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setToken(null);
    setUser(null);
  }

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-emerald-950 via-emerald-900 to-slate-950 p-6">
        <div className="animate-modal-enter bg-white/95 backdrop-blur-md rounded-3xl p-8 max-w-sm w-full text-center shadow-2xl border border-white/20 space-y-5">
          <div className="mx-auto w-24 h-24 rounded-2xl bg-emerald-50 border border-emerald-200/80 p-3 flex items-center justify-center shadow-inner">
            <img src="/logo-bu.png" alt="Logo Bustanul Ulum" className="w-full h-full object-contain" />
          </div>
          <div>
            <div className="text-xs font-extrabold uppercase tracking-[0.2em] text-emerald-700">SIKEU-BU v1.2</div>
            <h1 className="text-lg font-extrabold text-slate-900 mt-1">Yayasan Keluarga Muslim</h1>
            <p className="text-xs text-slate-500 mt-0.5">Memuat sesi &amp; data keuangan...</p>
          </div>
          <div className="h-2 w-full rounded-full overflow-hidden bg-slate-100">
            <div className="h-full w-full shimmer-box rounded-full" />
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        onLoggedIn={(u) => {
          setUser(u);
          apiFetch('/health').then((h) => setDbInfo(h.database)).catch(() => {});
          loadBootstrapMeta(u);
        }}
      />
    );
  }

  const currentYear = years.find((y) => y.id === selectedYearId);
  const isArchived = Number(currentYear?.is_archived ?? 0) === 1;

  const navItems = [
    { id: 'dashboard', label: 'Dashboard Yayasan', icon: LayoutDashboard, show: hasPerm(user, 'dashboard:view') },
    { id: 'portal_ortu', label: 'Portal Orang Tua', icon: GraduationCap, show: hasPerm(user, 'portal_ortu:view') },
    { id: 'master', label: 'Data Master & Excel', icon: Database, show: hasPerm(user, 'master:view') },
    { id: 'tagihan', label: 'Tarif, Potongan & Tagihan', icon: ReceiptText, show: hasPerm(user, 'tagihan:view', 'tarif:view') },
    { id: 'transaksi', label: 'Pembayaran & Tabungan', icon: CreditCard, show: hasPerm(user, 'transaksi:view', 'tabungan:view'), badge: pendingNotif.pending_transfers.length },
    { id: 'kas', label: 'Kas Sekolah & Pengeluaran', icon: Wallet, show: hasPerm(user, 'kas:view', 'pengeluaran:view'), badge: pendingNotif.pending_expenses.length },
    { id: 'laporan', label: 'Laporan & Arsip Kwitansi', icon: FileBarChart2, show: hasPerm(user, 'laporan:view', 'kwitansi:view') && user.role_code !== 'ORANG_TUA' },
    { id: 'admin', label: 'Sistem, Audit & Backup', icon: ShieldCheck, show: hasPerm(user, 'audit:view', 'users:manage', 'backup:manage', 'archive:manage') },
  ].filter((n) => n.show);

  const activeNav = navItems.find((n) => n.id === activeTab);

  const SidebarContent = ({ compact = false }: { compact?: boolean }) => (
    <div className="h-full flex flex-col bg-emerald-950 text-white">
      <div className={`px-4 py-4 border-b border-white/10 flex items-center ${compact ? 'justify-center' : 'justify-between'} gap-2 shrink-0`}>
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-white p-1.5 flex items-center justify-center shadow-md ring-2 ring-emerald-400/40 shrink-0">
            <img src="/logo-bu.png" alt="Logo Bustanul Ulum" className="w-full h-full object-contain" />
          </div>
          {!compact && (
            <div className="min-w-0">
              <div className="font-extrabold text-sm tracking-tight truncate">SIKEU-BU</div>
              <div className="text-[10px] text-emerald-300/85 truncate">Yayasan Keluarga Muslim</div>
            </div>
          )}
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              title={compact ? item.label : undefined}
              onClick={() => {
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center ${compact ? 'justify-center px-2' : 'justify-between px-3.5'} py-2.5 rounded-xl text-xs font-bold transition text-left cursor-pointer relative ${
                active
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-emerald-100/80 hover:bg-white/8 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-emerald-300'}`} />
                {!compact && <span className="truncate">{item.label}</span>}
              </span>
              {!compact && item.badge && item.badge > 0 ? (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-amber-950 text-[10px] font-black font-mono-num">
                  {item.badge}
                </span>
              ) : null}
              {compact && item.badge && item.badge > 0 ? (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-amber-400" />
              ) : null}
            </button>
          );
        })}
      </nav>

      <div className={`p-3 border-t border-white/10 shrink-0 text-[10px] text-emerald-200/75 ${compact ? 'text-center' : 'space-y-1'}`}>
        {compact ? (
          <span title={dbInfo?.isCloud ? 'PostgreSQL Cloud Gratis' : 'SQLite Lokal'} className="inline-block w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
        ) : (
          <>
            <div className="flex items-center gap-1.5 font-bold text-emerald-300">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              {dbInfo?.isCloud ? 'PostgreSQL Cloud Gratis' : 'SQLite Lokal (Siap Cloud)'}
            </div>
            <div className="truncate opacity-75">Tanpa Google Drive • v1.2</div>
          </>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Fixed Left Sidebar — Collapsible on Desktop */}
      <aside className={`hidden lg:block fixed inset-y-0 left-0 z-30 shadow-xl transition-all duration-200 ${sidebarCollapsed ? 'w-20' : 'w-64'}`}>
        <SidebarContent compact={sidebarCollapsed} />
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full relative z-10 animate-drawer-enter shadow-2xl">
            <SidebarContent />
          </div>
          <div className="flex-1 bg-slate-900/60 backdrop-blur-[2px] animate-backdrop" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Column */}
      <div className={`flex-1 flex flex-col min-w-0 transition-all duration-200 ${sidebarCollapsed ? 'lg:pl-20' : 'lg:pl-64'}`}>
        {/* Sticky Modern Header */}
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 lg:px-6 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button onClick={() => setMobileMenuOpen(true)} className="lg:hidden p-2 rounded-xl hover:bg-slate-100 text-slate-700 cursor-pointer">
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <button
              onClick={() => setSidebarCollapsed((c) => !c)}
              title={sidebarCollapsed ? 'Perlebar Sidebar' : 'Kecilkan Sidebar'}
              className="hidden lg:inline-flex p-2 rounded-xl hover:bg-slate-100 text-slate-600 cursor-pointer"
            >
              {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>

            <div className="hidden xl:block border-r border-slate-200 pr-3 mr-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Modul Aktif</div>
              <div className="text-xs font-extrabold text-slate-900 leading-tight">{activeNav?.label || 'SIKEU-BU'}</div>
            </div>

            {user.role_code !== 'ORANG_TUA' && years.length > 0 && (
              <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5">
                <Calendar className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span className="text-[11px] font-semibold text-slate-500 hidden sm:inline">TA:</span>
                <select
                  value={selectedYearId}
                  onChange={(e) => setSelectedYearId(e.target.value)}
                  className="text-xs font-extrabold text-slate-900 bg-transparent focus:outline-none cursor-pointer"
                >
                  {years.map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.nama} {Number(y.is_archived) === 1 ? '(ARSIP READ-ONLY)' : '(AKTIF)'}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Refresh button */}
            <button
              onClick={() => {
                setRefreshTick((t) => t + 1);
                notify('Data halaman diperbarui.');
              }}
              title="Muat Ulang Data"
              className="p-2 rounded-xl hover:bg-slate-100 text-slate-600 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>

            {/* Pending Approvals Notification Bell (Paket A) */}
            {user.role_code !== 'ORANG_TUA' && (
              <div ref={bellRef} className="relative">
                <button
                  onClick={() => setBellOpen((o) => !o)}
                  title="Antrian Persetujuan & Verifikasi"
                  className="relative p-2 rounded-xl hover:bg-slate-100 text-slate-700 cursor-pointer"
                >
                  <Bell className="w-4 h-4" />
                  {pendingNotif.total_pending > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-white text-[10px] font-black flex items-center justify-center shadow-xs">
                      {pendingNotif.total_pending}
                    </span>
                  )}
                </button>

                {bellOpen && (
                  <div className="absolute right-0 mt-2 w-80 bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden z-40 animate-modal-enter text-xs">
                    <div className="px-4 py-3 bg-emerald-950 text-white flex items-center justify-between">
                      <span className="font-extrabold">Antrian Menunggu Proses</span>
                      <span className="px-2 py-0.5 rounded-full bg-amber-400 text-amber-950 font-black text-[10px]">
                        {pendingNotif.total_pending} item
                      </span>
                    </div>
                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                      {pendingNotif.total_pending === 0 ? (
                        <div className="py-8 text-center text-slate-400">Semua antrian sudah bersih!</div>
                      ) : (
                        <>
                          {pendingNotif.pending_transfers.map((tr: any) => (
                            <button
                              key={tr.id}
                              onClick={() => {
                                setActiveTab('transaksi');
                                setBellOpen(false);
                              }}
                              className="w-full px-4 py-2.5 text-left hover:bg-amber-50/70 transition cursor-pointer"
                            >
                              <div className="flex justify-between font-bold text-slate-900">
                                <span>Transfer Pending • {tr.unit_kode}</span>
                                <span className="font-mono-num text-amber-700">{formatRp(tr.total_bayar)}</span>
                              </div>
                              <div className="text-[10px] text-slate-500 truncate">{tr.siswa_nama} ({tr.no_transaksi})</div>
                            </button>
                          ))}
                          {pendingNotif.pending_expenses.map((ex: any) => (
                            <button
                              key={ex.id}
                              onClick={() => {
                                setActiveTab('kas');
                                setBellOpen(false);
                              }}
                              className="w-full px-4 py-2.5 text-left hover:bg-indigo-50/70 transition cursor-pointer"
                            >
                              <div className="flex justify-between font-bold text-slate-900">
                                <span>Pengeluaran Pending • {ex.unit_kode}</span>
                                <span className="font-mono-num text-indigo-700">{formatRp(ex.nominal)}</span>
                              </div>
                              <div className="text-[10px] text-slate-500 truncate">{ex.deskripsi}</div>
                            </button>
                          ))}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-800">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" /> Sesi Aktif
            </div>

            <div className="text-right hidden sm:block">
              <div className="text-xs font-extrabold text-slate-900 leading-tight">{user.nama_lengkap}</div>
              <div className="text-[10px] font-semibold text-emerald-700">
                {user.role_nama} {user.unit_nama ? `• ${user.unit_nama}` : ''}
              </div>
            </div>

            <button
              onClick={() => setChangePwOpen(true)}
              title="Ubah Password Saya"
              className="p-2 rounded-xl bg-slate-100 hover:bg-emerald-50 hover:text-emerald-800 text-slate-700 transition cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={handleLogout}
              title="Keluar Aplikasi"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-700 text-xs font-bold transition cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </header>

        {/* Read-Only Archive Banner */}
        {isArchived && user.role_code !== 'ORANG_TUA' && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 lg:px-7 py-2.5 text-xs text-amber-900 flex items-center gap-2">
            <Lock className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              <strong>MODE ARSIP READ-ONLY ({currentYear?.nama}):</strong> Data tahun ajaran ini bersifat arsip. Anda tetap dapat mencari data, melihat laporan, dan mencetak ulang kwitansi, namun transaksi/perubahan baru dikunci.
            </span>
          </div>
        )}

        {/* Toast Notification */}
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 max-w-md animate-toast-enter">
            <div
              className={`px-4 py-3 rounded-xl shadow-xl border text-xs font-semibold flex items-center gap-2.5 ${
                toast.isErr
                  ? 'bg-rose-950 text-white border-rose-800'
                  : 'bg-emerald-950 text-white border-emerald-800'
              }`}
            >
              {toast.isErr ? <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" /> : <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
              <span>{toast.msg}</span>
            </div>
          </div>
        )}

        {/* Main Content Canvas */}
        <main className="flex-1 p-4 lg:p-7 max-w-[1440px] w-full mx-auto">
          <div key={`${activeTab}-${selectedYearId}-${refreshTick}`} className="animate-page-enter">
            {activeTab === 'dashboard' && (
              <DashboardPage tahunAjaranId={selectedYearId} units={units} onNavigate={setActiveTab} />
            )}
            {activeTab === 'portal_ortu' && (
              <ParentPortalPage onOpenReceipt={(id) => setReceiptModal({ kwitansiId: id })} />
            )}
            {activeTab === 'master' && (
              <MasterDataPage
                user={user}
                tahunAjaranId={selectedYearId}
                isArchived={isArchived}
                onNotify={notify}
                onRefreshUnits={() => apiFetch('/units').then(setUnits)}
              />
            )}
            {activeTab === 'tagihan' && (
              <BillingPage user={user} tahunAjaranId={selectedYearId} isArchived={isArchived} onNotify={notify} />
            )}
            {activeTab === 'transaksi' && (
              <PaymentPage
                user={user}
                tahunAjaranId={selectedYearId}
                isArchived={isArchived}
                onNotify={(m, e) => { notify(m, e); refreshPendingNotif(); }}
                onOpenReceipt={(kwitansiId, whatsappReady) => setReceiptModal({ kwitansiId, whatsappReady })}
                onOpenWhatsApp={(opts) => setWaModal(opts)}
              />
            )}
            {activeTab === 'kas' && (
              <CashExpensePage
                user={user}
                tahunAjaranId={selectedYearId}
                units={units}
                isArchived={isArchived}
                onNotify={(m, e) => { notify(m, e); refreshPendingNotif(); }}
              />
            )}
            {activeTab === 'laporan' && (
              <ReportsPage
                user={user}
                tahunAjaranId={selectedYearId}
                units={units}
                onOpenReceipt={(id) => setReceiptModal({ kwitansiId: id })}
              />
            )}
            {activeTab === 'admin' && (
              <SystemAdminPage
                user={user}
                units={units}
                onNotify={notify}
                onRefreshYears={() => apiFetch('/tahun-ajaran').then(setYears)}
              />
            )}
          </div>
        </main>
      </div>

      {/* Global Modals */}
      {receiptModal && (
        <ReceiptModal
          kwitansiId={receiptModal.kwitansiId}
          whatsappReady={receiptModal.whatsappReady}
          onNotify={notify}
          onClose={() => setReceiptModal(null)}
        />
      )}
      {waModal && (
        <WhatsAppModal
          transaksiId={waModal.transaksiId}
          tabunganMutasiId={waModal.tabunganMutasiId}
          initialData={waModal.initialData}
          onClose={() => setWaModal(null)}
          onNotify={notify}
        />
      )}
      <ChangePasswordModal open={changePwOpen} onClose={() => setChangePwOpen(false)} onNotify={notify} />
    </div>
  );
}

export default App;
