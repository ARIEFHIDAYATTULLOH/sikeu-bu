import React, { useEffect, useRef, useState } from 'react';
import { Lock, Mail, User, LogIn, ShieldCheck, Database, Cloud } from 'lucide-react';
import { apiFetch, setToken } from '../lib/api';

declare global {
  interface Window {
    google?: any;
  }
}

const DEMO_ACCOUNTS = [
  { label: 'Super Admin', user: 'superadmin', email: 'superadmin@bustanululum.sch.id', pass: 'Admin@2026', badge: 'Akses Penuh' },
  { label: 'Admin Keuangan', user: 'adminkeu', email: 'admin.keuangan@bustanululum.sch.id', pass: 'Admin@2026', badge: 'Operasional' },
  { label: 'Petugas Kasir (SD1)', user: 'petugas', email: 'kasir.sd1@bustanululum.sch.id', pass: 'Admin@2026', badge: 'Scope SD1-TB' },
  { label: 'Kabag Keuangan', user: 'kabag', email: 'kabag.keuangan@bustanululum.sch.id', pass: 'Admin@2026', badge: 'Persetujuan' },
  { label: 'Pimpinan Yayasan', user: 'pimpinan', email: 'ketua@bustanululum.sch.id', pass: 'Admin@2026', badge: 'Executive' },
  { label: 'Portal Orang Tua', user: 'ortu.ahmad', email: 'hendrawan.wali@gmail.com', pass: 'Ortu@2026', badge: '2 Anak + Alumni' },
];

