import { access, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRoutingProvider } from '@alas/routing';
import { cleanAccess } from './access.ts';
import { cleanOnce } from './once.ts';
import { dropLogs, systemProbe, trimJournal } from './agent.ts';
import { hashPassword } from './auth.ts';
import { buildApp } from './app.ts';
import { databaseUrl, migrate, openPg, openPglite } from './db.ts';
import { purgeOldPoints } from './process.ts';
import { RESTART_CODE } from './upkeep.ts';

const DATABASE_URL = databaseUrl();
const { PORT = '4100', HOST = '127.0.0.1', GATEWAY_KEY, NODE_ENV } = process.env;
if (NODE_ENV === 'production' && !DATABASE_URL) throw new Error('En producción hace falta DATABASE_URL (PostgreSQL).');
if (!DATABASE_URL) await mkdir('.data', { recursive: true });
const { VALHALLA_URL, OSRM_URL } = process.env;
const routing = createRoutingProvider(VALHALLA_URL ? { engine: 'VALHALLA', baseUrl: VALHALLA_URL } : OSRM_URL ? { engine: 'OSRM', baseUrl: OSRM_URL } : null);
const db = DATABASE_URL ? await openPg(DATABASE_URL) : await openPglite(process.env.DATA_DIR ?? '.data/pg');
const applied = await migrate(db);
// En un servidor sin consola, el primer administrador sale de las variables de entorno. Con algún usuario ya creado no hace nada.
const { ADMIN_USER, ADMIN_NAME, ADMIN_PASSWORD } = process.env;
if (ADMIN_USER && ADMIN_PASSWORD && !(await db.query('select 1 from users limit 1'))[0]) {
  if (ADMIN_PASSWORD.length < 10) throw new Error('ADMIN_PASSWORD: 10 caracteres o más.');
  await db.query(`insert into users(username, full_name, role, password_hash) values ($1,$2,'ADMIN',$3)`, [ADMIN_USER.trim().toLowerCase(), ADMIN_NAME?.trim() || 'Administrador', await hashPassword(ADMIN_PASSWORD)]);
}
const demoTools = process.env.DEMO_TOOLS === '1';
const webOrigins = (process.env.WEB_ORIGINS ?? '').split(',').map((x) => x.trim()).filter(Boolean);
for (const x of webOrigins) if (!URL.canParse(x) || new URL(x).origin !== x) throw new Error(`WEB_ORIGINS: "${x}" no es una dirección. Ejemplo: https://alasfleet.vercel.app`);
/** Lo levantó keep.ts: puede reiniciarse porque hay quien lo vuelva a encender. */
const kept = process.env.ALAS_KEEP === '1' && !!process.send, { ALAS_DOWN_FROM } = process.env;
const web = resolve(process.env.WEB_DIR || '../../apps/web/dist'), webDir = await access(web).then(() => web, () => undefined);
const dir = process.env.KEEP_DIR || '.data/servidor', journal = `${dir}/diario.jsonl`; let workAt = Date.now();
/** Supabase gratis: 500 MB. Con otro plan se cambia DB_MAX_MB. */
const dbMax = (Number(process.env.DB_MAX_MB) || (/\.supabase\.(co|com)[:/]/.test(DATABASE_URL ?? '') ? 500 : 0)) * 1024 ** 2 || null;
await trimJournal(journal);
const { app, ctx, push, upkeep, processDirty, evaluateAlerts, moveDemo } = await buildApp({ db, recalcS: 20, demoTools, webOrigins, gatewayKey: GATEWAY_KEY || null, routing, logger: true, webDir, upkeep: { restart: kept ? () => void close(RESTART_CODE) : undefined, downFrom: ALAS_DOWN_FROM ? new Date(ALAS_DOWN_FROM) : null, probe: systemProbe(db, () => workAt, dbMax, process.env.DB_HOME || null), journal, freeSpace: () => dropLogs(dir) } });
if (applied.length) app.log.info({ applied }, 'migraciones aplicadas');

/** Repite sin solaparse: la próxima vuelta empieza cuando terminó la anterior. */
const loop = (name: string, ms: number, fn: () => Promise<unknown>) => { let t: NodeJS.Timeout, off = false; const go = async () => { try { await fn(); } catch (e) { app.log.error(e, name); } if (!off) t = setTimeout(go, ms); }; t = setTimeout(go, ms); return () => { off = true; clearTimeout(t); }; };
const stops = [loop('procesar', 2_000, async () => { await processDirty(); workAt = Date.now(); }), loop('revisión', Number(process.env.KEEP_LOOK_MS ?? 60_000), () => upkeep.agent!.look()), loop('demo', 5_000, moveDemo), loop('alertas', 60_000, evaluateAlerts), loop('notificaciones', 5_000, push.dispatch), loop('limpieza', 3600_000, async () => { await push.clean(); await cleanAccess(ctx); await cleanOnce(ctx); }), loop('retención', 6 * 3600_000, () => purgeOldPoints(ctx))];
await app.listen({ port: Number(PORT), host: HOST });
let closing = false;
async function close(code: number) {
  if (closing) return;
  closing = true; stops.forEach((f) => f());
  // Si algo queda colgado, igual termina.
  setTimeout(() => process.exit(code), 10_000).unref();
  await app.close().catch(() => undefined); await db.close().catch(() => undefined); process.exit(code);
}
for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, () => void close(0));
if (kept) {
  process.on('message', (m: { stop?: boolean; windowsRestart?: boolean }) => { if (m.stop) void close(0); else if (m.windowsRestart !== undefined) upkeep.setWindowsRestart(m.windowsRestart); });
  // Sin el vigilante no quedaría nadie a cargo.
  process.on('disconnect', () => void close(0));
  process.send!({ ready: true });
  // Para el panel del Escritorio: qué versión de la app se puede descargar.
  const tellRelease = async () => { const [r] = await db.query('select max(version_code)::int as n from app_releases where active'); if (process.connected) process.send!({ release: r?.n ?? null }); };
  void tellRelease().catch(() => undefined); stops.push(loop('versión', 60_000, tellRelease));
}
upkeep.started(); void upkeep.agent!.look();
