import React, { useEffect, useMemo, useState } from 'react';
import {
  Users,
  Shield,
  CalendarClock,
  ScrollText,
  HardDriveDownload,
  CheckCircle2,
  Download,
  Lock,
  Unlock,
  Cloud,
  Eye,
  RotateCcw,
  X,
} from 'lucide-react';
import { apiFetch, AuthUser, downloadWithAuth, formatDateTime, hasPerm } from '../lib/api';
import { ConfirmModal, ConfirmModalConfig, SortableTh, TablePagination, useTableState } from '../components/UiKit';

interface Props {
  user: AuthUser;
  units: any[];
  onNotify: (msg: string, isErr?: boolean) => void;
  onRefreshYears: () => void;
}

export const SystemAdminPage: React.FC<Props> = ({ user, units, onNotify, onRefreshYears }) => {
  const [sub, setSub] = useState<'audit' | 'users' | 'roles' | 'years' | 'backup'>('audit');
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditModul, setAuditModul] = useState('ALL');
  const [diffLog, setDiffLog] = useState<any>(null);

  const [users, setUsers] = useState<any[]>([]);
  const [rolesData, setRolesData] = useState<any>({ all_permissions: [], roles: [] });
  const [years, setYears] = useState<any[]>([]);
  const [backupData, setBackupData] = useState<any>({ database: {}, snapshots: [] });
  const [confirmCfg, setConfirmCfg] = useState<ConfirmModalConfig | null>(null);

  const [newUser, setNewUser] = useState({ username: '', email: '', nama_lengkap: '', password: '', role_code: 'PETUGAS_KEUANGAN', unit_id: '' });
  const [newYear, setNewYear] = useState({ nama: '2027/2028', tanggal_mulai: '2027-07-01', tanggal_selesai: '2028-06-30' });

  async function loadAll() {
    if (hasPerm(user, 'audit:view')) apiFetch('/audit-log?limit=300').then(setAuditLogs).catch(() => {});
    if (hasPerm(user, 'users:manage')) apiFetch('/users').then(setUsers).catch(() => {});
    apiFetch('/roles').then(setRolesData).catch(() => {});
    apiFetch('/tahun-ajaran').then(setYears).catch(() => {});
    if (hasPerm(user, 'backup:manage')) apiFetch('/backup').then(setBackupData).catch(() => {});
  }

  useEffect(() => {
    loadAll();
  }, []);

  const filteredAudit = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((a) => {
      if (auditModul !== 'ALL' && a.modul !== auditModul) return false;
      if (!q) return true;
      return (
        String(a.username || '').toLowerCase().includes(q) ||
        String(a.aksi || '').toLowerCase().includes(q) ||
        String(a.keterangan || '').toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditSearch, auditModul]);

  const auditTable = useTableState(filteredAudit, 'waktu', 25);

  const auditModules = useMemo(() => Array.from(new Set(auditLogs.map((a) => a.modul))).sort(), [auditLogs]);

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/users', { method: 'POST', body: JSON.stringify({ ...newUser, google_linked: Boolean(newUser.email) }) });
      setNewUser({ username: '', email: '', nama_lengkap: '', password: '', role_code: 'PETUGAS_KEUANGAN', unit_id: '' });
      onNotify('Pengguna baru berhasil ditambahkan.');
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function createYear(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/tahun-ajaran', { method: 'POST', body: JSON.stringify(newYear) });
      onNotify(`Tahun ajaran ${newYear.nama} berhasil dibuat.`);
      loadAll();
      onRefreshYears();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  function toggleArchive(ta: any) {
    setConfirmCfg({
      title: ta.is_archived ? `Buka Kembali TA ${ta.nama}` : `Arsipkan TA ${ta.nama} (Read-Only)`,
      description: ta.is_archived
        ? `Database Tahun Ajaran ${ta.nama} akan dibuka kembali untuk prosedur koreksi resmi. Seluruh aktivitas dicatat di Audit Log.`
        : `Database Tahun Ajaran ${ta.nama} akan dikunci menjadi ARSIP READ-ONLY. Data tetap dapat dicari dan kwitansi tetap dapat dicetak ulang.`,
      confirmLabel: ta.is_archived ? 'Buka Kembali TA' : 'Arsipkan Sekarang',
      tone: 'amber',
      requireInput: true,
      inputLabel: 'Alasan Perubahan Status Arsip *',
      inputPlaceholder: 'Contoh: Penutupan buku akhir tahun ajaran / koreksi audit',
      onConfirm: async (alasan) => {
        try {
          await apiFetch(`/tahun-ajaran/${ta.id}/archive`, {
            method: 'PUT',
            body: JSON.stringify({ is_archived: !ta.is_archived, alasan }),
          });
          onNotify(`Status TA ${ta.nama} diperbarui dan tercatat di Audit Log.`);
          loadAll();
          onRefreshYears();
        } catch (err: any) {
          onNotify(err.message, true);
        }
      },
    });
  }

  async function createBackup() {
    try {
      const res = await apiFetch('/backup', { method: 'POST', body: JSON.stringify({ notes: 'Backup penuh on-demand dari panel admin' }) });
      onNotify(`Snapshot ${res.nama_file} berhasil dibuat! SHA-256: ${res.sha256.slice(0, 14)}...`);
      loadAll();
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  async function verifyBackup(id: string) {
    try {
      const res = await apiFetch(`/backup/${id}/verify`, { method: 'POST' });
      onNotify(res.intact ? 'Integritas backup VALID (SHA-256 cocok 100%).' : 'PERINGATAN: Integritas backup tidak cocok!', !res.intact);
    } catch (err: any) {
      onNotify(err.message, true);
    }
  }

  function restoreBackup(snap: any) {
    setConfirmCfg({
      title: `Pemulihan Database dari ${snap.nama_file}`,
      description: `PERINGATAN: Pemulihan akan mengganti data aktif dengan isi snapshot backup tanggal ${formatDateTime(snap.created_at)} setelah memverifikasi checksum SHA-256. Disarankan membuat backup baru terlebih dahulu.`,
      confirmLabel: 'Pulihkan Database Sekarang',
      tone: 'danger',
      expectedExactText: 'RESTORE-SIKEU-BU',
      inputLabel: 'Ketik tepat "RESTORE-SIKEU-BU" untuk konfirmasi *',
      inputPlaceholder: 'RESTORE-SIKEU-BU',
      onConfirm: async (phrase) => {
        try {
          const res = await apiFetch(`/backup/${snap.id}/restore`, {
            method: 'POST',
            body: JSON.stringify({ confirm_phrase: phrase, alasan: 'Pemulihan terverifikasi dari panel Super Admin' }),
          });
          onNotify(`Database berhasil dipulihkan dari ${res.nama_file} (${res.restored_rows} baris) dan tercatat di Audit Log.`);
          loadAll();
        } catch (err: any) {
          onNotify(err.message, true);
        }
      },
    });
  }

  function prettyJson(raw: string | null) {
    if (!raw) return '— (Tidak ada data)';
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2 bg-white p-2.5 rounded-2xl border border-slate-200/80 shadow-xs">
        {[
          { id: 'audit', label: 'Audit Log & Diff', icon: ScrollText, show: hasPerm(user, 'audit:view') },
          { id: 'users', label: 'Manajemen Pengguna', icon: Users, show: hasPerm(user, 'users:manage') },
          { id: 'roles', label: 'Role & Permission', icon: Shield, show: hasPerm(user, 'roles:manage') },
          { id: 'years', label: 'Tahun Ajaran & Arsip', icon: CalendarClock, show: hasPerm(user, 'archive:manage') },
          { id: 'backup', label: 'Backup & Restore', icon: HardDriveDownload, show: hasPerm(user, 'backup:manage') },
        ]
          .filter((t) => t.show)
          .map((t) => {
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

      {/* 1. AUDIT LOG + BEFORE/AFTER DIFF */}
      {sub === 'audit' && (
        <div className="space-y-3 animate-page-enter">
          <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
            <input
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Cari user, aksi, keterangan audit..."
              className="px-3 py-2 rounded-xl border border-slate-200 w-64"
            />
            <select value={auditModul} onChange={(e) => setAuditModul(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold">
              <option value="ALL">Semua Modul</option>
              {auditModules.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                  <tr>
                    <SortableTh label="Waktu" sortKey="waktu" activeKey={auditTable.sortKey} dir={auditTable.sortDir} onSort={auditTable.toggleSort} />
                    <SortableTh label="Pengguna & Role" sortKey="username" activeKey={auditTable.sortKey} dir={auditTable.sortDir} onSort={auditTable.toggleSort} />
                    <SortableTh label="Modul / Aksi" sortKey="modul" activeKey={auditTable.sortKey} dir={auditTable.sortDir} onSort={auditTable.toggleSort} />
                    <th className="text-left px-4 py-2.5">Keterangan</th>
                    <th className="text-right px-4 py-2.5">Detail Diff</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditTable.paged.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-mono-num text-slate-500 whitespace-nowrap">{formatDateTime(a.waktu)}</td>
                      <td className="px-4 py-2">
                        <strong>{a.username}</strong> <span className="text-[10px] text-slate-500">({a.role_code})</span>
                      </td>
                      <td className="px-4 py-2">
                        <span className="px-2 py-0.5 rounded bg-slate-100 font-mono text-[10px] font-bold">{a.modul}</span>{' '}
                        <span className="font-semibold text-emerald-800">{a.aksi}</span>
                      </td>
                      <td className="px-4 py-2 text-slate-600">{a.keterangan || '-'}</td>
                      <td className="px-4 py-2 text-right">
                        {(a.data_sebelum || a.data_sesudah) && (
                          <button onClick={() => setDiffLog(a)} className="inline-flex items-center gap-1 text-emerald-700 font-bold hover:underline cursor-pointer">
                            <Eye className="w-3.5 h-3.5" /> Diff
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={auditTable.page}
              totalPages={auditTable.totalPages}
              totalItems={auditTable.totalItems}
              pageSize={auditTable.pageSize}
              onPageChange={auditTable.setPage}
              onPageSizeChange={auditTable.setPageSize}
            />
          </div>
        </div>
      )}

      {/* 2. USERS */}
      {sub === 'users' && (
        <div className="space-y-4 animate-page-enter">
          <form onSubmit={createUser} className="bg-white p-4 rounded-2xl border border-slate-200/80 grid grid-cols-2 md:grid-cols-6 gap-2.5 text-xs items-end">
            <input value={newUser.username} onChange={(e) => setNewUser({ ...newUser, username: e.target.value })} required placeholder="Username" className="px-3 py-2 rounded-xl border border-slate-200" />
            <input value={newUser.nama_lengkap} onChange={(e) => setNewUser({ ...newUser, nama_lengkap: e.target.value })} required placeholder="Nama Lengkap" className="px-3 py-2 rounded-xl border border-slate-200" />
            <input value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} placeholder="Email Google" className="px-3 py-2 rounded-xl border border-slate-200" />
            <input type="password" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} required placeholder="Password" className="px-3 py-2 rounded-xl border border-slate-200" />
            <select value={newUser.role_code} onChange={(e) => setNewUser({ ...newUser, role_code: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200">
              {rolesData.roles.map((r: any) => <option key={r.code} value={r.code}>{r.code}</option>)}
            </select>
            <select value={newUser.unit_id} onChange={(e) => setNewUser({ ...newUser, unit_id: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200">
              <option value="">Semua Unit</option>
              {units.map((u) => <option key={u.id} value={u.id}>{u.kode}</option>)}
            </select>
            <div className="col-span-2 md:col-span-6 flex justify-end">
              <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer">Tambah User</button>
            </div>
          </form>

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                <tr>
                  <th className="text-left px-4 py-2.5">Username &amp; Nama</th>
                  <th className="text-left px-4 py-2.5">Email Google</th>
                  <th className="text-left px-4 py-2.5">Role &amp; Unit</th>
                  <th className="text-center px-4 py-2.5">Status</th>
                  <th className="text-right px-4 py-2.5">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-2.5"><strong>{u.username}</strong> — {u.nama_lengkap}</td>
                    <td className="px-4 py-2.5 text-slate-500">{u.email || '-'}</td>
                    <td className="px-4 py-2.5">
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-bold text-[10px]">{u.role_code}</span>{' '}
                      <span className="text-slate-500">{u.unit_nama || 'Semua Unit'}</span>
                    </td>
                    <td className="px-4 py-2.5 text-center">{u.is_active ? 'AKTIF' : 'NONAKTIF'}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        onClick={async () => {
                          await apiFetch(`/users/${u.id}`, { method: 'PUT', body: JSON.stringify({ is_active: !u.is_active }) });
                          onNotify(`Status akun ${u.username} diperbarui.`);
                          loadAll();
                        }}
                        className="text-emerald-700 font-semibold hover:underline cursor-pointer"
                      >
                        {u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. CONFIGURABLE ROLES */}
      {sub === 'roles' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-page-enter">
          {rolesData.roles.map((r: any) => (
            <div key={r.code} className="bg-white p-4 rounded-2xl border border-slate-200/80 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-extrabold text-sm text-slate-900">{r.nama}</div>
                  <div className="font-mono text-[10px] text-emerald-700">{r.code}</div>
                </div>
                <span className="text-[11px] font-bold text-slate-500">{r.permissions.length} izin</span>
              </div>
              <p className="text-slate-500">{r.deskripsi}</p>
              <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto pt-1">
                {rolesData.all_permissions.map((perm: string) => {
                  const checked = r.permissions.includes(perm);
                  return (
                    <label
                      key={perm}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] cursor-pointer ${
                        checked ? 'bg-emerald-50 border-emerald-300 text-emerald-900 font-semibold' : 'bg-slate-50 border-slate-200 text-slate-500'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={r.code === 'SUPER_ADMIN'}
                        onChange={async () => {
                          const next = checked ? r.permissions.filter((p: string) => p !== perm) : [...r.permissions, perm];
                          await apiFetch(`/roles/${r.code}`, { method: 'PUT', body: JSON.stringify({ permissions: next }) });
                          onNotify(`Permission ${r.code} diperbarui tanpa ubah source code.`);
                          loadAll();
                        }}
                      />
                      {perm}
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 4. TAHUN AJARAN & ARCHIVE */}
      {sub === 'years' && (
        <div className="space-y-4 animate-page-enter">
          <form onSubmit={createYear} className="bg-white p-4 rounded-2xl border border-slate-200/80 flex flex-wrap items-end gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Nama Tahun Ajaran</label>
              <input value={newYear.nama} onChange={(e) => setNewYear({ ...newYear, nama: e.target.value })} required className="px-3 py-2 rounded-xl border border-slate-200" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Mulai</label>
              <input type="date" value={newYear.tanggal_mulai} onChange={(e) => setNewYear({ ...newYear, tanggal_mulai: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Berakhir</label>
              <input type="date" value={newYear.tanggal_selesai} onChange={(e) => setNewYear({ ...newYear, tanggal_selesai: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200" />
            </div>
            <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-700 text-white font-bold cursor-pointer">Buat Tahun Ajaran</button>
          </form>

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                <tr>
                  <th className="text-left px-4 py-2.5">Tahun Ajaran</th>
                  <th className="text-left px-4 py-2.5">Periode (12 Bulan SPP)</th>
                  <th className="text-center px-4 py-2.5">Mode Database</th>
                  <th className="text-right px-4 py-2.5">Aksi Arsip</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {years.map((y) => (
                  <tr key={y.id}>
                    <td className="px-4 py-3 font-extrabold text-slate-900">{y.nama}</td>
                    <td className="px-4 py-3 font-mono-num text-slate-600">{y.tanggal_mulai} s/d {y.tanggal_selesai}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${y.is_archived ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
                        {y.is_archived ? 'ARSIP (READ-ONLY)' : 'AKTIF OPERASIONAL'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button onClick={() => toggleArchive(y)} className="inline-flex items-center gap-1 text-emerald-700 font-bold hover:underline cursor-pointer">
                        {y.is_archived ? <><Unlock className="w-3.5 h-3.5" /> Buka Kembali</> : <><Lock className="w-3.5 h-3.5" /> Arsipkan (Read-Only)</>}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 5. BACKUP & GUARDED RESTORE */}
      {sub === 'backup' && (
        <div className="space-y-4 animate-page-enter">
          <div className="bg-gradient-to-r from-slate-900 to-emerald-950 text-white p-5 rounded-2xl flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-emerald-300 text-xs font-bold">
                <Cloud className="w-4 h-4" /> ARSITEKTUR FULL ONLINE 100% GRATIS (TANPA GOOGLE DRIVE)
              </div>
              <div className="text-sm font-bold">Database Aktif: {backupData.database?.label || 'SQLite / PostgreSQL'}</div>
              <div className="text-xs text-slate-300">
                Backup JSON lengkap berchecksum SHA-256 + Pemulihan Terproteksi (konfirmasi ganda + tercatat di Audit Log).
              </div>
            </div>
            <button onClick={createBackup} className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-emerald-950 font-extrabold text-xs cursor-pointer">
              Buat Backup Snapshot + SHA-256
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                <tr>
                  <th className="text-left px-4 py-2.5">File Backup</th>
                  <th className="text-left px-4 py-2.5">Waktu &amp; Operator</th>
                  <th className="text-left px-4 py-2.5">SHA-256 Checksum</th>
                  <th className="text-right px-4 py-2.5">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(backupData.snapshots || []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="text-center py-8 text-slate-400">Belum ada backup snapshot. Klik tombol di atas untuk membuat backup pertama.</td>
                  </tr>
                ) : (
                  backupData.snapshots.map((b: any) => (
                    <tr key={b.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono-num font-bold">{b.nama_file}</td>
                      <td className="px-4 py-2.5">{formatDateTime(b.created_at)} • {b.created_by}</td>
                      <td className="px-4 py-2.5 font-mono text-[10px] text-slate-500">{b.sha256.slice(0, 22)}...</td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2.5">
                        <button onClick={() => verifyBackup(b.id)} className="inline-flex items-center gap-1 text-emerald-700 font-bold hover:underline cursor-pointer">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Verifikasi
                        </button>
                        <button onClick={() => downloadWithAuth(`/backup/${b.id}/download`, b.nama_file)} className="inline-flex items-center gap-1 text-slate-700 font-bold hover:underline cursor-pointer">
                          <Download className="w-3.5 h-3.5" /> Unduh
                        </button>
                        <button onClick={() => restoreBackup(b)} className="inline-flex items-center gap-1 text-rose-700 font-bold hover:underline cursor-pointer">
                          <RotateCcw className="w-3.5 h-3.5" /> Restore
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Audit Diff Modal */}
      {diffLog && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop">
          <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-2xl animate-modal-enter">
            <div className="px-5 py-3.5 bg-emerald-950 text-white flex items-center justify-between">
              <div>
                <h3 className="font-extrabold text-sm">Detail Perubahan Audit — {diffLog.modul} / {diffLog.aksi}</h3>
                <p className="text-[11px] text-emerald-200">{formatDateTime(diffLog.waktu)} • {diffLog.username} ({diffLog.role_code})</p>
              </div>
              <button onClick={() => setDiffLog(null)} className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-5 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <div className="font-bold text-rose-800 mb-1.5">Data Sebelum</div>
                <pre className="p-3 rounded-xl bg-rose-50/60 border border-rose-200 font-mono text-[11px] overflow-x-auto max-h-96 whitespace-pre-wrap">
                  {prettyJson(diffLog.data_sebelum)}
                </pre>
              </div>
              <div>
                <div className="font-bold text-emerald-800 mb-1.5">Data Sesudah</div>
                <pre className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200 font-mono text-[11px] overflow-x-auto max-h-96 whitespace-pre-wrap">
                  {prettyJson(diffLog.data_sesudah)}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal config={confirmCfg} onClose={() => setConfirmCfg(null)} />
    </div>
  );
};
