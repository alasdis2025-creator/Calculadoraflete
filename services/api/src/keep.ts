// Vigilante: mantiene el servidor en marcha. Lo levanta si se cae o deja de responder, y guarda lo que escribe.
//   node src/keep.ts
import { execFile, fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import type { WriteStream } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { databaseUrl } from './db.ts';
import { backup, copiedOutside, due, lastCopy, restartDb, startDb, stopDb } from './localdb.ts';
import { createTunnel, hasInternet } from './tunnel.ts';
import { RESTART_CODE } from './upkeep.ts';
import { look, type Versions } from './versions.ts';

process.chdir(join(dirname(fileURLToPath(import.meta.url)), '..'));
const { KEEP_ENV = '.env', KEEP_DIR = '.data/servidor' } = process.env, LOG_DAYS = 14, STATE = join(KEEP_DIR, 'estado.json');
/** Demora antes de cada nuevo intento. Si anduvo 10 minutos, vuelve a empezar. */
const WAIT = [2, 5, 15, 30, 60], STEADY_MS = 600_000, CHECK_MS = Number(process.env.KEEP_CHECK_MS ?? 30_000), MISSES = 4;
await mkdir(KEEP_DIR, { recursive: true });

let day = '', out: WriteStream | null = null;
const write = (text: string | Buffer) => {
  const now = new Date(), d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (d !== day) {
    day = d; out?.end(); out = createWriteStream(join(KEEP_DIR, `${d}.log`), { flags: 'a' }); out.on('error', () => undefined);
    void readdir(KEEP_DIR).then((all) => Promise.all(all.filter((f) => /^\d{4}-\d\d-\d\d\.log$/.test(f)).sort().slice(0, -LOG_DAYS).map((f) => rm(join(KEEP_DIR, f))))).catch(() => undefined);
  }
  out!.write(text);
};
const log = (text: string) => write(`[vigilante] ${new Date().toISOString()} ${text}\n`);

// Dos vigilantes se pelearían por el mismo puerto.
if (process.platform === 'win32') {
  // Por acá habla el panel del Escritorio: solo quien usa esta PC con la misma cuenta puede escribirle.
  const lock = createServer((s) => { s.setEncoding('utf8'); s.on('error', () => undefined); s.once('data', (d) => { void order(String(d).trim()).then((r) => s.end(`${JSON.stringify(r)}\n`)); }); });
  await new Promise<void>((ok) => lock.once('error', () => { console.error('El servidor ya está en marcha.'); process.exit(3); }).listen(`\\\\.\\pipe\\alas-fleet-${KEEP_DIR.replace(/[^\w]/g, '-')}`, ok));
  lock.unref();
}

/** Lo que se elige en el panel del Escritorio. */
const CHOICES = join(KEEP_DIR, 'ajustes.json');
let choices: { afuera: boolean } = { afuera: true };
try { choices = { ...choices, ...JSON.parse(await readFile(CHOICES, 'utf8')) as object }; } catch { /* lo de siempre */ }
/** Lo último que pasó, contado simple. */
let events: { at: string; text: string }[] = [], internet = true, database: boolean | null = null, again = false;
const tell = (text: string) => { events = [{ at: new Date().toISOString(), text }, ...events].slice(0, 20); log(text); };
const { TUNNEL_CONFIG, GIT_REPO } = parseEnv(await readFile(KEEP_ENV, 'utf8').catch(() => ''));
const tunnel = TUNNEL_CONFIG ? createTunnel({ config: resolve(TUNNEL_CONFIG), pidFile: join(KEEP_DIR, 'afuera.pid'), log, tell }) : null;
let versions: Versions = { app: null, repo: null }, release: number | null | undefined, comparing = false;
async function compare() { if (comparing) return; comparing = true; versions = await look(resolve('../..'), GIT_REPO || null, release).catch(() => versions); comparing = false; }
// ── La base, cuando está en esta PC (DB_HOME). Se lee cada vez: cambiar de base no obliga a tocar el vigilante.
let base: { where: 'PC' | 'SUPABASE' | null; copy: string | null; outside: 'OK' | 'FALTA' | null; failed: boolean; copying: boolean } = { where: null, copy: null, outside: null, failed: false, copying: false }, copyTriedAt = 0, waking = false;
const conf = () => readFile(KEEP_ENV, 'utf8').then(parseEnv, () => ({}) as NodeJS.Dict<string>);
async function wakeDb(): Promise<void> {
  if (waking) return; waking = true;
  try { await wake(); } finally { waking = false; }
}
async function wake(): Promise<void> {
  const env = await conf(), home = env.DB_HOME; base.where = home ? 'PC' : /\.supabase\./.test(env.DATABASE_URL ?? '') ? 'SUPABASE' : null;
  // Prendida pero muda durante 10 minutos: esperar más no la va a arreglar.
  if (home && dbMissed >= 20 && !base.copying) { dbMissed = 0; tell('La base no contestaba. La reinicio'); await restartDb({ home }); return; }
  if (home && !(await startDb({ home }))) { tell('La base de esta PC no prende. Sigo intentando'); log(`ver ${join(home, 'arranque.log')} y ${join(home, 'datos', 'log')}`); }
}
async function copyDb(asked = false): Promise<void> {
  const env = await conf(), home = env.DB_HOME, url = databaseUrl(env); if (!home || !url || base.copying) return;
  const last = await lastCopy(join(home, 'copias')); base.copy = last?.at.toISOString() ?? null;
  if (last && base.outside === null) base.outside = await copiedOutside(home, last.name);
  // Si falla, se reintenta cada media hora y no a cada rato.
  if (!asked && (!due(last?.at ?? null, new Date()) || Date.now() - copyTriedAt < 30 * 60_000 || database !== true)) return;
  base.copying = true; copyTriedAt = Date.now();
  try {
    const r = await backup({ home }, url, new Date(), env.BACKUP_TO || null); log(`copia lista: ${r.file} (${Math.round(r.bytes / 1024)} KB)`);
    base.copy = new Date().toISOString(); base.failed = false; base.outside = r.outside; if (r.outside === 'FALTA') tell('La copia quedó solo en esta PC: no encuentro la unidad de afuera');
  } catch (e) { if (!base.failed) tell('No se pudo hacer la copia de seguridad'); base.failed = true; log((e as Error).message); } finally { base.copying = false; }
}

async function order(what: string) {
  if (what === 'copiar') void copyDb(true);
  if (what === 'reiniciar') { tell('Reinicio pedido desde el panel'); again = true; tries = 0; if (child?.connected) child.send({ stop: true }); else if (!child) { if (waiting) clearTimeout(waiting); void start(); } }
  if (what === 'apagar') setTimeout(() => void stop(), 200);
  if (tunnel && (what === 'afuera si' || what === 'afuera no')) {
    choices.afuera = what === 'afuera si'; await writeFile(CHOICES, JSON.stringify(choices)).catch(() => undefined);
    tell(choices.afuera ? 'Acceso desde afuera prendido' : 'Acceso desde afuera apagado');
    if (choices.afuera) { await tunnel.start().catch((e: Error) => log(e.message)); setTimeout(() => void tunnel.look(internet), 6_000); } else tunnel.stop();
  }
  return { server: ready && !missed ? 'OK' : child || starting ? 'ARRANCANDO' : 'CAIDO', port, upAt: ready ? new Date(upAt).toISOString() : null, database, internet, tunnel: tunnel?.state() ?? null, versions, events, base };
}

let starting = false, dbMissed = 0;
let child: ChildProcess | null = null, ready = false, looking = false, upAt = 0, tries = 0, missed = 0, stopping = false, downFrom: Date | null = null, port = 4100, waiting: NodeJS.Timeout | null = null;
// Si la última señal de vida quedó lejos, la PC se apagó o se cortó.
try { const { aliveAt, clean } = JSON.parse(await readFile(STATE, 'utf8')) as { aliveAt: string; clean?: boolean }; if (!clean && Date.now() - Date.parse(aliveAt) > 60_000) downFrom = new Date(aliveAt); } catch { /* primera vez */ }
const mark = (clean = false) => writeFile(STATE, JSON.stringify({ aliveAt: new Date().toISOString(), clean })).catch(() => undefined);

/** Uno solo a la vez: prender la base puede tardar y en el medio alguien puede tocar Reiniciar. */
async function start() {
  if (starting || child || stopping) return;
  starting = true; again = false;
  try { await launch(); } finally { starting = false; }
}
async function launch() {
  waiting = null;
  const file = await readFile(KEEP_ENV, 'utf8').then(parseEnv, () => ({}) as NodeJS.Dict<string>);
  await wakeDb(); if (stopping) return;
  port = Number(file.PORT || 4100); missed = 0; ready = false; upAt = Date.now();
  const c = (child = fork('src/server.ts', [], { env: { NODE_ENV: 'production', ...process.env, ...file, ALAS_KEEP: '1', ALAS_DOWN_FROM: downFrom?.toISOString() ?? '' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true }));
  log(`servidor iniciado (proceso ${c.pid}, puerto ${port})`);
  c.stdout?.on('data', write); c.stderr?.on('data', write);
  c.on('message', (m: { ready?: boolean; release?: number | null }) => { if (m.release !== undefined && m.release !== release) { release = m.release; void compare(); } if (m.ready) { ready = true; database = true; if (downFrom) tell('El servidor volvió'); downFrom = null; void mark(); void windowsRestart(); } });
  c.on('exit', (code, signal) => {
    if (child === c) { child = null; ready = false; }
    if (stopping) return;
    if (again) { again = false; waiting = setTimeout(() => void start(), 300); return; }
    if (code === RESTART_CODE) { log('reinicio pedido'); tries = 0; waiting = setTimeout(() => void start(), 500); return; }
    if (Date.now() - upAt > STEADY_MS) tries = 0;
    downFrom ??= new Date();
    const s = WAIT[Math.min(tries++, WAIT.length - 1)]!;
    tell('El servidor se cerró. Lo vuelvo a prender'); log(`(${signal ?? code}); nuevo intento en ${s} s`); waiting = setTimeout(() => void start(), s * 1000);
  });
}
/** Vivo es que conteste. Que falte internet o la base no se arregla reiniciando. */
setInterval(async () => {
  // Arrancar puede llevar un rato (tablas nuevas, base lejana): hasta 5 minutos no se lo apura.
  const c = child; if (!c || looking || (!ready && Date.now() - upAt < 300_000)) return;
  looking = true;
  const ok = await fetch(`http://127.0.0.1:${port}/alive`, { signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false);
  looking = false;
  if (ok) {
    missed = 0; void mark();
    const db = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(15_000) }).then((r) => r.ok, () => false);
    if (database !== null && db !== database) tell(db ? 'Volvió la base de datos' : 'La base de datos no responde'); database = db; dbMissed = db ? 0 : dbMissed + 1; if (!db && base.where === 'PC') void wakeDb(); return;
  }
  if (child === c && ++missed >= MISSES) { tell('El servidor no respondía. Lo reinicio'); missed = 0; c.kill('SIGKILL'); }
}, CHECK_MS);
const around = async () => {
  const net = await hasInternet(); if (net !== internet) tell(net ? 'Volvió internet' : 'Se cortó internet'); internet = net;
  await tunnel?.look(net);
};
setInterval(() => void around(), 15_000);
/** Windows Update deja esta marca cuando espera un reinicio. */
async function windowsRestart() {
  if (process.platform !== 'win32') return;
  const on = await new Promise<boolean>((done) => execFile('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired'], { windowsHide: true }, (e) => done(!e)));
  if (child?.connected) child.send({ windowsRestart: on });
}
setInterval(() => void windowsRestart(), 15 * 60_000);
void compare(); setInterval(() => void compare(), 2 * 60_000);
setTimeout(() => void copyDb(), CHECK_MS * 2).unref(); setInterval(() => void copyDb(), 5 * 60_000);

const stop = async () => {
  if (stopping) return;
  stopping = true; if (waiting) clearTimeout(waiting); log('cierre pedido');
  tunnel?.stop();
  const c = child;
  if (c) await new Promise<void>((done) => { c.once('exit', () => done()); if (c.connected) c.send({ stop: true }); setTimeout(() => c.kill('SIGKILL'), 12_000).unref(); });
  const { DB_HOME: home } = await conf(); if (home) await stopDb({ home });
  await mark(true); out?.end(() => process.exit(0));
};
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) process.on(s, () => void stop());
process.on('message', (m: { stop?: boolean }) => { if (m.stop) void stop(); });
await start();
if (tunnel && choices.afuera) { await tunnel.start().catch((e: Error) => log(`acceso desde afuera: ${e.message}`)); setTimeout(() => void around(), 6_000); }
