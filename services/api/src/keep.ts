// Vigilante: mantiene el servidor en marcha. Lo levanta si se cae o deja de responder, y guarda lo que escribe.
//   node src/keep.ts
import { execFile, fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import type { WriteStream } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { RESTART_CODE } from './upkeep.ts';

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
  const lock = createServer();
  await new Promise<void>((ok) => lock.once('error', () => { console.error('El servidor ya está en marcha.'); process.exit(3); }).listen(`\\\\.\\pipe\\alas-fleet-${KEEP_DIR.replace(/[^\w]/g, '-')}`, ok));
  lock.unref();
}

let child: ChildProcess | null = null, ready = false, looking = false, upAt = 0, tries = 0, missed = 0, stopping = false, downFrom: Date | null = null, port = 4100, waiting: NodeJS.Timeout | null = null;
// Si la última señal de vida quedó lejos, la PC se apagó o se cortó.
try { const { aliveAt, clean } = JSON.parse(await readFile(STATE, 'utf8')) as { aliveAt: string; clean?: boolean }; if (!clean && Date.now() - Date.parse(aliveAt) > 60_000) downFrom = new Date(aliveAt); } catch { /* primera vez */ }
const mark = (clean = false) => writeFile(STATE, JSON.stringify({ aliveAt: new Date().toISOString(), clean })).catch(() => undefined);

async function start() {
  waiting = null;
  const file = await readFile(KEEP_ENV, 'utf8').then(parseEnv, () => ({}) as NodeJS.Dict<string>);
  port = Number(file.PORT || 4100); missed = 0; ready = false; upAt = Date.now();
  const c = (child = fork('src/server.ts', [], { env: { NODE_ENV: 'production', ...process.env, ...file, ALAS_KEEP: '1', ALAS_DOWN_FROM: downFrom?.toISOString() ?? '' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true }));
  log(`servidor iniciado (proceso ${c.pid}, puerto ${port})`);
  c.stdout?.on('data', write); c.stderr?.on('data', write);
  c.on('message', (m: { ready?: boolean }) => { if (m.ready) { ready = true; downFrom = null; void mark(); void windowsRestart(); } });
  c.on('exit', (code, signal) => {
    if (child === c) child = null;
    if (stopping) return;
    if (code === RESTART_CODE) { log('reinicio pedido'); tries = 0; waiting = setTimeout(() => void start(), 500); return; }
    if (Date.now() - upAt > STEADY_MS) tries = 0;
    downFrom ??= new Date();
    const s = WAIT[Math.min(tries++, WAIT.length - 1)]!;
    log(`el servidor se cerró (${signal ?? code}); nuevo intento en ${s} s`); waiting = setTimeout(() => void start(), s * 1000);
  });
}
/** Vivo es que conteste. Que falte internet o la base no se arregla reiniciando. */
setInterval(async () => {
  // Arrancar puede llevar un rato (tablas nuevas, base lejana): hasta 5 minutos no se lo apura.
  const c = child; if (!c || looking || (!ready && Date.now() - upAt < 300_000)) return;
  looking = true;
  const ok = await fetch(`http://127.0.0.1:${port}/alive`, { signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false);
  looking = false;
  if (ok) { missed = 0; void mark(); return; }
  if (child === c && ++missed >= MISSES) { log('el servidor no responde: se cierra'); missed = 0; c.kill('SIGKILL'); }
}, CHECK_MS);
/** Windows Update deja esta marca cuando espera un reinicio. */
async function windowsRestart() {
  if (process.platform !== 'win32') return;
  const on = await new Promise<boolean>((done) => execFile('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired'], { windowsHide: true }, (e) => done(!e)));
  if (child?.connected) child.send({ windowsRestart: on });
}
setInterval(() => void windowsRestart(), 15 * 60_000);

const stop = async () => {
  if (stopping) return;
  stopping = true; if (waiting) clearTimeout(waiting); log('cierre pedido');
  const c = child;
  if (c) await new Promise<void>((done) => { c.once('exit', () => done()); if (c.connected) c.send({ stop: true }); setTimeout(() => c.kill('SIGKILL'), 12_000).unref(); });
  await mark(true); out?.end(() => process.exit(0));
};
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) process.on(s, () => void stop());
process.on('message', (m: { stop?: boolean }) => { if (m.stop) void stop(); });
await start();
