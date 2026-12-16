import { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/adapter.js';
import { AuthUser, getUserBySessionToken } from '../services/authService.js';

export interface AuthedRequest extends Request {
  user?: AuthUser;
  sessionToken?: string;
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    let token = '';
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (typeof req.query.token === 'string' && req.query.token.trim()) {
      token = req.query.token.trim();
    }

    if (!token) {
      res.status(401).json({ error: 'Sesi tidak ditemukan. Silakan login terlebih dahulu.' });
      return;
    }

    const db = await getDb();
    const user = await getUserBySessionToken(db, token);
    if (!user) {
      res.status(401).json({ error: 'Sesi sudah berakhir atau akun nonaktif. Silakan login ulang.' });
      return;
    }

    req.user = user;
    req.sessionToken = token;
    next();
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Gagal memverifikasi sesi.' });
  }
}

export function requirePermission(...required: string[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const user = req.user;
    if (!user) {
      res.status(401).json({ error: 'Tidak terautentikasi.' });
      return;
    }
    if (user.role_code === 'SUPER_ADMIN') {
      next();
      return;
    }
    const hasAny = required.some((perm) => user.permissions.includes(perm));
    if (!hasAny) {
      res.status(403).json({
        error: `Akses ditolak. Role ${user.role_nama} tidak memiliki izin (${required.join(' / ')}).`,
      });
      return;
    }
    next();
  };
}

/**
 * Resolves effective unit scope: if a user is restricted to a specific unit
 * (e.g. PETUGAS_KEUANGAN assigned to SD1-TB), enforce that unit.
 */
export function resolveScopedUnit(user: AuthUser, requestedUnitId?: string): string | null {
  if (user.unit_id) {
    return user.unit_id;
  }
  return requestedUnitId && requestedUnitId !== 'ALL' ? requestedUnitId : null;
}
