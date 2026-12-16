import fs from 'node:fs';
import path from 'node:path';
import { Pool, PoolClient } from 'pg';

export interface DbClient {
  dialect: 'postgres' | 'sqlite';
  query<T = Record<string, any>>(sql: string, params?: any[]): Promise<T[]>;
  get<T = Record<string, any>>(sql: string, params?: any[]): Promise<T | undefined>;
  run(sql: string, params?: any[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;
}

export interface DbAdapter extends DbClient {
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  storageInfo(): { mode: string; label: string; isCloud: boolean };
}

/**
 * Converts SQLite-style `?` positional placeholders to PostgreSQL `$1, $2, ...`
 * safely ignoring `?` inside single-quoted SQL literals.
 */
function toPgPlaceholders(sql: string): string {
  let idx = 0;
  let inSingleQuote = false;
  let result = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        result += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      result += ch;
    } else if (ch === '?' && !inSingleQuote) {
      idx++;
      result += `$${idx}`;
    } else {
      result += ch;
    }
  }
  return result;
}

class PostgresClientWrapper implements DbClient {
  dialect: 'postgres' = 'postgres';
  constructor(private client: Pool | PoolClient) {}

  async query<T = Record<string, any>>(sql: string, params: any[] = []): Promise<T[]> {
    const res = await this.client.query(toPgPlaceholders(sql), params);
    return res.rows as T[];
  }

  async get<T = Record<string, any>>(sql: string, params: any[] = []): Promise<T | undefined> {
    const rows = await this.query<T>(sql, params);
    return rows[0];
  }

  async run(sql: string, params: any[] = []): Promise<{ changes: number }> {
    const res = await this.client.query(toPgPlaceholders(sql), params);
    return { changes: res.rowCount ?? 0 };
  }

  async exec(sql: string): Promise<void> {
    await this.client.query(sql);
  }
}

class PostgresAdapter extends PostgresClientWrapper implements DbAdapter {
  private pool: Pool;
  private dbUrl: string;

  constructor(dbUrl: string) {
    // Normalize Neon/cloud connection strings for Node pg compatibility
    const normalizedUrl = dbUrl
      .replace(/[?&]channel_binding=require/gi, '')
      .replace(/sslmode=require/gi, 'sslmode=verify-full');
    const needsSsl = !normalizedUrl.includes('localhost') && !normalizedUrl.includes('127.0.0.1');
    const pool = new Pool({
      connectionString: normalizedUrl,
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
      max: 10,
      idleTimeoutMillis: 30000,
    });
    super(pool);
    this.pool = pool;
    this.dbUrl = dbUrl;
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(new PostgresClientWrapper(client));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  storageInfo() {
    const provider = this.dbUrl.includes('supabase')
      ? 'Supabase PostgreSQL (Cloud Gratis)'
      : this.dbUrl.includes('neon')
      ? 'Neon PostgreSQL (Cloud Gratis)'
      : 'PostgreSQL Cloud';
    return { mode: 'postgres', label: provider, isCloud: true };
  }
}

class SqliteAdapter implements DbAdapter {
  dialect: 'sqlite' = 'sqlite';
  private db: any;
  private dbPath: string;
  private inTx = false;

  constructor(db: any, dbPath: string) {
    this.db = db;
    this.dbPath = dbPath;
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  }

  async query<T = Record<string, any>>(sql: string, params: any[] = []): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    const rows = stmt.all(...params);
    return rows.map((r: any) => ({ ...r })) as T[];
  }

  async get<T = Record<string, any>>(sql: string, params: any[] = []): Promise<T | undefined> {
    const stmt = this.db.prepare(sql);
    const row = stmt.get(...params);
    return row ? ({ ...row } as T) : undefined;
  }

  async run(sql: string, params: any[] = []): Promise<{ changes: number }> {
    const stmt = this.db.prepare(sql);
    const res = stmt.run(...params);
    return { changes: Number(res.changes ?? 0) };
  }

  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    if (this.inTx) {
      return fn(this);
    }
    this.inTx = true;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = await fn(this);
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    } finally {
      this.inTx = false;
    }
  }

  async close(): Promise<void> {
    this.db.close();
  }

  storageInfo() {
    return {
      mode: 'sqlite',
      label: `SQLite Lokal (${path.basename(this.dbPath)}) — Siap Migrasi Cloud Postgres Gratis`,
      isCloud: false,
    };
  }
}

let dbInstance: DbAdapter | null = null;

export async function getDb(): Promise<DbAdapter> {
  if (dbInstance) return dbInstance;

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    dbInstance = new PostgresAdapter(databaseUrl);
    return dbInstance;
  }

  // Fallback: Node built-in SQLite for zero-config local execution
  const sqliteModule = await import('node:sqlite');
  const dataDir = path.resolve(process.cwd(), 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'sikeu_bu.db');
  const sqliteDb = new sqliteModule.DatabaseSync(dbPath);
  dbInstance = new SqliteAdapter(sqliteDb, dbPath);
  return dbInstance;
}