export const LoginPage: React.FC<{ onLoggedIn: (user: any, expiresAt: string) => void }> = ({ onLoggedIn }) => {
  const [mode, setMode] = useState<'password' | 'google'>('password');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [googleEmail, setGoogleEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [pubConfig, setPubConfig] = useState<{
    show_demo_accounts: boolean;
    google_client_id: string | null;
    nama_yayasan: string;
  }>({
    show_demo_accounts: true,
    google_client_id: null,
    nama_yayasan: 'Yayasan Keluarga Muslim',
  });

  const gsiBtnRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch('/api/public/config')
      .then((r) => r.json())
      .then((cfg) => {
        if (cfg && typeof cfg.show_demo_accounts === 'boolean') {
          setPubConfig(cfg);
          if (cfg.show_demo_accounts) {
            setUsername('superadmin');
            setPassword('Admin@2026');
            setGoogleEmail('superadmin@bustanululum.sch.id');
          }
        }
      })
      .catch(() => {});
  }, []);

  // Real Google Identity Services OAuth 2.0 Sign-In Button when GOOGLE_CLIENT_ID is configured
  useEffect(() => {
    if (mode !== 'google' || !pubConfig.google_client_id || !gsiBtnRef.current) return;

    const initGsi = () => {
      if (!window.google?.accounts?.id || !gsiBtnRef.current) return;
      window.google.accounts.id.initialize({
        client_id: pubConfig.google_client_id,
        callback: async (response: any) => {
          setLoading(true);
          setError('');
          try {
            const res = await apiFetch('/auth/google', {
              method: 'POST',
              body: JSON.stringify({ id_token: response.credential }),
            });
            setToken(res.token);
            onLoggedIn(res.user, res.expires_at);
          } catch (err: any) {
            setError(err.message);
          } finally {
            setLoading(false);
          }
        },
      });
      gsiBtnRef.current.innerHTML = '';
      window.google.accounts.id.renderButton(gsiBtnRef.current, {
        theme: 'filled_black',
        size: 'large',
        width: 340,
        shape: 'pill',
        text: 'signin_with',
      });
    };

    if (window.google?.accounts?.id) {
      initGsi();
    } else {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = initGsi;
      document.head.appendChild(script);
    }
  }, [mode, pubConfig.google_client_id]);

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setToken(res.token);
      onLoggedIn(res.user, res.expires_at);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function submitGoogle(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/auth/google', {
        method: 'POST',
        body: JSON.stringify({ email: googleEmail }),
      });
      setToken(res.token);
      onLoggedIn(res.user, res.expires_at);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col lg:flex-row">
      {/* Left Hero Panel */}
      <div className="lg:w-[46%] bg-gradient-to-br from-emerald-950 via-emerald-900 to-teal-950 text-white p-8 lg:p-14 flex flex-col justify-between relative overflow-hidden">
        <div className="absolute -right-24 -top-24 w-96 h-96 rounded-full bg-emerald-500/10 blur-3xl pointer-events-none" />
        <div className="absolute -left-24 -bottom-24 w-96 h-96 rounded-full bg-amber-400/10 blur-3xl pointer-events-none" />

        <div className="relative z-10 animate-page-enter">
          <div className="inline-flex items-center gap-3.5 mb-8">
            <div className="w-16 h-16 rounded-2xl bg-white p-2 flex items-center justify-center shadow-xl ring-4 ring-emerald-400/25 shrink-0">
              <img src="/logo-bu.png" alt="Logo Resmi Bustanul Ulum" className="w-full h-full object-contain" />
            </div>
            <div>
              <div className="text-xs uppercase tracking-[0.2em] text-emerald-300 font-bold">SIKEU-BU v1.2</div>
              <div className="text-xl font-extrabold tracking-tight">{pubConfig.nama_yayasan}</div>
              <div className="text-[11px] text-emerald-200/80 font-medium">Bustanul Ulum • Lampung Tengah</div>
            </div>
          </div>

          <h1 className="text-3xl lg:text-4xl font-extrabold leading-tight mb-4">
            Sistem Informasi Keuangan Terpusat &amp; Transparan
          </h1>
          <p className="text-emerald-100/80 text-sm leading-relaxed max-w-md">
            Mengelola 6 unit pendidikan Bustanul Ulum, tarif berjenjang, tagihan SPP massal &amp; cicilan, pembayaran kombinasi, tabungan siswa, kas sekolah, persetujuan pengeluaran, kwitansi QR F4, dan portal orang tua.
          </p>

          <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-md">
            <div className="p-3.5 rounded-xl bg-white/8 border border-white/10">
              <div className="flex items-center gap-2 text-emerald-300 text-xs font-bold mb-1">
                <Database className="w-4 h-4" /> Non-Google Drive DB
              </div>
              <p className="text-[11px] text-emerald-100/75">
                Database relasional PostgreSQL Cloud (Neon Singapore) — cepat, ACID, aman untuk ribuan siswa.
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-white/8 border border-white/10">
              <div className="flex items-center gap-2 text-amber-300 text-xs font-bold mb-1">
                <Cloud className="w-4 h-4" /> 100% Full Online Gratis
              </div>
              <p className="text-[11px] text-emerald-100/75">
                Tersedia 24/7 online dengan enkripsi sesi, audit log immutable &amp; backup SHA-256.
              </p>
            </div>
          </div>
        </div>

        <div className="relative z-10 mt-10 pt-6 border-t border-white/10 flex items-center justify-between text-xs text-emerald-200/70">
          <span>6 Unit Pendidikan • TA 2026/2027</span>
          <span>Kynetic System</span>
        </div>
      </div>

      {/* Right Login Card */}
      <div className="flex-1 bg-slate-50 flex items-center justify-center p-6 lg:p-12">
        <div className="w-full max-w-md space-y-6 animate-page-enter">
          <div className="bg-white rounded-2xl shadow-xl shadow-slate-200/60 border border-slate-200/80 p-7">
            <div className="mb-6 flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200/70 p-1.5 flex items-center justify-center shrink-0">
                <img src="/logo-bu.png" alt="Logo Bustanul Ulum" className="w-full h-full object-contain" />
              </div>
              <div>
                <h2 className="text-xl font-extrabold text-slate-900 leading-tight">Masuk ke SIKEU-BU</h2>
                <p className="text-xs text-slate-500 mt-0.5">Autentikasi kombinasi Yayasan Keluarga Muslim.</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl mb-5">
              <button
                type="button"
                onClick={() => { setMode('password'); setError(''); }}
                className={`py-2 text-xs font-bold rounded-lg transition cursor-pointer ${
                  mode === 'password' ? 'bg-white text-emerald-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Username &amp; Password
              </button>
              <button
                type="button"
                onClick={() => { setMode('google'); setError(''); }}
                className={`py-2 text-xs font-bold rounded-lg transition cursor-pointer ${
                  mode === 'google' ? 'bg-white text-emerald-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Akun Google
              </button>
            </div>

            {error && (
              <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                {error}
              </div>
            )}

            {mode === 'password' ? (
              <form onSubmit={submitPassword} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Username atau Email</label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      required
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="username atau email"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Password</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="••••••••"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-sm inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:opacity-60"
                >
                  <LogIn className="w-4 h-4" /> {loading ? 'Memverifikasi...' : 'Masuk Aplikasi'}
                </button>
              </form>
            ) : pubConfig.google_client_id ? (
              <div className="space-y-4 text-center py-2">
                <p className="text-xs text-slate-600">
                  Klik tombol resmi Google di bawah untuk masuk menggunakan akun Google yang terdaftar di SIKEU-BU:
                </p>
                <div ref={gsiBtnRef} className="flex justify-center" />
                <p className="text-[11px] text-emerald-700 font-medium">
                  Terverifikasi kriptografis via Google OAuth 2.0.
                </p>
              </div>
            ) : (
              <form onSubmit={submitGoogle} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Email Akun Google Terdaftar</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      value={googleEmail}
                      onChange={(e) => setGoogleEmail(e.target.value)}
                      required
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="nama@bustanululum.sch.id"
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1.5">
                    Tambahkan <code className="font-mono bg-slate-100 px-1 rounded">GOOGLE_CLIENT_ID</code> di Environment Variables Vercel untuk mengaktifkan tombol Sign-In Google OAuth 2.0 penuh.
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <ShieldCheck className="w-4 h-4 text-emerald-400" /> {loading ? 'Memverifikasi Google...' : 'Masuk dengan Akun Google'}
                </button>
              </form>
            )}
          </div>

          {/* Quick Demo Role Switcher — Automatically hidden when Production Mode (hide_demo_login) is ON! */}
          {pubConfig.show_demo_accounts && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2.5">
                Akun Uji Cepat (Dapat Disembunyikan via Mode Produksi)
              </div>
              <div className="grid grid-cols-2 gap-2">
                {DEMO_ACCOUNTS.map((acc) => (
                  <button
                    key={acc.user}
                    type="button"
                    onClick={() => {
                      setUsername(acc.user);
                      setPassword(acc.pass);
                      setGoogleEmail(acc.email);
                    }}
                    className="text-left p-2 rounded-xl border border-slate-200 hover:border-emerald-500 hover:bg-emerald-50/50 transition cursor-pointer"
                  >
                    <div className="text-xs font-bold text-slate-800">{acc.label}</div>
                    <div className="text-[10px] text-slate-500 flex items-center justify-between mt-0.5">
                      <span className="font-mono">{acc.user}</span>
                      <span className="text-emerald-700 font-semibold">{acc.badge}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
