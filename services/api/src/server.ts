import { mkdir } from 'node:fs/promises';
import { createRoutingProvider } from '@alas/routing';
import { cleanAccess } from './access.ts';
import { buildApp } from './app.ts';
import { migrate, openPg, openPglite } from './db.ts';
import { purgeOldPoints } from './process.ts';

const { DATABASE_URL, PORT = '4100', HOST = '127.0.0.1', GATEWAY_KEY, NODE_ENV } = process.env;
if (NODE_ENV === 'production' && !DATABASE_URL) throw new Error('En producción hace falta DATABASE_URL (PostgreSQL).');
if (!DATABASE_URL) await mkdir('.data', { recursive: true });
const { VALHALLA_URL, OSRM_URL } = process.env;
const routing = createRoutingProvider(VALHALLA_URL ? { engine: 'VALHALLA', baseUrl: VALHALLA_URL } : OSRM_URL ? { engine: 'OSRM', baseUrl: OSRM_URL } : null);
const db = DATABASE_URL ? await openPg(DATABASE_URL) : await openPglite(process.env.DATA_DIR ?? '.data/pg');
const applied = await migrate(db);
const { app, ctx, push, processDirty, evaluateAlerts } = await buildApp({ db, gatewayKey: GATEWAY_KEY || null, routing, logger: true });
if (applied.length) app.log.info({ applied }, 'migraciones aplicadas');

/** Repite sin solaparse: la próxima vuelta empieza cuando terminó la anterior. */
const loop = (name: string, ms: number, fn: () => Promise<unknown>) => { let t: NodeJS.Timeout, off = false; const go = async () => { try { await fn(); } catch (e) { app.log.error(e, name); } if (!off) t = setTimeout(go, ms); }; t = setTimeout(go, ms); return () => { off = true; clearTimeout(t); }; };
const stops = [loop('procesar', 2_000, processDirty), loop('alertas', 60_000, evaluateAlerts), loop('notificaciones', 5_000, push.dispatch), loop('limpieza', 3600_000, async () => { await push.clean(); await cleanAccess(ctx); }), loop('retención', 6 * 3600_000, () => purgeOldPoints(ctx))];
await app.listen({ port: Number(PORT), host: HOST });
for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, async () => { stops.forEach((f) => f()); await app.close(); await db.close(); process.exit(0); });
