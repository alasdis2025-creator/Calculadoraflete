/** La conexión que deja entrar desde afuera (cloudflared). El vigilante la prende, la mira y la levanta si se cae. */
import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';

/** FILTRADO: esta red cambia el certificado o corta el paso; desde otra red puede andar bien. */
export type Reach = 'OK' | 'FILTRADO' | 'NO' | null;
export interface TunnelState { address: string | null; on: boolean; connections: number; reach: Reach }

export function readConfig(text: string): { address: string | null; metrics: string | null } {
  return { address: /^\s*-?\s*hostname:\s*([\w.-]+)/m.exec(text)?.[1] ?? null, metrics: /^metrics:\s*([\w.:]+)/m.exec(text)?.[1] ?? null };
}
/** Sin conexiones, reiniciarla solo sirve si hay internet y ya se le dio tiempo a volver sola. */
export function shouldRestart(s: { connections: number; missed: number; internet: boolean; upMs: number }): boolean {
  return s.connections === 0 && s.internet && s.missed >= 4 && s.upMs > 120_000;
}
const reachable = (host: string) => new Promise<boolean>((done) => { const c = connect({ host, port: 443, timeout: 4_000 }, () => { c.destroy(); done(true); }); c.on('error', () => done(false)); c.on('timeout', () => { c.destroy(); done(false); }); });
export const hasInternet = async () => (await reachable('1.1.1.1')) || reachable('www.google.com');

export function reachOf(status: number | null, code: string | undefined): Reach {
  if (status === 200) return 'OK';
  return status === 403 || /CERT|SIGNATURE|ISSUER|SELF_SIGNED/.test(code ?? '') ? 'FILTRADO' : 'NO';
}

export function createTunnel(o: { config: string; /** Dónde se anota el proceso. */ pidFile: string; log: (text: string) => void; tell: (text: string) => void }) {
  let child: ChildProcess | null = null, on = false, connections = 0, missed = 0, upAt = 0, tries = 0, timer: NodeJS.Timeout | null = null, address: string | null = null, metrics: string | null = null, reach: Reach = null, askedAt = 0, down = false;
  const run = () => {
    timer = null; if (!on || child) return;
    upAt = Date.now(); missed = 0; askedAt = 0;
    const c = (child = spawn(join(dirname(o.config), process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'), ['--config', o.config, '--loglevel', 'warn', 'tunnel', 'run'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }));
    if (c.pid) void writeFile(o.pidFile, String(c.pid)).catch(() => undefined);
    const ended = (why: string) => {
      if (child !== c) return;
      child = null; connections = 0; if (!on) return;
      if (Date.now() - upAt > 600_000) tries = 0;
      const s = Math.min(60, 2 ** ++tries); o.log(`la conexión de afuera se cerró (${why}); nuevo intento en ${s} s`); timer = setTimeout(run, s * 1000);
    };
    c.stdout?.on('data', (d: Buffer) => o.log(`[afuera] ${String(d).trim()}`)); c.stderr?.on('data', (d: Buffer) => o.log(`[afuera] ${String(d).trim()}`));
    c.on('error', (e) => ended(e.message)); c.on('exit', (code, signal) => ended(String(signal ?? code)));
  };
  return {
    state: (): TunnelState => ({ address, on, connections, reach }),
    async start() { ({ address, metrics } = readConfig(await readFile(o.config, 'utf8'))); if (on) return; on = true; tries = 0;
      // Si al vigilante lo cerraron de golpe, la conexión anterior quedó suelta.
      const old = Number(await readFile(o.pidFile, 'utf8').catch(() => '')); if (old && process.platform === 'win32') await new Promise<void>((ok) => execFile('taskkill', ['/PID', String(old), '/FI', 'IMAGENAME eq cloudflared.exe', '/F'], { windowsHide: true }, () => ok()));
      if (on) run(); },
    stop() { on = false; if (timer) clearTimeout(timer); timer = null; const c = child; child = null; connections = 0; reach = null; down = false; c?.kill(); },
    async look(internet: boolean) {
      if (!on || !child) return;
      connections = metrics ? await fetch(`http://${metrics}/ready`, { signal: AbortSignal.timeout(4_000) }).then(async (r) => ((await r.json()) as { readyConnections?: number }).readyConnections ?? 0).catch(() => 0) : 1;
      if (connections) { missed = 0; if (down) { down = false; o.tell('Volvió el acceso desde afuera'); } }
      else if (Date.now() - upAt > 30_000) {
        missed++; if (!down) { down = true; o.tell(internet ? 'Se cortó el acceso desde afuera' : 'Sin internet: no se puede entrar desde afuera'); }
        if (shouldRestart({ connections, missed, internet, upMs: Date.now() - upAt })) { o.log('la conexión de afuera no vuelve: se reinicia'); child.kill(); }
      }
      // Entrar por la dirección de verdad, como cualquiera. Cada 5 minutos.
      if (connections && address && Date.now() - askedAt > 300_000) { askedAt = Date.now(); reach = await fetch(`https://${address}/alive`, { signal: AbortSignal.timeout(10_000) }).then((r) => reachOf(r.status, undefined), (e: { cause?: { code?: string } }) => reachOf(null, e.cause?.code)); }
    },
  };
}
