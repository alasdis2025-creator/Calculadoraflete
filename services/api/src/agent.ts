// El servidor se cuida solo: cada minuto revisa lo que necesita para andar, arregla lo que puede y lo cuenta en un diario.
// Son reglas fijas: no usa servicios externos ni manda datos afuera.
import { appendFile, mkdir, readFile, readdir, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { freemem, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import type { Db } from './db.ts';
import { lastCopy } from './localdb.ts';

export type Level = 'OK' | 'AVISO' | 'FALLA';
export interface Entry { at: string; level: Level; text: string; /** Qué hizo al respecto. */ did?: string | undefined }
export interface Check { id: 'base' | 'internet' | 'km' | 'espacio' | 'disco' | 'memoria' | 'copias'; label: string; level: Level; value: string }
/** Lo que se mide. `null` = no se pudo medir. */
export interface Sample { /** La base está en esta PC: sin internet anda igual. */ dbLocal?: boolean; /** Horas desde la última copia. null = ninguna; sin dato = no se controla. */ copyAge?: number | null; dbMs: number | null; /** Lo que ocupa la base y lo que admite el plan. Sin límite conocido no se controla. */ dbSize?: { used: number; max: number } | null; online: boolean; diskFree: number | null; rss: number; memFree: number; memTotal: number; /** Minutos desde el último cálculo de km sin error. */ workAge: number }
export interface Probe { sample(): Promise<Sample> }

const GB = 1024 ** 3, MB = 1024 ** 2, gb = (n: number) => `${(n / GB).toLocaleString('es-PY', { maximumFractionDigits: n < 10 * GB ? 1 : 0 })} GB`;
/** El proceso no debería pasar de acá: si se queda ahí, hay memoria que no se libera. */
export const RSS_MAX = 1536 * MB;
export function judge(s: Sample): Check[] {
  return [
    { id: 'base', label: 'Base de datos', level: s.dbMs === null ? 'FALLA' : s.dbMs > 1500 ? 'AVISO' : 'OK', value: s.dbMs === null ? 'Sin conexión' : `${Math.round(s.dbMs)} ms` },
    { id: 'internet', label: 'Internet', level: s.online ? 'OK' : 'FALLA', value: s.online ? 'Conectado' : 'Sin conexión' },
    { id: 'km', label: 'Cálculo de km', level: s.workAge > 5 ? 'FALLA' : 'OK', value: s.workAge > 5 ? `Frenado hace ${Math.round(s.workAge)} min` : 'Al día' },
    ...(s.dbSize ? [{ id: 'espacio' as const, label: 'Espacio de la base', level: (s.dbSize.used > s.dbSize.max * 0.9 ? 'FALLA' : s.dbSize.used > s.dbSize.max * 0.7 ? 'AVISO' : 'OK') as Level, value: `${Math.round(s.dbSize.used / MB)} de ${Math.round(s.dbSize.max / MB)} MB` }] : []),
    { id: 'disco', label: 'Disco', level: s.diskFree === null ? 'OK' : s.diskFree < GB ? 'FALLA' : s.diskFree < 5 * GB ? 'AVISO' : 'OK', value: s.diskFree === null ? 'Sin dato' : `${gb(s.diskFree)} libres` },
    ...(s.copyAge === undefined ? [] : [{ id: 'copias' as const, label: 'Copia de seguridad', level: (s.copyAge === null || s.copyAge > 72 ? 'FALLA' : s.copyAge > 30 ? 'AVISO' : 'OK') as Level, value: s.copyAge === null ? 'Ninguna' : s.copyAge < 1 ? 'Recién' : `Hace ${s.copyAge < 48 ? `${Math.round(s.copyAge)} h` : `${Math.round(s.copyAge / 24)} días`}` }]),
    { id: 'memoria', label: 'Memoria', level: s.rss > RSS_MAX ? 'FALLA' : s.memFree < s.memTotal * 0.05 ? 'AVISO' : 'OK', value: `${gb(s.memFree)} libres` },
  ];
}
const PROBLEM: Record<Check['id'], string> = { base: 'No hay conexión con la base de datos', internet: 'Se cortó internet', km: 'El cálculo de km se frenó', espacio: 'La base de datos se está llenando', disco: 'Queda poco espacio en el disco', memoria: 'Queda poca memoria', copias: 'La copia de seguridad está atrasada' };
const SOLVED: Record<Check['id'], string> = { base: 'Volvió la base de datos', internet: 'Volvió internet', km: 'El cálculo de km volvió a andar', espacio: 'La base de datos tiene lugar de nuevo', disco: 'El disco tiene espacio de nuevo', memoria: 'La memoria volvió a la normalidad', copias: 'La copia de seguridad está al día' };
const WAITING: Partial<Record<Check['id'], string>> = { base: 'Sigue intentando. Los teléfonos guardan sus puntos', internet: 'Sigue intentando. Los teléfonos guardan sus puntos' };

export interface AgentOptions {
  probe: Probe; now?: () => Date;
  /** Archivo del diario. Sin él queda solo en memoria. */ journal?: string | undefined;
  /** Reinicia con aviso previo. Devuelve si pudo. */ restart: (minutes: number) => Promise<boolean>;
  /** Avisa a los administradores. */ tell: (title: string, body: string) => void;
  /** Libera espacio propio y dice cuánto. */ freeSpace?: () => Promise<number>;
}
const MIN = 60_000, KEEP = 200;
export function createAgent(o: AgentOptions) {
  const now = o.now ?? (() => new Date()), bad = new Map<Check['id'], { since: number; seen: number; told: boolean; level: Level }>();
  let local = false, checks: Check[] = [], checkedAt: Date | null = null, entries: Entry[] = [], lastRestart = 0, running: Promise<void> | null = null;
  const ready = o.journal ? readFile(o.journal, 'utf8').then((t) => { entries = t.split('\n').flatMap((l) => { try { return l ? [JSON.parse(l) as Entry] : []; } catch { return []; } }).slice(-KEEP); }, () => undefined) : Promise.resolve();
  /** Anota en el diario. */
  async function note(level: Level, text: string, did?: string, at = now()) {
    await ready; entries.push({ at: at.toISOString(), level, text, did }); entries = entries.slice(-KEEP);
    if (o.journal) await mkdir(dirname(o.journal), { recursive: true }).then(() => appendFile(o.journal!, `${JSON.stringify(entries.at(-1))}\n`)).catch(() => undefined);
  }
  const lasted = (since: number) => { const m = Math.round((+now() - since) / MIN); return m < 1 ? 'menos de un minuto' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
  async function act(c: Check): Promise<string | undefined> {
    if (c.id === 'disco') { const n = (await o.freeSpace?.()) ?? 0; return n ? `Borró registros viejos del servidor (${Math.max(1, Math.round(n / MB))} MB)` : undefined; }
    // Reiniciar arregla lo propio, nunca un corte de afuera. Y no más de una vez por hora.
    const mine = (c.id === 'memoria' && c.level === 'FALLA') || (c.id === 'km' && !bad.has('base'));
    if (mine && +now() - lastRestart > 60 * MIN && (await o.restart(2))) { lastRestart = +now(); return 'Se reinicia en 2 minutos, con aviso'; }
    return WAITING[c.id];
  }
  async function look() {
    const s = await o.probe.sample(); local = s.dbLocal === true; checks = judge(s); checkedAt = now();
    // Sin internet la base tampoco contesta: se cuenta la causa, no las dos cosas.
    const news = checks.filter((c) => c.level !== 'OK' && !(c.id === 'base' && !s.online && !s.dbLocal) && !(c.id === 'km' && s.dbMs === null));
    for (const c of news) {
      const b = bad.get(c.id) ?? { since: +now(), seen: 0, told: false, level: c.level }; bad.set(c.id, b); b.seen++;
      // Dos veces seguidas: un tropiezo de un segundo no es un problema. Si empeora, se vuelve a contar.
      const worse = b.told && b.level === 'AVISO' && c.level === 'FALLA';
      if (b.seen < 2 || (b.told && !worse)) continue;
      b.told = true; b.level = c.level;
      const did = await act(c); await note(c.level, PROBLEM[c.id], did); o.tell(PROBLEM[c.id], did ?? c.value);
    }
    for (const [id, b] of [...bad]) {
      const c = checks.find((x) => x.id === id);
      if (!c || c.level !== 'OK') continue; // sin medirlo no se da por resuelto
      bad.delete(id);
      if (b.told) { const text = `${SOLVED[id]}`, did = `Duró ${lasted(b.since)}`; await note('OK', text, did); o.tell(text, did); }
    }
  }
  return {
    note,
    look: () => (running ??= look().finally(() => { running = null; })),
    async report() {
      await ready;
      const worst = checks.some((c) => c.level === 'FALLA') ? 'FALLA' : checks.some((c) => c.level === 'AVISO') ? 'AVISO' : 'OK', first = checks.find((c) => c.level === worst && worst !== 'OK' && !(c.id === 'base' && !local && checks.some((x) => x.id === 'internet' && x.level === 'FALLA')));
      return { level: worst as Level, summary: first ? PROBLEM[first.id] : 'Todo funciona bien', checks, checkedAt: checkedAt?.toISOString() ?? null, entries: entries.slice(-50).reverse() };
    },
  };
}
export type Agent = ReturnType<typeof createAgent>;

const reach = (host: string, port: number) => new Promise<boolean>((done) => { const s = connect({ host, port, timeout: 4_000 }), end = (ok: boolean) => { s.destroy(); done(ok); }; s.once('connect', () => end(true)); s.once('error', () => end(false)); s.once('timeout', () => end(false)); });
export function systemProbe(db: Db, workAt: () => number, /** Bytes que admite el plan de la base. */ dbMax: number | null = null, /** Carpeta de la base, si está en esta PC. */ home: string | null = null): Probe {
  return { async sample() {
    const t0 = performance.now(), copy = home ? await lastCopy(join(home, 'copias')).catch(() => null) : undefined, [dbMs, a, disk, used] = await Promise.all([
      Promise.race([db.query('select 1').then(() => performance.now() - t0), new Promise<null>((r) => setTimeout(() => r(null), 8_000).unref())]).catch(() => null),
      reach('1.1.1.1', 443), statfs('.').then((d) => d.bavail * d.bsize, () => null),
      dbMax ? db.query('select pg_database_size(current_database())::float8 as n').then((r) => r[0]!.n as number, () => null) : null]);
    return { dbLocal: home !== null, ...(copy === undefined ? {} : { copyAge: copy ? (Date.now() - +copy.at) / 3_600_000 : null }), dbMs, dbSize: used && dbMax ? { used, max: dbMax } : null, online: a || (await reach('8.8.8.8', 443)), diskFree: disk, rss: process.memoryUsage().rss, memFree: freemem(), memTotal: totalmem(), workAge: (Date.now() - workAt()) / MIN };
  } };
}
/** Borra solo los registros diarios del propio servidor, menos los dos últimos. */
export async function dropLogs(dir: string): Promise<number> {
  let freed = 0;
  for (const f of (await readdir(dir).catch(() => [] as string[])).filter((x) => /^\d{4}-\d\d-\d\d\.log$/.test(x)).sort().slice(0, -2)) { const n = await stat(join(dir, f)).then((s) => s.size, () => 0); await rm(join(dir, f)).then(() => { freed += n; }, () => undefined); }
  return freed;
}
/** El diario no crece para siempre. */
export async function trimJournal(file: string) { const t = await readFile(file, 'utf8').catch(() => ''), l = t.split('\n').filter(Boolean); if (l.length > KEEP * 5) await writeFile(file, `${l.slice(-KEEP).join('\n')}\n`); }
