import React, { useEffect, useState } from 'react';
import { FileBarChart2, Download, Printer, Receipt } from 'lucide-react';
import { apiFetch, AuthUser, downloadWithAuth, formatDate, formatRp, hasPerm } from '../lib/api';

interface Props {
  user: AuthUser;
  tahunAjaranId: string;
  units: any[];
  onOpenReceipt: (kwitansiId: string) => void;
}

const REPORT_TITLES: Record<string, string> = {
  piutang: 'LAPORAN PIUTANG & UMUR TUNGGAKAN SISWA / ALUMNI',
  pembayaran: 'LAPORAN REALISASI PEMBAYARAN PENDIDIKAN',
  kas: 'LAPORAN BUKU KAS TUNGGAL — KAS SEKOLAH',
  pengeluaran: 'LAPORAN PENGELUARAN & PERSETUJUAN BIAYA',
  tabungan: 'LAPORAN MUTASI & SALDO TABUNGAN SISWA',
  kwitansi: 'ARSIP KWITANSI PEMBAYARAN RESMI',
};

export const ReportsPage: React.FC<Props> = ({ user, tahunAjaranId, units, onOpenReceipt }) => {
  const [sub, setSub] = useState<'piutang' | 'pembayaran' | 'kas' | 'pengeluaran' | 'tabungan' | 'kwitansi'>('piutang');
  const [unitFilter, setUnitFilter] = useState('ALL');
  const [statusSiswa, setStatusSiswa] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [yayasan, setYayasan] = useState<any>(null);
  const [piutang, setPiutang] = useState<any>({ total_piutang: 0, piutang_alumni: 0, rows: [] });
  const [kwitansiList, setKwitansiList] = useState<any[]>([]);
  const [pembayaranList, setPembayaranList] = useState<any[]>([]);
  const [kasData, setKasData] = useState<any>({ mutasi: [], summary: {} });
  const [pengeluaranList, setPengeluaranList] = useState<any[]>([]);
  const [tabunganData, setTabunganData] = useState<any>({ total_saldo: 0, mutasi: [] });

  useEffect(() => {
    setLoading(true);
    const uq = unitFilter !== 'ALL' ? `&unit_id=${unitFilter}` : '';
    const calls: Promise<any>[] = [
      apiFetch('/settings').then(setYayasan).catch(() => {}),
      apiFetch(`/laporan/piutang?status_siswa=${statusSiswa}${uq}`).then(setPiutang).catch(() => {}),
      apiFetch(`/kwitansi?tahun_ajaran_id=ALL${uq}`).then(setKwitansiList).catch(() => {}),
      apiFetch(`/transaksi?tahun_ajaran_id=${tahunAjaranId}${uq}`).then(setPembayaranList).catch(() => {}),
    ];
    if (hasPerm(user, 'kas:view')) {
      calls.push(apiFetch(`/kas?tahun_ajaran_id=${tahunAjaranId}${uq}`).then(setKasData).catch(() => {}));
    }
    if (hasPerm(user, 'pengeluaran:view')) {
      calls.push(apiFetch(`/pengeluaran?tahun_ajaran_id=${tahunAjaranId}${uq}`).then(setPengeluaranList).catch(() => {}));
    }
    if (hasPerm(user, 'tabungan:view')) {
      calls.push(apiFetch(`/tabungan${unitFilter !== 'ALL' ? `?unit_id=${unitFilter}` : ''}`).then(setTabunganData).catch(() => {}));
    }
    Promise.all(calls).finally(() => setLoading(false));
  }, [tahunAjaranId, unitFilter, statusSiswa]);

  const canExport = hasPerm(user, 'laporan:export');
  const selectedUnitObj = units.find((u) => u.id === unitFilter);

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="no-print bg-white p-3.5 rounded-2xl border border-slate-200/80 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'piutang', label: 'Piutang & Aging', icon: FileBarChart2 },
            { id: 'pembayaran', label: 'Pembayaran', icon: FileBarChart2 },
            { id: 'kas', label: 'Kas Sekolah', icon: FileBarChart2 },
            { id: 'pengeluaran', label: 'Pengeluaran', icon: FileBarChart2 },
            { id: 'tabungan', label: 'Tabungan', icon: FileBarChart2 },
            { id: 'kwitansi', label: 'Arsip Kwitansi', icon: Receipt },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setSub(t.id as any)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                  sub === t.id ? 'bg-emerald-800 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" /> {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select value={unitFilter} onChange={(e) => setUnitFilter(e.target.value)} className="text-xs font-semibold px-3 py-2 rounded-xl border border-slate-200 bg-slate-50">
            <option value="ALL">Semua Unit (6 Unit)</option>
            {units.map((u) => <option key={u.id} value={u.id}>{u.kode}</option>)}
          </select>
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 text-xs font-bold px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" /> Cetak / PDF Kop Resmi
          </button>
          {canExport && sub !== 'kwitansi' && (
            <button
              onClick={() => downloadWithAuth(`/excel/export/${sub}`)}
              className="inline-flex items-center gap-1.5 text-xs font-bold px-3.5 py-2 rounded-xl bg-emerald-700 text-white hover:bg-emerald-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Ekspor Excel (.xlsx)
            </button>
          )}
        </div>
      </div>

      {/* Printable Report Area with Official Bustanul Ulum Letterhead */}
      <div id="report-print-area" className="space-y-4">
        <div className="bg-white rounded-2xl border-2 border-emerald-900/20 p-5 shadow-xs">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b-2 border-emerald-900 pb-4">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-2xl bg-white border border-emerald-200 p-1.5 flex items-center justify-center shrink-0 shadow-xs">
                <img src="/logo-bu.png" alt="Logo Resmi Bustanul Ulum" className="w-full h-full object-contain" />
              </div>
              <div>
                <div className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-emerald-800">
                  {yayasan?.nama_yayasan || 'YAYASAN KELUARGA MUSLIM (BUSTANUL ULUM)'}
                </div>
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900 mt-0.5">
                  {REPORT_TITLES[sub]}
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {yayasan?.alamat || 'Jl. Lintas Timur KM 72, Terbanggi Besar, Lampung Tengah'} • Telp: {yayasan?.telepon || '(0725) 529100'}
                </p>
              </div>
            </div>
            <div className="text-left sm:text-right text-[11px] text-slate-600 shrink-0 bg-slate-50 px-3.5 py-2 rounded-xl border border-slate-200">
              <div>Unit: <strong className="text-slate-900">{selectedUnitObj ? `${selectedUnitObj.kode} — ${selectedUnitObj.nama}` : 'Seluruh Unit Yayasan'}</strong></div>
              <div>Tanggal Cetak: <strong className="font-mono-num text-slate-900">{formatDate(new Date().toISOString())}</strong></div>
              <div>Dicetak oleh: <strong className="text-emerald-800">{user.nama_lengkap}</strong></div>
            </div>
          </div>

          {loading ? (
            <div className="pt-4 space-y-3">
              <div className="h-20 rounded-xl shimmer-box" />
              <div className="h-52 rounded-xl shimmer-box" />
            </div>
          ) : (
            <div key={sub} className="pt-4 animate-page-enter">
              {/* 1. PIUTANG */}
              {sub === 'piutang' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="kpi-card bg-slate-50 p-4 rounded-xl border border-slate-200/80">
                      <div className="text-[11px] text-slate-500 font-semibold">TOTAL PIUTANG SELURUH TAHUN AJARAN</div>
                      <div className="font-mono-num text-xl font-extrabold text-amber-700 mt-1">{formatRp(piutang.total_piutang)}</div>
                    </div>
                    <div className="kpi-card bg-slate-50 p-4 rounded-xl border border-slate-200/80">
                      <div className="text-[11px] text-slate-500 font-semibold">PIUTANG ALUMNI (TERJAGA — PRD §18)</div>
                      <div className="font-mono-num text-xl font-extrabold text-indigo-700 mt-1">{formatRp(piutang.piutang_alumni)}</div>
                    </div>
                    <div className="no-print bg-slate-50 p-4 rounded-xl border border-slate-200/80 flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-600">Filter Status Siswa:</span>
                      <select value={statusSiswa} onChange={(e) => setStatusSiswa(e.target.value)} className="text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 bg-white">
                        <option value="ALL">Aktif &amp; Alumni</option>
                        <option value="AKTIF">Siswa Aktif</option>
                        <option value="ALUMNI">Khusus Alumni</option>
                      </select>
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200/80 overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-emerald-950 text-white uppercase text-[11px]">
                          <tr>
                            <th className="text-left px-4 py-2.5">TA</th>
                            <th className="text-left px-4 py-2.5">Siswa &amp; Status</th>
                            <th className="text-left px-4 py-2.5">Unit / Kelas</th>
                            <th className="text-left px-4 py-2.5">Tagihan</th>
                            <th className="text-center px-4 py-2.5">Umur Piutang</th>
                            <th className="text-right px-4 py-2.5">Sisa Piutang</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {piutang.rows.map((r: any) => (
                            <tr key={r.id} className="hover:bg-slate-50">
                              <td className="px-4 py-2.5 font-mono-num">{r.tahun_ajaran}</td>
                              <td className="px-4 py-2.5">
                                <div className="font-bold">{r.siswa_nama}</div>
                                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${r.siswa_status === 'ALUMNI' ? 'bg-indigo-100 text-indigo-800' : 'bg-emerald-100 text-emerald-800'}`}>{r.siswa_status}</span>
                              </td>
                              <td className="px-4 py-2.5">{r.unit_kode} • {r.nama_kelas || '-'}</td>
                              <td className="px-4 py-2.5">{r.periode_label}</td>
                              <td className="px-4 py-2.5 text-center">
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">{r.kategori_umur} ({r.umur_hari} hr)</span>
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-num font-bold text-amber-700">{formatRp(r.sisa_tagihan)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* 2. PEMBAYARAN */}
              {sub === 'pembayaran' && (
                <div className="rounded-xl border border-slate-200/80 overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-emerald-950 text-white uppercase text-[11px]">
                        <tr>
                          <th className="text-left px-4 py-2.5">No. Transaksi</th>
                          <th className="text-left px-4 py-2.5">Tanggal</th>
                          <th className="text-left px-4 py-2.5">Siswa &amp; Unit</th>
                          <th className="text-right px-4 py-2.5">Nominal</th>
                          <th className="text-center px-4 py-2.5">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pembayaranList.map((p) => (
                          <tr key={p.id} className="hover:bg-slate-50">
                            <td className="px-4 py-2.5 font-mono-num font-bold">{p.no_transaksi}</td>
                            <td className="px-4 py-2.5">{formatDate(p.tanggal)}</td>
                            <td className="px-4 py-2.5"><strong>{p.siswa_nama}</strong> ({p.unit_kode})</td>
                            <td className="px-4 py-2.5 text-right font-mono-num font-bold">{formatRp(p.total_bayar)}</td>
                            <td className="px-4 py-2.5 text-center font-bold">{p.status}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* 3. KAS SEKOLAH */}
              {sub === 'kas' && (
                <div className="rounded-xl border border-slate-200/80 overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-emerald-950 text-white uppercase text-[11px]">
                        <tr>
                          <th className="text-left px-4 py-2.5">No. Mutasi</th>
                          <th className="text-left px-4 py-2.5">Tanggal</th>
                          <th className="text-left px-4 py-2.5">Jenis</th>
                          <th className="text-left px-4 py-2.5">Keterangan</th>
                          <th className="text-right px-4 py-2.5">Nominal</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(kasData.mutasi || []).map((k: any) => (
                          <tr key={k.id} className="hover:bg-slate-50">
                            <td className="px-4 py-2.5 font-mono-num font-bold">{k.no_mutasi}</td>
                            <td className="px-4 py-2.5">{formatDate(k.tanggal)}</td>
                            <td className="px-4 py-2.5 font-bold">{k.jenis_transaksi} ({k.metode})</td>
                            <td className="px-4 py-2.5">{k.keterangan}</td>
                            <td className="px-4 py-2.5 text-right font-mono-num font-bold">{formatRp(k.nominal)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* 4. PENGELUARAN (PRD §27.4) */}
              {sub === 'pengeluaran' && (
                <div className="rounded-xl border border-slate-200/80 overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-emerald-950 text-white uppercase text-[11px]">
                        <tr>
                          <th className="text-left px-4 py-2.5">No. Pengajuan &amp; Tgl</th>
                          <th className="text-left px-4 py-2.5">Unit &amp; Kategori</th>
                          <th className="text-left px-4 py-2.5">Deskripsi &amp; Penerima</th>
                          <th className="text-left px-4 py-2.5">Pengaju / Penyetuju</th>
                          <th className="text-right px-4 py-2.5">Nominal</th>
                          <th className="text-center px-4 py-2.5">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pengeluaranList.map((ex) => (
                          <tr key={ex.id} className="hover:bg-slate-50">
                            <td className="px-4 py-2.5 font-mono-num">
                              <div className="font-bold">{ex.no_pengajuan}</div>
                              <div className="text-[10px] text-slate-500">{formatDate(ex.tanggal)}</div>
                            </td>
                            <td className="px-4 py-2.5"><strong>{ex.unit_kode}</strong> • {ex.kategori}</td>
                            <td className="px-4 py-2.5">{ex.deskripsi} <span className="text-slate-400">({ex.penerima})</span></td>
                            <td className="px-4 py-2.5 text-slate-600">{ex.pengaju_nama} → {ex.penyetuju_nama || '-'}</td>
                            <td className="px-4 py-2.5 text-right font-mono-num font-bold text-rose-700">{formatRp(ex.nominal)}</td>
                            <td className="px-4 py-2.5 text-center font-bold">{ex.status}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* 5. TABUNGAN (PRD §27.5) */}
              {sub === 'tabungan' && (
                <div className="space-y-3">
                  <div className="bg-teal-50 border border-teal-200 rounded-xl px-4 py-3 flex justify-between items-center text-xs">
                    <span className="font-bold text-teal-900">Total Saldo Tabungan Seluruh Siswa</span>
                    <strong className="font-mono-num text-base text-teal-900">{formatRp(tabunganData.total_saldo)}</strong>
                  </div>
                  <div className="rounded-xl border border-slate-200/80 overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-emerald-950 text-white uppercase text-[11px]">
                          <tr>
                            <th className="text-left px-4 py-2.5">No. Mutasi &amp; Tgl</th>
                            <th className="text-left px-4 py-2.5">Siswa &amp; Unit</th>
                            <th className="text-center px-4 py-2.5">Jenis</th>
                            <th className="text-right px-4 py-2.5">Nominal</th>
                            <th className="text-right px-4 py-2.5">Saldo Sesudah</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {(tabunganData.mutasi || []).map((m: any) => (
                            <tr key={m.id} className="hover:bg-slate-50">
                              <td className="px-4 py-2.5 font-mono-num"><strong>{m.no_mutasi}</strong> • {formatDate(m.tanggal)}</td>
                              <td className="px-4 py-2.5"><strong>{m.siswa_nama}</strong> ({m.unit_kode})</td>
                              <td className="px-4 py-2.5 text-center font-bold">{m.jenis_mutasi}</td>
                              <td className="px-4 py-2.5 text-right font-mono-num font-bold">{formatRp(m.nominal)}</td>
                              <td className="px-4 py-2.5 text-right font-mono-num font-bold text-teal-800">{formatRp(m.saldo_sesudah)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* 6. ARSIP KWITANSI */}
              {sub === 'kwitansi' && (
                <div className="rounded-xl border border-slate-200/80 overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-emerald-950 text-white uppercase text-[11px]">
                        <tr>
                          <th className="text-left px-4 py-2.5">No. Kwitansi</th>
                          <th className="text-left px-4 py-2.5">Tgl &amp; TA</th>
                          <th className="text-left px-4 py-2.5">Siswa &amp; Unit</th>
                          <th className="text-right px-4 py-2.5">Total</th>
                          <th className="text-center px-4 py-2.5">Status / Cetakan</th>
                          <th className="no-print text-right px-4 py-2.5">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {kwitansiList.map((k) => (
                          <tr key={k.id} className="hover:bg-slate-50">
                            <td className="px-4 py-2.5 font-mono-num font-bold text-emerald-900">{k.no_kwitansi}</td>
                            <td className="px-4 py-2.5">{formatDate(k.tanggal)} ({k.tahun_ajaran})</td>
                            <td className="px-4 py-2.5"><strong>{k.siswa_nama}</strong> • {k.unit_kode}</td>
                            <td className="px-4 py-2.5 text-right font-mono-num font-bold">{formatRp(k.total_nominal)}</td>
                            <td className="px-4 py-2.5 text-center">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${k.status === 'VALID' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}`}>{k.status}</span>
                              <span className="ml-1.5 text-[10px] text-slate-500">({k.cetak_count}x)</span>
                            </td>
                            <td className="no-print px-4 py-2.5 text-right">
                              <button onClick={() => onOpenReceipt(k.id)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer">
                                <Printer className="w-3.5 h-3.5" /> Cetak / Reprint F4
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
