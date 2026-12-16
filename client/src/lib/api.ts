const TOKEN_KEY = 'sikeu_bu_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function apiFetch<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`/api${path}`, {
    ...options,
    headers,
  });

  if (res.status === 401 && !path.startsWith('/auth/')) {
    setToken(null);
    window.dispatchEvent(new Event('sikeu-unauthorized'));
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err: any = new Error(data.error || `Request gagal (${res.status})`);
    err.status = res.status;
    err.details = data;
    throw err;
  }
  return data as T;
}

export function downloadWithAuth(path: string, fallbackFilename?: string) {
  const token = getToken();
  const sep = path.includes('?') ? '&' : '?';
  const url = `/api${path}${token ? `${sep}token=${encodeURIComponent(token)}` : ''}`;
  const a = document.createElement('a');
  a.href = url;
  if (fallbackFilename) a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function formatRp(value: number | string | null | undefined): string {
  const num = Number(value || 0);
  const abs = Math.abs(num);
  const formatted = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(abs);
  return num < 0 ? `-Rp ${formatted}` : `Rp ${formatted}`;
}

export function formatDate(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface AuthUser {
  id: string;
  username: string;
  email: string | null;
  nama_lengkap: string;
  role_code: string;
  role_nama: string;
  unit_id: string | null;
  unit_nama: string | null;
  permissions: string[];
}

export function hasPerm(user: AuthUser | null, ...perms: string[]): boolean {
  if (!user) return false;
  if (user.role_code === 'SUPER_ADMIN') return true;
  return perms.some((p) => user.permissions.includes(p));
}
