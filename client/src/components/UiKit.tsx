import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  X,
  AlertTriangle,
  KeyRound,
  Image as ImageIcon,
  ExternalLink,
} from 'lucide-react';
import { apiFetch, formatRp, getToken } from '../lib/api';

// ============================================================================
// 1. AUTO-FORMATTED RUPIAH INPUT (e.g. "Rp 1.500.000")
// ============================================================================
interface RupiahInputProps {
  value: number;
  onChange: (val: number) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  required?: boolean;
}

export const RupiahInput: React.FC<RupiahInputProps> = ({
  value,
  onChange,
  placeholder = '0',
  className = '',
  disabled = false,
  required = false,
}) => {
  const formatted = value ? new Intl.NumberFormat('id-ID').format(Math.max(0, Math.floor(value))) : '';

  return (
    <div className={`relative flex items-center ${className}`}>
      <span className="pointer-events-none select-none absolute left-3 text-[11px] font-bold text-slate-400">Rp</span>
      <input
        type="text"
        inputMode="numeric"
        value={formatted}
        disabled={disabled}
        required={required}
        placeholder={placeholder}
        onChange={(e) => {
          const digits = e.target.value.replace(/[^0-9]/g, '');
          onChange(digits ? Number(digits) : 0);
        }}
        className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white font-mono-num text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600 disabled:bg-slate-100"
      />
    </div>
  );
};

// ============================================================================
// 2. SEARCHABLE STUDENT COMBOBOX (Scales smoothly to 2,000+ students)
// ============================================================================
interface StudentComboboxProps {
  students: any[];
  value: string;
  onChange: (siswaId: string) => void;
  placeholder?: string;
  onlyActive?: boolean;
}

