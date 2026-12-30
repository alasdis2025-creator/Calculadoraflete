import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export type Row = Record<string, any>;
export interface Q { query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>; }
/** `fn` puede ejecutarse más de una vez: no debe dejar rastros fuera de la transacción. */
export interface Db extends Q { tx<T>(fn: (q: Q) => Promise<T>): Promise<T>; exec(sql: string): Promise<void>; close(): Promise<void>; }

/** Desarrollo y pruebas: PostgreSQL embebido, sin instalar nada. `dir` ausente = en memoria. */
export async function openPglite(dir?: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = dir ? new PGlite(dir) : new PGlite();
  await pg.waitReady;
  await pg.exec(`set timezone to 'UTC'`);
  return {
    query: async (s, p) => (await pg.query(s, p as any[])).rows as any,
    tx: (fn) => pg.transaction((t) => fn({ query: async (s, p) => (await t.query(s, p as any[])).rows as any })) as any,
    exec: async (s) => { await pg.exec(s); },
    close: () => pg.close(),
  };
}

/** La clave puede ir aparte, tal cual es: dentro de la dirección habría que codificar los símbolos. */
export function databaseUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const { DATABASE_URL: url, DATABASE_PASSWORD: password } = env;
  if (!url || !password) return url || undefined;
  if (!URL.canParse(url)) throw new Error('DATABASE_URL no es válida.');
  const u = new URL(url); u.password = encodeURIComponent(password); return u.href;
}
/** En internet, la clave y los datos viajan solo si se comprobó que del otro lado está el servidor verdadero. */
export function checkUrl(url: string) {
  let u: URL;
  try { u = new URL(url); } catch { throw new Error('DATABASE_URL no es válida. Si la clave tiene símbolos, van codificados (@ es %40).'); }
  if (/\.supabase\.(co|com)$/.test(u.hostname)) {
    if (u.searchParams.get('sslmode') !== 'verify-full' || !u.searchParams.get('sslrootcert')) throw new Error('Supabase: a DATABASE_URL le falta ?sslmode=verify-full&sslrootcert=<certificado>. Ver docs/SUPABASE.md.');
    if (u.port === '6543') throw new Error('Supabase: usá "Session pooler" (puerto 5432), no "Transaction pooler".');
  }
}

/** Producción: servidor PostgreSQL. */
export async function openPg(url: string): Promise<Db> {
  checkUrl(url);
  const { default: pgmod } = await import('pg');
  const pool = new pgmod.Pool({ connectionString: url, max: 10, options: '-c timezone=UTC',
    // Si internet se corta con una consulta en camino, la respuesta no llega nunca: sin límite, esa conexión queda tomada para siempre.
    connectionTimeoutMillis: 10_000, query_timeout: 60_000, keepAlive: true, keepAliveInitialDelayMillis: 10_000 });
  // Sin esto, un reinicio de PostgreSQL corta una conexión ociosa y termina el proceso entero.
  pool.on('error', (e) => console.error('[base] conexión perdida:', e.message));
  const attempt = async <T>(fn: (q: Q) => Promise<T>): Promise<T> => {
    const c = await pool.connect();
    const lost = (e: Error) => console.error('[base] conexión perdida en una transacción:', e.message);
    c.on('error', lost);
    let broken: Error | undefined;
    try {
      await c.query('begin');
      const r = await fn({ query: async (s, p) => (await c.query(s, p as any[])).rows as any });
      await c.query('commit');
      return r;
    } catch (e) { if (/timeout/i.test((e as Error).message)) broken = e as Error; else await c.query('rollback').catch((x) => { broken = x; }); throw e; } finally { c.off('error', lost); c.release(broken); }
  };
  return {
    query: async (s, p) => (await pool.query(s, p as any[])).rows as any,
    async tx(fn) {
      // Interbloqueo o conflicto de serialización: PostgreSQL deshizo todo, se repite desde cero.
      for (let n = 1; ; n++) try { return await attempt(fn); } catch (e: any) { if (n >= 4 || !['40P01', '40001'].includes(e?.code)) throw e; await new Promise((r) => setTimeout(r, 20 * n * n * (1 + Math.random()))); }
    },
    // Las migraciones pueden tardar más que una consulta.
    exec: async (s) => { await pool.query({ text: s, query_timeout: 10 * 60_000 } as never); },
    close: () => pool.end(),
  };
}

export async function migrate(db: Db): Promise<string[]> {
  const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
  await db.exec('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await db.query<{ name: string }>('select name from schema_migrations')).map((r) => r.name));
  const applied: string[] = [];
  for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(name)) continue;
    // El archivo y su marca van juntos: si falla a la mitad no queda un esquema a medias.
    await db.exec(`begin;\n${await readFile(dir + name, 'utf8')}\ninsert into schema_migrations(name) values ('${name.replaceAll("'", "''")}');\ncommit;`)
      .catch(async (e) => { await db.exec('rollback').catch(() => {}); throw e; });
    applied.push(name);
  }
  await db.exec(CLOSE_TABLES);
  return applied;
}
/** Supabase publica las tablas de `public` en internet para quien tenga la clave pública del proyecto. Con RLS y sin políticas no ve ninguna fila; la API entra como dueña y no le afecta. Va en cada arranque: alcanza también a las tablas nuevas. */
export const CLOSE_TABLES = `do $$ declare t record; r text; begin
    for t in select c.oid::regclass as name, c.relrowsecurity as closed from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and pg_get_userbyid(c.relowner) = current_user loop
      if not t.closed then execute format('alter table %s enable row level security', t.name); end if;
      foreach r in array array['anon','authenticated'] loop
        if exists (select 1 from pg_roles where rolname = r) and has_table_privilege(r, t.name::oid, 'select,insert,update,delete,truncate') then execute format('revoke all on table %s from %I', t.name, r); end if;
      end loop;
    end loop; end $$`;

const camelKey = (k: string) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
/** Fila → JSON de la API: camelCase, fechas ISO y bigint como texto. */
export function toApi<T = Row>(row: Row): T {
  const o: Row = {};
  for (const [k, v] of Object.entries(row)) o[camelKey(k)] = v instanceof Date ? v.toISOString() : typeof v === 'bigint' ? v.toString() : v;
  return o as T;
}
export const snake = (k: string) => k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
