/** La base en esta misma PC: prenderla, saber si anda y copiarla. Los programas son los de PostgreSQL, sin instalar. */
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface Tools { /** Carpeta con `pgsql`, `datos` y `copias`. */ home: string }
const exe = (t: Tools, name: string) => join(t.home, 'pgsql', 'bin', process.platform === 'win32' ? `${name}.exe` : name);

/** Corre un programa y devuelve lo que escribió. La clave va por el entorno: no se ve en la lista de programas. */
export function run(file: string, args: string[], o: { password?: string; timeoutMs?: number; /** El proceso deja otro andando: no se le pasan las salidas, o no terminaría nunca. */ quiet?: boolean } = {}): Promise<{ code: number; out: string }> {
  return new Promise((done) => {
    const c = spawn(file, args, { windowsHide: true, stdio: ['ignore', o.quiet ? 'ignore' : 'pipe', o.quiet ? 'ignore' : 'pipe'], env: { ...process.env, PGCLIENTENCODING: 'UTF8', LC_MESSAGES: 'C', ...(o.password === undefined ? {} : { PGPASSWORD: o.password }) } });
    let out = ''; const add = (d: Buffer) => { out = (out + String(d)).slice(-200_000); };
    c.stdout?.on('data', add); c.stderr?.on('data', add);
    const t = setTimeout(() => c.kill('SIGKILL'), o.timeoutMs ?? 60_000);
    c.on('error', (e) => { clearTimeout(t); done({ code: -1, out: e.message }); });
    c.on('close', (code) => { clearTimeout(t); done({ code: code ?? -1, out }); });
  });
}

export const isRunning = async (t: Tools) => (await run(exe(t, 'pg_ctl'), ['-D', join(t.home, 'datos'), 'status'])).code === 0;
/** Prende la base si no lo está. Después de un corte de luz se recupera sola: puede tardar. */
export async function startDb(t: Tools): Promise<boolean> {
  if (await isRunning(t)) return true;
  await run(exe(t, 'pg_ctl'), ['-D', join(t.home, 'datos'), '-l', join(t.home, 'arranque.log'), '-w', '-t', '120', 'start'], { quiet: true, timeoutMs: 150_000 });
  return isRunning(t);
}
export const stopDb = (t: Tools) => run(exe(t, 'pg_ctl'), ['-D', join(t.home, 'datos'), '-m', 'fast', '-w', 'stop'], { quiet: true, timeoutMs: 90_000 });

/** Prendida pero sin contestar: se la cierra y se la vuelve a prender. Lo confirmado no se pierde. */
export async function restartDb(t: Tools): Promise<boolean> {
  if ((await stopDb(t)).code) await run(exe(t, 'pg_ctl'), ['-D', join(t.home, 'datos'), '-m', 'immediate', '-w', 'stop'], { quiet: true, timeoutMs: 60_000 });
  return startDb(t);
}
/** Dirección de la base, partida: a los programas de PostgreSQL la clave no se les pasa a la vista. */
export function parts(url: string): { args: string[]; password: string; db: string } {
  const u = new URL(url), db = decodeURIComponent(u.pathname.slice(1));
  return { args: ['-h', u.hostname, '-p', u.port || '5432', '-U', decodeURIComponent(u.username)], password: decodeURIComponent(u.password), db };
}

const NAME = /^alas-(\d{4}-\d\d-\d\d)(?:-\d{4})?\.dump$/;
/** Qué copias se guardan: las 14 últimas, las de los últimos 14 días, una por semana hasta 8 semanas y una por mes hasta un año. */
const ahead = (name: string, now: Date) => Date.parse(NAME.exec(name)![1]!) > +now + 86_400_000;
export function keep(names: string[], now: Date): string[] {
  const all = names.filter((n) => NAME.test(n)).sort().reverse(), out = new Set<string>(), weeks = new Set<number>(), months = new Set<string>();
  for (const n of all) {
    const day = NAME.exec(n)![1]!, age = (+now - Date.parse(day)) / 86_400_000, week = Math.floor(Date.parse(day) / (7 * 86_400_000)), month = day.slice(0, 7);
    if (age < 14 || (age < 56 && !weeks.has(week)) || (age < 366 && !months.has(month))) out.add(n);
    weeks.add(week); months.add(month);
  }
  // Las 14 últimas quedan siempre: un reloj que saltó al futuro no puede borrar las buenas.
  for (const n of all.filter((x) => !ahead(x, now)).slice(0, 14)) out.add(n);
  return all.filter((n) => out.has(n));
}
const listOf = async (dir: string) => (await readdir(dir).catch(() => [] as string[])).filter((n) => NAME.test(n)).sort();
export async function lastCopy(dir: string): Promise<{ name: string; at: Date; bytes: number } | null> {
  const name = (await listOf(dir)).filter((n) => !ahead(n, new Date())).at(-1); if (!name) return null;
  const s = await stat(join(dir, name)); return { name, at: s.mtime, bytes: s.size };
}
/** Si esa copia también quedó fuera de esta PC. */
export const copiedOutside = (home: string, name: string) => readFile(join(home, 'ultima-copia.json'), 'utf8').then((x) => { const l = JSON.parse(x) as { name: string; outside: 'OK' | 'FALTA' | null }; return l.name === name ? l.outside : null; }, () => null);
const hashOf = async (file: string) => { const h = createHash('sha256'); for await (const d of createReadStream(file)) h.update(d as Buffer); return h.digest('hex'); };
async function prune(dir: string, now: Date) { const all = await listOf(dir), stay = new Set(keep(all, now)); for (const n of all) if (!stay.has(n)) await rm(join(dir, n)); }