export const StudentCombobox: React.FC<StudentComboboxProps> = ({
  students,
  value,
  onChange,
  placeholder = 'Ketik Nama / NIS / Unit siswa...',
  onlyActive = false,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapperRef = useRef<HTMLDivElement>(null);

  const list = useMemo(
    () => (onlyActive ? students.filter((s) => s.status === 'AKTIF') : students),
    [students, onlyActive]
  );

  const selected = useMemo(() => list.find((s) => s.id === value) || students.find((s) => s.id === value), [list, students, value]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return list.slice(0, 60);
    return list
      .filter(
        (s) =>
          String(s.nama_lengkap || '').toLowerCase().includes(q) ||
          String(s.nis || '').toLowerCase().includes(q) ||
          String(s.unit_kode || '').toLowerCase().includes(q) ||
          String(s.nama_kelas || '').toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [list, query]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <div ref={wrapperRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs rounded-xl border border-slate-200 bg-slate-50 hover:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600 text-left cursor-pointer"
      >
        {selected ? (
          <div className="min-w-0 flex-1 flex items-center gap-2 truncate">
            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-mono-num text-[10px] font-bold shrink-0">
              {selected.unit_kode}
            </span>
            <strong className="text-slate-900 truncate">{selected.nama_lengkap}</strong>
            <span className="text-slate-400 font-mono-num shrink-0">({selected.nis})</span>
          </div>
        ) : (
          <span className="text-slate-400 font-medium">{placeholder}</span>
        )}
        <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
      </button>

      {open && (
        <div className="absolute z-40 mt-1.5 w-full bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden animate-modal-enter">
          <div className="p-2 border-b border-slate-100 flex items-center gap-2 bg-slate-50">
            <Search className="w-3.5 h-3.5 text-slate-400 ml-1 shrink-0" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari nama, NIS, kelas, atau kode unit..."
              className="w-full bg-transparent text-xs focus:outline-none py-1"
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-400">Siswa tidak ditemukan.</div>
            ) : (
              filtered.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    onChange(s.id);
                    setOpen(false);
                    setQuery('');
                  }}
                  className={`w-full px-3.5 py-2.5 text-left text-xs hover:bg-emerald-50/70 transition flex items-center justify-between gap-2 cursor-pointer ${
                    s.id === value ? 'bg-emerald-50 font-semibold' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">
                      {s.nama_lengkap}{' '}
                      <span className="font-normal text-slate-500 font-mono-num">({s.nis})</span>
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {s.unit_kode} • Kelas {s.nama_kelas || '-'} •{' '}
                      <span className={s.status === 'ALUMNI' ? 'text-indigo-700 font-bold' : 'text-emerald-700 font-semibold'}>
                        {s.status}
                      </span>
                    </div>
                  </div>
                  {Number(s.total_tunggakan || 0) > 0 && (
                    <span className="font-mono-num text-[11px] font-bold text-amber-700 shrink-0">
                      {formatRp(s.total_tunggakan)}
                    </span>
                  )}
                </button>
              ))
            )}
          </div>
          {list.length > 60 && (
            <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-100 text-[10px] text-slate-500">
              Menampilkan maks 60 dari {list.length} siswa — ketik untuk mempersempit pencarian.
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ============================================================================
// 3. MODERN CONFIRMATION / REASON MODAL (Replaces window.prompt)
// ============================================================================
export interface ConfirmModalConfig {
  title: string;
  description: string;
  confirmLabel?: string;
  tone?: 'emerald' | 'danger' | 'amber';
  requireInput?: boolean;
  inputLabel?: string;
  inputPlaceholder?: string;
  expectedExactText?: string;
  onConfirm: (inputValue: string) => Promise<void> | void;
}

export const ConfirmModal: React.FC<{ config: ConfirmModalConfig | null; onClose: () => void }> = ({ config, onClose }) => {
  const [val, setVal] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setVal('');
    setBusy(false);
  }, [config]);

  if (!config) return null;

  const toneBtn =
    config.tone === 'danger'
      ? 'bg-rose-600 hover:bg-rose-700 text-white'
      : config.tone === 'amber'
      ? 'bg-amber-600 hover:bg-amber-700 text-white'
      : 'bg-emerald-700 hover:bg-emerald-800 text-white';

  const canSubmit =
    !busy &&
    (!config.requireInput || val.trim().length > 0) &&
    (!config.expectedExactText || val.trim() === config.expectedExactText);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!config || !canSubmit) return;
    setBusy(true);
    try {
      await config.onConfirm(val.trim());
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop">
      <form onSubmit={submit} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl animate-modal-enter">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              config.tone === 'danger'
                ? 'bg-rose-100 text-rose-700'
                : config.tone === 'amber'
                ? 'bg-amber-100 text-amber-700'
                : 'bg-emerald-100 text-emerald-700'
            }`}
          >
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="font-extrabold text-sm text-slate-900">{config.title}</h3>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">{config.description}</p>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {(config.requireInput || config.expectedExactText) && (
          <div className="text-xs">
            <label className="block font-semibold text-slate-700 mb-1">
              {config.inputLabel || 'Alasan / Keterangan *'}
            </label>
            <input
              autoFocus
              value={val}
              onChange={(e) => setVal(e.target.value)}
              placeholder={config.inputPlaceholder || 'Tuliskan alasan...'}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
            Batal
          </button>
          <button type="submit" disabled={!canSubmit} className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50 ${toneBtn}`}>
            {busy ? 'Memproses...' : config.confirmLabel || 'Konfirmasi'}
          </button>
        </div>
      </form>
    </div>
  );
};

// ============================================================================
// 4. AUTHENTICATED IMAGE / BUKTI TRANSFER PREVIEW MODAL
// ============================================================================
export const ImagePreviewModal: React.FC<{ fileId: string | null; title?: string; onClose: () => void }> = ({
  fileId,
  title = 'Pratinjau Bukti Transfer',
  onClose,
}) => {
  if (!fileId) return null;
  const token = getToken();
  const src = `/api/files/${fileId}${token ? `?token=${encodeURIComponent(token)}` : ''}`;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-4 animate-backdrop">
      <div className="bg-white rounded-2xl max-w-2xl w-full overflow-hidden shadow-2xl animate-modal-enter">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
            <ImageIcon className="w-4 h-4 text-emerald-700" /> {title}
          </div>
          <div className="flex items-center gap-2">
            <a href={src} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline">
              <ExternalLink className="w-3.5 h-3.5" /> Buka Tab Baru
            </a>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="p-4 bg-slate-100 flex items-center justify-center max-h-[75vh] overflow-auto">
          <img src={src} alt={title} className="max-w-full max-h-[68vh] rounded-xl shadow-md object-contain bg-white" />
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 5. SELF-SERVICE CHANGE PASSWORD MODAL (Paket C)
// ============================================================================
export const ChangePasswordModal: React.FC<{ open: boolean; onClose: () => void; onNotify: (msg: string, isErr?: boolean) => void }> = ({
  open,
  onClose,
  onNotify,
}) => {
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      onNotify('Konfirmasi password baru tidak cocok.', true);
      return;
    }
    setBusy(true);
    try {
      await apiFetch('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
      });
      onNotify('Password akun Anda berhasil diperbarui.');
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onClose();
    } catch (err: any) {
      onNotify(err.message, true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop">
      <form onSubmit={submit} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl animate-modal-enter text-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-extrabold text-sm text-slate-900">Ubah Password Akun</h3>
              <p className="text-[11px] text-slate-500">Password di-hash aman dengan scrypt dan dicatat di Audit Log.</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <label className="block font-semibold text-slate-700 mb-1">Password Saat Ini *</label>
          <input type="password" value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} required className="w-full px-3 py-2.5 rounded-xl border border-slate-200" />
        </div>
        <div>
          <label className="block font-semibold text-slate-700 mb-1">Password Baru (min. 8 karakter) *</label>
          <input type="password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required className="w-full px-3 py-2.5 rounded-xl border border-slate-200" />
        </div>
        <div>
          <label className="block font-semibold text-slate-700 mb-1">Ulangi Password Baru *</label>
          <input type="password" minLength={8} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required className="w-full px-3 py-2.5 rounded-xl border border-slate-200" />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-slate-200 font-semibold cursor-pointer">Batal</button>
          <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer disabled:opacity-50">
            {busy ? 'Menyimpan...' : 'Simpan Password Baru'}
          </button>
        </div>
      </form>
    </div>
  );
};

// ============================================================================
// 6. REUSABLE TABLE SORTING & PAGINATION HOOK + BAR (PRD §31.4)
// ============================================================================
export function useTableState<T extends Record<string, any>>(rows: T[], defaultSortKey?: string, defaultPageSize = 25) {
  const [sortKey, setSortKey] = useState<string>(defaultSortKey || '');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);

  const sorted = useMemo(() => {
    if (!sortKey) return rows;
    return [...rows].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (av === bv) return 0;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv), 'id', { numeric: true });
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [rows, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, totalPages);

  const paged = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return sorted.slice(start, start + pageSize);
  }, [sorted, safePage, pageSize]);

  function toggleSort(key: string) {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('asc');
    }
  }

  return {
    paged,
    totalItems: sorted.length,
    page: safePage,
    totalPages,
    pageSize,
    sortKey,
    sortDir,
    setPage,
    setPageSize: (n: number) => {
      setPageSize(n);
      setPage(1);
    },
    toggleSort,
  };
}

export const SortableTh: React.FC<{
  label: string;
  sortKey: string;
  activeKey: string;
  dir: 'asc' | 'desc';
  onSort: (k: string) => void;
  align?: 'left' | 'right' | 'center';
}> = ({ label, sortKey, activeKey, dir, onSort, align = 'left' }) => (
  <th
    onClick={() => onSort(sortKey)}
    className={`px-4 py-2.5 cursor-pointer select-none hover:bg-slate-100/80 transition ${
      align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left'
    }`}
  >
    <span className="inline-flex items-center gap-1">
      {label}
      {activeKey === sortKey ? (
        dir === 'asc' ? <ArrowUp className="w-3 h-3 text-emerald-700" /> : <ArrowDown className="w-3 h-3 text-emerald-700" />
      ) : (
        <ArrowUpDown className="w-3 h-3 opacity-35" />
      )}
    </span>
  </th>
);

export const TablePagination: React.FC<{
  page: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (p: number) => void;
  onPageSizeChange: (n: number) => void;
}> = ({ page, totalPages, totalItems, pageSize, onPageChange, onPageSizeChange }) => {
  const from = totalItems === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(totalItems, page * pageSize);

  return (
    <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
      <div>
        Menampilkan <strong className="font-mono-num text-slate-900">{from}–{to}</strong> dari{' '}
        <strong className="font-mono-num text-slate-900">{totalItems}</strong> data
      </div>
      <div className="flex items-center gap-3">
        <label className="inline-flex items-center gap-1.5">
          Baris:
          <select
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="px-2 py-1 rounded-lg border border-slate-200 bg-white font-semibold"
          >
            {[15, 25, 50, 100].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </label>
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <span className="px-2 font-mono-num font-bold">
            {page} / {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