/**
 * Copia completa a un archivo. Se escribe con otro nombre y recién vale cuando se comprobó que se puede leer: una copia
 * cortada no reemplaza a una buena. `outside`: otra unidad o carpeta, por si se rompe el disco.
 */
export async function backup(t: Tools, url: string, now: Date, outside: string | null = null): Promise<{ file: string; bytes: number; outside: 'OK' | 'FALTA' | null }> {
  const dir = join(t.home, 'copias'), p = parts(url), pad = (n: number) => String(n).padStart(2, '0');
  const name = `alas-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.dump`, file = join(dir, name), part = `${file}.parte`;
  await mkdir(dir, { recursive: true });
  for (const n of await readdir(dir)) if (n.endsWith('.parte')) await rm(join(dir, n));
  const made = await run(exe(t, 'pg_dump'), [...p.args, '-w', '-d', p.db, '-n', 'public', '-Fc', '-Z', 'zstd:6', '--no-owner', '--no-privileges', '-f', part], { password: p.password, timeoutMs: 60 * 60_000 });
  if (made.code) { await rm(part, { force: true }); throw new Error(`pg_dump: ${made.out.trim().slice(-300)}`); }
  const read = await run(exe(t, 'pg_restore'), ['-l', part]);
  if (read.code || !/TABLE DATA public trips/.test(read.out)) { await rm(part, { force: true }); throw new Error('La copia no se puede leer.'); }
  // El índice no alcanza: se lee y descomprime todo, que es lo que va a hacer falta el día que se la use.
  const whole = await run(exe(t, 'pg_restore'), ['-f', process.platform === 'win32' ? 'NUL' : '/dev/null', part], { timeoutMs: 60 * 60_000 });
  if (whole.code) { await rm(part, { force: true }); throw new Error(`La copia está dañada: ${whole.out.trim().slice(-200)}`); }
  const h = await open(part, 'r+'); await h.sync(); await h.close();
  await rename(part, file); await prune(dir, now);
  let far: 'OK' | 'FALTA' | null = null;
  if (outside) try {
    // La carpeta la crea una persona: si el pendrive no está, no hay que escribir en cualquier lado.
    await stat(outside); await copyFile(file, join(outside, `${name}.parte`)); if ((await hashOf(join(outside, `${name}.parte`))) !== (await hashOf(file))) throw new Error('distinta'); await rename(join(outside, `${name}.parte`), join(outside, name)); await prune(outside, now); far = 'OK';
  } catch { far = 'FALTA'; }
  await writeFile(join(t.home, 'ultima-copia.json'), JSON.stringify({ at: now.toISOString(), name, outside: far }));
  return { file, bytes: (await stat(file)).size, outside: far };
}
/** Pasa una copia a una base vacía. Si algo falla no queda nada a medias. */
export async function restore(t: Tools, file: string, url: string): Promise<void> {
  const p = parts(url), r = await run(exe(t, 'pg_restore'), [...p.args, '-w', '-d', p.db, '--no-owner', '--no-privileges', '--single-transaction', '--exit-on-error', file], { password: p.password, timeoutMs: 60 * 60_000 });
  if (r.code) throw new Error(`pg_restore: ${r.out.trim().slice(-500)}`);
}
/**
 * Vuelve a una copia. Lo que había no se borra: queda aparte, en `antes_…`. Si la copia no entra, se vuelve a dejar como estaba.
 * El servidor tiene que estar apagado.
 */
export async function recover(t: Tools, file: string, url: string, now: Date): Promise<string> {
  const { default: pg } = await import('pg'), c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10_000 }), aside = `antes_${now.toISOString().slice(0, 19).replace(/\D/g, '')}`;
  c.on('error', () => undefined);
  await c.connect();
  try {
    // Si una vez anterior se cortó por la mitad, lo de antes quedó apartado: se lo devuelve a su lugar y se empieza de nuevo.
    if (!(await c.query("select 1 from pg_namespace where nspname = 'public'")).rowCount) {
      const [was] = (await c.query("select nspname from pg_namespace where nspname like 'antes\\_%' order by nspname desc limit 1")).rows as { nspname: string }[];
      if (!was) throw new Error('La base está vacía y no hay nada apartado.');
      await c.query(`alter schema ${was.nspname} rename to public`);
    }
    await c.query(`alter schema public rename to ${aside}`);
    try { await restore(t, file, url); } catch (e) { await c.query('drop schema if exists public cascade'); await c.query(`alter schema ${aside} rename to public`); throw e; }
    // Los teléfonos ven que la base volvió atrás y mandan de nuevo lo que todavía guardan.
    await c.query("insert into app_keys(name, value) values ('epoch', to_jsonb($1::text)) on conflict (name) do update set value = excluded.value", [randomUUID()]);
    return aside;
  } finally { await c.end(); }
}
/** Toca copiar: una por día a la noche, o apenas se pueda si la PC estuvo apagada a esa hora. */
export function due(last: Date | null, now: Date, hour = 20): boolean {
  if (!last) return true;
  const age = +now - +last; if (age < 0 || age > 26 * 3_600_000) return true;
  return now.getHours() >= hour && !(last.toDateString() === now.toDateString() && last.getHours() >= hour);
}
