import { timingSafeEqual } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { z, ZodError } from 'zod';
import { computeLine, SettlementError } from '@alas/core/settlement';
import { unconfiguredProvider } from '@alas/routing';
import type { RoutingProvider } from '@alas/routing';
import { authenticate, login, logout, preview } from './auth.ts';
import type { Me } from './auth.ts';
import { audit, DEFAULT_SETTINGS, loadSettings } from './context.ts';
import type { Ctx } from './context.ts';
import { accountRoutes } from './account.ts';
import { releaseRoutes } from './releases.ts';
import { maintenanceRoutes } from './maintenance.ts';
import type { Progress } from './demo.ts';
import { fleetRoutes } from './fleet.ts';
import { crudRoutes, currency, date, page } from './crud.ts';
import { toApi } from './db.ts';
import type { Db } from './db.ts';
import { ApiError, bad, conflict, notFound } from './errors.ts';
import { evaluateAlerts, processDirty } from './process.ts';
import { odo, uuid } from './schemas.ts';
import * as R from './reports.ts';
import * as S from './settlements.ts';
import { liveRoads, liveTrails } from './trails.ts';
import * as F from './field.ts';
import { AccessQuery, AuditQuery, listAccess, listAudit } from './access.ts';
import * as M from './messages.ts';
import { dailyFor, DailyQuery } from './daily.ts';
import { createPush, Endpoint, Subscription } from './push.ts';
import type { PushSend } from './push.ts';
import { DETAIL_DIR, DETAIL_ZOOM, detailTiles, inParaguay } from './detail.ts';
import type { DetailSource } from './detail.ts';
import { GEO_FILE, geoLoader } from './geo.ts';
import { roadService } from './roads.ts';
import { ONCE, onceHooks } from './once.ts';
import { handleSync } from './sync.ts';
import { ingestTraccar } from './telematics.ts';
import { upkeepRoutes } from './upkeep.ts';
import type { UpkeepOptions } from './upkeep.ts';
import { webRoutes } from './web.ts';
import * as T from './trips.ts';

declare module 'fastify' {
  interface FastifyRequest { me: Me }
  interface FastifyContextConfig { roles?: string[]; public?: boolean }
}
export interface AppOptions { db: Db; roadsFile?: string; /** Segundos entre dos recálculos de un viaje en curso. */ recalcS?: number; now?: () => Date; routing?: RoutingProvider; gatewayKey?: string | null; logger?: boolean; loginLimit?: number; geoFile?: string; /** Casas y negocios que se suman al mapa: dónde se guardan y de dónde salen. */ detailDir?: string; detailSource?: DetailSource; /** Otras direcciones desde las que se abre el panel, como la de Vercel. */ webOrigins?: string[]; /** Dónde se guardan los APK. */ appDir?: string; /** Cargar la demostración y borrar datos desde Ajustes. */ demoTools?: boolean; /** Para pruebas: reemplaza la entrega de notificaciones. */ pushSend?: PushSend; /** Carpeta del panel ya compilado, para servirlo desde acá. */ webDir?: string | undefined; upkeep?: UpkeepOptions; }

export async function buildApp(o: AppOptions) {
  // Un recorrido de 500 puntos pesa ~200 KB. Detrás de un proxy, la IP real llega por X-Forwarded-For solo desde la propia máquina.
  const app = Fastify({ logger: o.logger ? { redact: ['req.headers.authorization', 'req.headers["x-gateway-key"]'] } : false, bodyLimit: 1024 * 1024, trustProxy: 'loopback' });
  const roads = roadService(o.roadsFile), geo = geoLoader(o.geoFile ?? GEO_FILE), detail = detailTiles(o.detailDir ?? DETAIL_DIR, o.detailSource, undefined, (e) => app.log.error(e, 'detalle del mapa'));
  /** Paneles mirando el mapa. Los avisos de un cuarto de segundo se juntan: una consulta para todos. Con proveedor, el panel recibe solo sus camiones. */
  const panels = new Map<ServerResponse, string | undefined>(), moved = new Set<string>(); let timer: NodeJS.Timeout | null = null;
  /** Los camiones con la ciudad de su última posición. */
  const live = async (ids?: string[], providerId?: string) => { const index = await geo(), trucks: any[] = await T.liveTrucks(ctx, ids, providerId), on = await liveRoads(ctx, trucks); return trucks.map((t) => ({ ...t, ...(on.has(t.truckId) ? { road: on.get(t.truckId) } : {}), city: t.lat === null || t.lon === null ? null : index?.cityAt(t.lat, t.lon) ?? null })); };
  const publish = async () => {
    const ids = [...moved]; moved.clear();
    try {
      const rows = (await live(ids)).map((t: any) => ({ providerId: t.demo ? null : (t.providerId as string), text: `event: truck\ndata: ${JSON.stringify(t)}\n\n` })), all = rows.map((t) => t.text).join('');
      for (const [p, scope] of panels) { const text = scope ? rows.filter((t) => t.providerId === scope).map((t) => t.text).join('') : all; if (text) p.write(text); }
    } catch (e) { app.log.error(e); }
    timer = moved.size && panels.size ? setTimeout(publish, 250) : null;
  };
  const emitTruck = (id: string) => { if (!panels.size) return; moved.add(id); timer ??= setTimeout(publish, 250); };
  const ctx: Ctx = { db: o.db, now: o.now ?? (() => new Date()), routing: o.routing ?? unconfiguredProvider, gatewayKey: o.gatewayKey ?? null, emitTruck, streets: roads.match };
  const push = createPush(ctx, { send: o.pushSend, onError: (e) => app.log.error(e, 'notificación'), ...(o.pushSend ? { retryMs: 1 } : {}) });
  app.addHook('onClose', async () => { if (timer) clearTimeout(timer); await roads.close(); });
  // Los mapas abiertos no se cierran solos: sin esto, apagar el servidor quedaría esperando.
  app.addHook('preClose', async () => { for (const p of panels.keys()) p.end(); });
  await app.register(helmet);
  // Sin cookies: la sesión va en una cabecera, y solo la puede mandar un panel de esta lista.
  if (o.webOrigins?.length) await app.register(cors, { origin: o.webOrigins, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], allowedHeaders: ['authorization', 'content-type', ONCE], exposedHeaders: ['content-disposition', 'date'], maxAge: 7200 });
  await app.register(rateLimit, { global: false });
  // El túnel pasa los pedidos sin cuerpo como "en trozos" y sin tipo: vacío es lo mismo que nada. Con algo adentro, no se acepta.
  app.addContentTypeParser('*', (_rq, body, done) => {
    let full = false;
    body.on('data', () => { full = true; }); body.on('error', (e: Error) => done(e));
    body.on('end', () => (full ? done(new ApiError(415, 'TIPO_INVALIDO', 'Ese tipo de dato no se acepta.')) : done(null, undefined)));
  });

  app.setErrorHandler((e: any, rq, rp) => {
    const send = (status: number, code: string, message: string) => rp.code(status).send({ error: { code, message } });
    if (e instanceof ApiError) return send(e.status, e.code, e.message);
    if (e instanceof SettlementError) return send(e.code === 'TOTAL_NEGATIVO' ? 409 : 400, e.code, e.message);
    if (e instanceof ZodError) return send(400, 'DATO_INVALIDO', e.issues.map((i) => `${i.path.join('.') || 'pedido'}: ${i.message}`).join('; '));
    if (e.code === '23505') return send(409, 'DUPLICADO', 'Ya existe un registro con esos datos.');
    if (e.code === '23503') return send(409, 'REFERENCIA', 'Hace referencia a algo que no existe.');
    if (e.code === '23514') return send(400, 'DATO_INVALIDO', 'Un valor está fuera de lo permitido.');
    if (e.code === 'P0001') return send(409, 'REGLA', e.message);
    if (e.statusCode === 429) return send(429, 'DEMASIADOS_INTENTOS', 'Demasiados intentos. Esperá un minuto.');
    if (e.statusCode >= 400 && e.statusCode < 500) return send(e.statusCode, 'PEDIDO_INVALIDO', 'El pedido no es válido.');
    rq.log.error(e);
    return send(500, 'ERROR_INTERNO', 'Algo falló en el servidor. Probá de nuevo.');
  });
  app.setNotFoundHandler((_rq, rp) => rp.code(404).send({ error: { code: 'NO_ENCONTRADO', message: 'No existe.' } }));
  app.get('/alive', { config: { public: true } }, async () => ({ ok: true }));
  // Con /v1 la consultan la web y la app para su puntito; sin él, el vigilante. Sin base no hay servidor.
  for (const url of ['/health', '/v1/health']) app.get(url, { config: { public: true } }, async (_rq, rp) => { try { await o.db.query('select 1'); return { ok: true }; } catch { return rp.code(503).send({ error: { code: 'SIN_SERVIDOR', message: 'No disponible por el momento.' } }); } });

  if (o.webDir) webRoutes(app, o.webDir);
  let upkeep!: ReturnType<typeof upkeepRoutes>;
  let data = { busy: () => false };
  await app.register(async (r) => {
    r.addHook('onRequest', async (rq) => {
      const c = rq.routeOptions.config;
      if (c.public || rq.is404) return;
      rq.me = { ...(await authenticate(ctx.db, rq.headers.authorization, ctx.now())), ip: rq.ip };
      if (rq.me.previewBy && rq.method !== 'GET' && rq.method !== 'HEAD' && rq.routeOptions.url !== '/v1/auth/logout') throw new ApiError(403, 'SOLO_LECTURA', 'Vista previa: solo lectura.');
      // Una ruta sin roles declarados queda cerrada: olvidarse no abre nada.
      if (!c.roles?.includes(rq.me.role)) throw new ApiError(403, 'SIN_PERMISO', 'Tu usuario no tiene permiso para esto.');
    });
    onceHooks(r, ctx);
    const ALL = ['ADMIN', 'OPERADOR', 'FINANZAS', 'CONDUCTOR', 'PROVEEDOR'], P = ['PROVEEDOR'], AOP = ['ADMIN', 'OPERADOR', 'PROVEEDOR'], AOFP = ['ADMIN', 'OPERADOR', 'FINANZAS', 'PROVEEDOR'], AOF = ['ADMIN', 'OPERADOR', 'FINANZAS'], AO = ['ADMIN', 'OPERADOR'], AF = ['ADMIN', 'FINANZAS'], A = ['ADMIN'], C = ['CONDUCTOR'];
    const roles = (x: string[]) => ({ config: { roles: x } });
    const id = (p: unknown) => z.object({ id: uuid }).parse(p).id;
    const reason = z.object({ reason: z.string().trim().min(10, 'Contá el motivo (mínimo 10 caracteres)').max(1000) });

    r.post('/auth/login', { config: { public: true, rateLimit: { max: o.loginLimit ?? 10, timeWindow: '1 minute' } } }, async (rq) => {
      const b = z.object({ username: z.string().min(1).max(100), password: z.string().min(1).max(200), deviceId: z.string().max(200).nullish() }).parse(rq.body);
      return login(ctx.db, b.username, b.password, b.deviceId ?? null, ctx.now(), { ip: rq.ip, agent: rq.headers['user-agent'] });
    });
    r.post('/auth/logout', roles(ALL), async (rq) => { await logout(ctx.db, rq.headers.authorization!, ctx.now()); return { ok: true }; });
    r.get('/auth/me', roles(ALL), async (rq) => { const { ip, ...me } = rq.me; return { ...me, odometer: (await loadSettings(ctx.db)).validation.useOdometer }; });
    r.post('/users/:id/preview', roles(['ADMIN']), async (rq) => {
      const out = await preview(ctx.db, rq.me, id(rq.params), ctx.now(), { ip: rq.ip, agent: rq.headers['user-agent'] });
      if (out.user.id !== rq.me.id) await audit(ctx.db, rq.me, 'VER_COMO', 'users', out.user.id, null, null, rq.ip);
      return out;
    });
    r.post('/auth/privacy-accept', roles(ALL), async (rq) => {
      await ctx.db.query('update users set privacy_accepted_at = coalesce(privacy_accepted_at, $2) where id = $1', [rq.me.id, ctx.now()]);
      await audit(ctx.db, rq.me, 'ACEPTAR_PRIVACIDAD', 'users', rq.me.id, null, null, rq.ip);
      return { ok: true };
    });

    // ── Conductor
    r.get('/driver/bootstrap', roles(C), async (rq) => {
      const d = rq.me.driverId, settings = await loadSettings(ctx.db);
      if (!d) throw new ApiError(403, 'SIN_CONDUCTOR', 'Tu usuario no tiene un conductor asociado.');
      const q = ctx.db;
      const [driver] = await q.query('select x.id, x.full_name, x.provider_id, p.legal_name as provider_name from drivers x join providers p on p.id = x.provider_id where x.id = $1', [d]);
      // Elige entre todos los de su proveedor. El que suele llevar va primero; `inUse`: lo tiene otro conductor en este momento.
      const trucks = await q.query(`select k.id, k.plate, k.brand, k.model, k.vehicle_type, coalesce(k.size, case when k.vehicle_type in ('CAMIONETA','FURGON','CAMION_LIVIANO') then 'CHICO' else 'GRANDE' end) as size, k.odometer_ref_km::float8 as odometer_ref_km,
          a.driver_id is not distinct from $1 as mine, exists(select 1 from trips t where t.truck_id = k.id and t.status = 'EN_CURSO' and not t.demo and t.driver_id <> $1) as in_use
        from trucks k left join truck_assignments a on a.truck_id = k.id and a.valid_to is null where k.provider_id = $2 and k.status = 'ACTIVO' order by mine desc, coalesce(k.model, k.plate), k.plate`, [d, driver!.provider_id]);
      const places = await q.query('select id, name, kind, lat, lon, radius_m from places where active order by name');
      const planned = await T.listTrips(ctx, { driverId: d, status: 'PROGRAMADO', limit: 50, offset: 0 });
      const active = await T.listTrips(ctx, { driverId: d, status: 'EN_CURSO', limit: 1, offset: 0 });
      return { driver: toApi(driver!), trucks: trucks.map((x) => toApi(x)), places: places.map((x) => toApi(x)), plannedTrips: planned.items.map(F.forDriver), activeTrip: active.items[0] ? F.forDriver(active.items[0]) : null, config: settings.tracking, odometer: settings.validation.useOdometer };
    });
    r.get('/driver/trips', roles(C), async (rq) => { const p = page.parse(rq.query); if (!rq.me.driverId) return { items: [], nextCursor: null }; const out = await T.listTrips(ctx, { driverId: rq.me.driverId, limit: p.limit, offset: p.cursor }); return { ...out, items: out.items.map(F.forDriver) }; });
    r.post('/sync', roles(C), async (rq) => handleSync(ctx, rq.me, rq.body));

    // ── Operación
    r.get('/dashboard', roles(AOF), async () => dashboard(ctx));
    r.get('/live', roles(AOP), async (rq) => ({ items: await live(undefined, F.scopeOf(rq.me)) }));
    r.get('/live/tracks', roles(AOP), async (rq) => ({ items: await liveTrails(ctx, F.scopeOf(rq.me)) }));
    // Sin la base de lugares el mapa sigue andando: `ready` avisa que solo se buscan camiones y lugares propios.
    r.get('/geo/search', roles([...AOP, 'CONDUCTOR']), async (rq) => {
      const coord = (max: number) => z.coerce.number().min(-max).max(max).optional();
      const f = z.object({ q: z.string().trim().max(100), limit: z.coerce.number().int().min(1).max(20).default(8), lat: coord(90), lon: coord(180) }).parse(rq.query), index = await geo();
      return { ready: index !== null, items: index?.search(f.q, f.limit, f.lat !== undefined && f.lon !== undefined ? { lat: f.lat, lon: f.lon } : undefined) ?? [] };
    });
    // Trayecto sugerido. `ready: false` = falta la red de calles; `path: null` = no hay camino, y nunca se reemplaza por una recta.
    r.get('/geo/route', roles([...AOP, 'CONDUCTOR']), async (rq) => {
      const at = z.string().regex(/^-?\d{1,3}(\.\d+)?,-?\d{1,3}(\.\d+)?$/).transform((s) => { const [lat, lon] = s.split(',').map(Number) as [number, number]; return { lat, lon }; }).refine((p) => Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180);
      const f = z.object({ from: at, to: at, heading: z.coerce.number().min(0).max(360).optional() }).parse(rq.query), found = await roads.route(f.from, f.to, f.heading ?? null);
      return found.ready ? found : { ready: false, path: null };
    });
    // El mismo camino que ve la oficina, para el teléfono que lo está recorriendo. No guarda nada ni toca los km.
    r.post('/geo/match', roles([...AOP, 'CONDUCTOR']), async (rq) => {
      const f = z.object({ points: z.array(z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180), z.number().min(0).nullable()])).min(1).max(500) }).parse(rq.body);
      const found = await roads.match([f.points.map(([lat, lon, acc]) => ({ lat, lon, acc }))]);
      return found ? { ready: true, steps: found[0]!.map((s, i) => (i ? s.via : [s.at])) } : { ready: false, steps: [] };
    });
    r.get('/geo/near', roles([...AOP, 'CONDUCTOR']), async (rq) => { const p = z.object({ lat: z.coerce.number().min(-90).max(90), lon: z.coerce.number().min(-180).max(180) }).parse(rq.query); const index = await geo(); return { item: index?.nearest(p.lat, p.lon) ?? null, city: index?.cityAt(p.lat, p.lon) ?? null }; });
    r.get('/geo/pois', roles(AOP), async () => { const index = await geo(); return { ready: index !== null, items: index?.pois ?? {} }; });
    r.get('/live/stream', roles(AOP), (rq, rp) => {
      const scope = F.scopeOf(rq.me);
      rp.hijack();
      rp.raw.writeHead(200, { ...(rp.getHeaders() as Record<string, string>), 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      rp.raw.write(': conectado\n\n');
      const auth = rq.headers.authorization;
      // Cada 25 s mantiene viva la conexión y comprueba que la sesión siga vigente.
      const beat = setInterval(() => { authenticate(ctx.db, auth, ctx.now()).then(() => rp.raw.write(': ok\n\n'), () => rp.raw.end()); }, 25_000);
      const stop = () => { clearInterval(beat); panels.delete(rp.raw); };
      panels.set(rp.raw, scope); rp.raw.on('close', stop);
    });

    r.get('/trips', roles(AOFP), async (rq) => {
      const f = page.extend({ status: z.string().max(200).optional(), providerId: uuid.optional(), truckId: uuid.optional(), from: date.optional(), to: date.optional(), q: z.string().max(100).optional() }).parse(rq.query);
      const scope = F.scopeOf(rq.me);
      if (!scope) { const all = await T.listTrips(ctx, { ...f, offset: f.cursor }); return rq.me.role === 'FINANZAS' ? { ...all, items: all.items.map((t: any) => ({ ...t, startLat: null, startLon: null })) } : all; }
      const own = await T.listTrips(ctx, { ...f, real: true, providerId: scope, offset: f.cursor });
      return { ...own, items: own.items.map(F.forProvider) };
    });
    r.post('/trips', roles(AO), async (rq, rp) => {
      const b = z.object({ truckId: uuid, driverId: uuid, routeId: uuid.nullish(), originPlaceId: uuid.nullish(), destinationPlaceId: uuid.nullish(), originText: z.string().max(200).nullish(), destinationText: z.string().max(200).nullish(), scheduledFor: z.iso.datetime({ offset: true }) }).parse(rq.body);
      rp.code(201); return T.createTrip(ctx, rq.me, b);
    });
    // ── Viajes desde el mapa
    r.get('/trips/summary', roles(AOF), async () => ({ items: await ctx.db.query('select status, count(*)::int as count from trips group by status') }));
    r.get('/trips/upcoming', roles(AOP), async (rq) => F.upcoming(ctx, rq.me));
    r.get('/trips/start-options', roles(AOP), async (rq) => F.startOptions(ctx, rq.me, z.object({ deviceId: z.string().max(100).optional() }).parse(rq.query).deviceId ?? null));
    r.post('/trips/start', roles(AOP), async (rq, rp) => { const out = await F.startTrip(ctx, rq.me, F.StartBody.parse(rq.body)); rp.code(201); return out; });
    r.post('/trips/:id/take', roles(P), async (rq) => F.takeTrip(ctx, rq.me, id(rq.params), z.object({ deviceId: z.string().trim().min(8).max(100) }).parse(rq.body).deviceId));
    r.post('/trips/:id/points', roles(AOP), async (rq) => F.addPoints(ctx, rq.me, id(rq.params), F.PointsBody.parse(rq.body)));
    r.post('/trips/:id/finish', roles(AOP), async (rq) => F.finishTrip(ctx, rq.me, id(rq.params), F.FinishBody.parse(rq.body)));

    r.get('/trips/:id', roles(AOFP), async (rq) => {
      await F.assertVisible(ctx, rq.me, id(rq.params));
      const t = await T.getTrip(ctx, id(rq.params));
      if (rq.me.role === 'PROVEEDOR') return F.forProvider(t);
      // Finanzas ve importes y km, no dónde estuvo el conductor.
      return rq.me.role === 'FINANZAS' ? T.withoutLocations(t) : t;
    });
    r.get('/trips/:id/cities', roles(AOP), async (rq) => {
      await F.assertVisible(ctx, rq.me, id(rq.params));
      const index = await geo(), { distanceM, items } = R.citiesOf(await T.getTrack(ctx, id(rq.params)), index);
      return { ready: index !== null, distanceM, items: items.map((c) => ({ ...c, at: new Date(c.at).toISOString() })) };
    });
    r.get('/trips/:id/track', roles(AOP), async (rq) => { await F.assertVisible(ctx, rq.me, id(rq.params)); return T.getTrack(ctx, id(rq.params)); });
    r.post('/trips/:id/adjust-km', roles(A), async (rq) => { const b = reason.extend({ correctedM: z.int().min(0).max(10_000_000) }).parse(rq.body); return T.adjustKm(ctx, rq.me, id(rq.params), b.correctedM, b.reason); });
    r.post('/trips/:id/approve', roles(A), async (rq) => T.approveTrip(ctx, rq.me, id(rq.params)));
    r.post('/trips/:id/void', roles(AO), async (rq) => T.voidTrip(ctx, rq.me, id(rq.params), reason.parse(rq.body).reason));
    r.delete('/trips/:id', roles(A), async (rq) => T.deleteTrip(ctx, rq.me, id(rq.params)));
    r.post('/trips/:id/close', roles(AO), async (rq) => T.closeTrip(ctx, rq.me, id(rq.params), reason.extend({ finishedAt: z.iso.datetime({ offset: true }), odometerEndKm: odo.nullable() }).parse(rq.body)));
    r.post('/trips/:id/notes', roles(AO), async (rq) => T.noteOn(ctx, rq.me, 'trips', id(rq.params), 'operator_notes', z.object({ operatorNotes: z.string().max(2000).nullable() }).parse(rq.body).operatorNotes));
    r.post('/stops/:id/notes', roles(AO), async (rq) => T.noteOn(ctx, rq.me, 'stops', id(rq.params), 'operator_note', z.object({ operatorNote: z.string().max(2000).nullable() }).parse(rq.body).operatorNote));
    r.post('/trips/:id/extras', roles(AF), async (rq) => { const t = await T.addExtra(ctx, rq.me, id(rq.params), z.object({ kind: z.enum(['VIATICO', 'PEAJE', 'AJUSTE']), amountMinor: z.string().regex(/^-?\d{1,15}$/), currency, reason: z.string().trim().min(5).max(500) }).parse(rq.body)); return rq.me.role === 'FINANZAS' ? T.withoutLocations(t) : t; });
    crudRoutes(r as any, ctx);
    fleetRoutes(r as any, ctx);
    accountRoutes(r, ctx);
    releaseRoutes(r, ctx, o.appDir);
    upkeep = upkeepRoutes(r, ctx, push, o.upkeep ?? {});
    data = maintenanceRoutes(r, ctx, o.demoTools ?? false);

    // ── Pagos (settlements)
    const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
    r.get('/settlements', roles(AF), async (rq) => { const f = page.extend({ status: z.string().max(20).optional(), providerId: uuid.optional(), paidIn: month.optional() }).parse(rq.query); return S.listSettlements(ctx.db, { ...f, offset: f.cursor }); });
    r.get('/settlements/summary', roles(AF), async (rq) => S.settlementSummary(ctx.db, z.object({ month }).parse(rq.query).month));
    r.get('/settlements/:id', roles(AF), async (rq) => S.getSettlement(ctx.db, id(rq.params)));
    r.post('/settlements', roles(AF), async (rq, rp) => {
      const b = z.object({ providerId: uuid, from: date, to: date, currency }).parse(rq.body);
      if (b.to < b.from) throw bad('PERIODO', 'La fecha final es anterior a la inicial.');
      rp.code(201); return S.createSettlement(ctx, rq.me, b);
    });
    r.post('/settlements/:id/approve', roles(A), async (rq) => S.approveSettlement(ctx, rq.me, id(rq.params)));
    r.post('/settlements/:id/pay', roles(AF), async (rq) => S.paySettlement(ctx, rq.me, id(rq.params), z.object({ paidOn: date, method: z.string().trim().min(1).max(60), reference: z.string().trim().min(1).max(120) }).parse(rq.body)));
    r.post('/settlements/:id/void', roles(A), async (rq) => S.voidSettlement(ctx, rq.me, id(rq.params), reason.parse(rq.body).reason));
    for (const [ext, fn, mime] of [['xlsx', S.exportXlsx, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], ['pdf', S.exportPdf, 'application/pdf']] as const)
      r.get(`/settlements/:id/export.${ext}`, roles(AF), async (rq, rp) => {
        const f = await fn(ctx.db, id(rq.params));
        await audit(ctx.db, rq.me, 'EXPORTAR', 'settlements', id(rq.params), null, { formato: ext }, rq.ip);
        return rp.header('content-type', mime).header('content-disposition', `attachment; filename="${f.name}"`).send(f.data);
      });
    // ── Reportes de viajes terminados
    r.get('/reports/daily', roles(AOFP), async (rq) => dailyFor(ctx, rq.me, DailyQuery.parse(rq.query).day));
    r.get('/reports/trips', roles(AOFP), async (rq) => R.tripReport(ctx, rq.me, R.ReportQuery.parse(rq.query)));
    const file = (rp: any, f: { name: string; data: Buffer }) => rp.header('content-type', 'application/pdf').header('content-disposition', `attachment; filename="${f.name}"`).send(f.data);
    // Sacar uno lo deja guardado, con aviso a la oficina. Trae las fotos de los mapas.
    r.post('/reports/made', { config: { roles: AOFP, rateLimit: { max: 60, timeWindow: '1 minute' } }, bodyLimit: 24 * 1024 * 1024 }, async (rq, rp) => {
      const b = R.MakeBody.parse(rq.body), f = await R.makeReport(ctx, rq.me, b, await geo());
      await audit(ctx.db, rq.me, 'EXPORTAR', 'trip_reports', f.id, null, { code: f.code, viajes: new Set(b.tripIds).size, repetidos: f.repeated, formato: b.format }, rq.ip);
      push.dispatch().catch((e) => app.log.error(e));
      return file(rp, f);
    });
    r.get('/reports/made', roles(AOFP), async (rq) => R.listMade(ctx, rq.me, R.MadeQuery.parse(rq.query)));
    r.get('/reports/made/:id', roles(AOFP), async (rq) => R.getMade(ctx, rq.me, id(rq.params)));
    r.post('/reports/made/:id/pdf', roles(AOFP), async (rq, rp) => {
      const f = await R.openMade(ctx, rq.me, id(rq.params));
      await audit(ctx.db, rq.me, 'VOLVER_A_DESCARGAR', 'trip_reports', id(rq.params), null, { code: f.code }, rq.ip);
      push.dispatch().catch((e) => app.log.error(e));
      return file(rp, f);
    });
    r.get('/reports/monthly', roles(AF), async (rq) => S.monthlyReport(ctx.db, z.object({ month }).parse(rq.query).month));

    // ── Alertas, ajustes, auditoría
    r.get('/alerts', roles(AO), async (rq) => {
      const f = page.extend({ open: z.enum(['true', 'false']).optional(), q: z.string().trim().max(100).optional(), kind: z.string().max(40).optional(), providerId: uuid.optional(), truckId: uuid.optional(), from: date.optional(), to: date.optional() }).parse(rq.query);
      const rows = await ctx.db.query(`select a.*, t.code as trip_code, k.plate, k.model as truck_name, p.legal_name as provider_name, u.full_name as resolved_by_name from alerts a left join trips t on t.id = a.trip_id left join trucks k on k.id = a.truck_id left join providers p on p.id = a.provider_id left join users u on u.id = a.resolved_by
        where ($1::text is null or (a.resolved_at is null) = ($1 = 'true')) and ($2::text is null or a.kind = $2) and ($3::uuid is null or a.provider_id = $3) and ($4::uuid is null or a.truck_id = $4)
          and ($5::date is null or (a.created_at at time zone 'America/Asuncion')::date >= $5) and ($6::date is null or (a.created_at at time zone 'America/Asuncion')::date <= $6)
          and ($9::text is null or concat_ws(' ', k.plate, k.model, p.legal_name, t.code, a.detail) ilike '%' || $9 || '%') order by a.created_at desc, a.id limit $7 offset $8`,
        [f.open ?? null, f.kind ?? null, f.providerId ?? null, f.truckId ?? null, f.from ?? null, f.to ?? null, f.limit + 1, f.cursor, f.q ? f.q.replace(/[\\%_]/g, '\\$&') : null]);
      return { items: rows.slice(0, f.limit).map(({ dedupe_key, ...x }) => toApi(x)), nextCursor: rows.length > f.limit ? String(f.cursor + f.limit) : null };
    });
    // ── Mensajes y actividad
    r.get('/activity', roles(AO), async (rq) => M.listActivity(ctx, M.ActivityQuery.parse(rq.query)));
    r.get('/chats', roles(AOP), async (rq) => M.listChats(ctx, rq.me));
    r.get('/chats/:id/messages', roles(AOP), async (rq) => M.listMessages(ctx, rq.me, id(rq.params), M.ThreadQuery.parse(rq.query)));
    r.post('/chats/:id/messages', { config: { roles: AOP, rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (rq, rp) => { const out = await M.sendMessage(ctx, rq.me, id(rq.params), M.MessageBody.parse(rq.body)); push.dispatch().catch((e) => app.log.error(e)); rp.code(201); return out; });
    r.post('/chats/:id/read', roles(AOP), async (rq) => M.markRead(ctx, rq.me, id(rq.params), z.object({ seq: z.int().min(0) }).parse(rq.body).seq));
    // ── Notificaciones al teléfono
    const slow = { config: { roles: AOP, rateLimit: { max: 30, timeWindow: '1 minute' } } };
    r.get('/push/key', roles(AOP), async () => ({ publicKey: await push.publicKey() }));
    r.post('/push/subscribe', slow, async (rq) => push.subscribe(rq.me, rq.headers.authorization!, Subscription.parse(rq.body)));
    r.post('/push/unsubscribe', slow, async (rq) => push.unsubscribe(rq.me, Endpoint.parse(rq.body).endpoint));
    r.post('/alerts/:id/resolve', roles(AO), async (rq) => {
      const b = z.object({ resolution: z.string().trim().min(3).max(1000) }).parse(rq.body);
      const [x] = await ctx.db.query('update alerts set resolved_at = $2, resolved_by = $3, resolution = $4 where id = $1 and resolved_at is null returning id', [id(rq.params), ctx.now(), rq.me.id, b.resolution]);
      if (!x) throw conflict('YA_RESUELTA', 'La alerta no existe o ya estaba resuelta.');
      await audit(ctx.db, rq.me, 'RESOLVER_ALERTA', 'alerts', x.id, null, b, rq.ip);
      return { ok: true };
    });
    // Datos abiertos, los mismos para todos: el mapa los pide sin sesión, antes de ingresar.
    r.get('/mapa/detalle/:z/:x/:y', { config: { public: true, rateLimit: { max: 900, timeWindow: '1 minute' } } }, async (rq, rp) => {
      const n = z.coerce.number().int().min(0).max(2 ** DETAIL_ZOOM), t = z.object({ z: n, x: n, y: n }).parse(rq.params), tile = inParaguay(t.z, t.x, t.y) ? await detail(t.z, t.x, t.y) : null;
      rp.header('access-control-allow-origin', '*').header('cross-origin-resource-policy', 'cross-origin').header('cache-control', tile ? 'public, max-age=604800' : 'public, max-age=300');
      return tile?.length ? rp.type('application/vnd.mapbox-vector-tile').header('content-encoding', 'gzip').send(tile) : rp.code(204).send();
    });
    // Se arma solo con la clave de la empresa: sin ella no hay vista satelital.
    r.get('/mapa', roles(ALL), async () => {
      const { satelliteToken: key } = (await loadSettings(ctx.db)).map;
      return { satellite: key ? { tiles: `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${encodeURIComponent(key)}`, maxzoom: 19, attribution: 'Powered by <a href="https://www.esri.com">Esri</a> · Esri, Vantor, Earthstar Geographics, GIS User Community' } : null };
    });
    r.get('/settings', roles(AO), async () => loadSettings(ctx.db));
    r.put('/settings/:key', roles(A), async (rq) => {
      const { key } = z.object({ key: z.enum(['tracking', 'validation', 'alerts', 'map', 'retention']) }).parse(rq.params), all = await loadSettings(ctx.db);
      const pos = z.number().positive().max(1_000_000), shape: Record<string, z.ZodType> = key === 'map' ? { styleUrl: z.url({ protocol: /^https?$/ }).nullable(), satelliteToken: z.string().trim().min(20).max(2000).regex(/^[\w.~-]+$/).nullable() } : key === 'retention' ? { gpsDays: z.int().min(30).max(36_500).nullable() }
        : Object.fromEntries(Object.keys(DEFAULT_SETTINGS[key]).map((k) => [k, k === 'minCoverage' ? z.number().min(0).max(1) : k === 'useOdometer' ? z.boolean() : k === 'dailyHour' ? z.int().min(0).max(23).nullable() : pos]));
      const value = z.strictObject(shape).partial().parse(rq.body), next: any = { ...all[key], ...value };
      if (key === 'tracking' && !(next.minStopS <= next.longStopS && next.longStopS <= next.alertStopS)) throw bad('PARAMETROS', 'Los tiempos de parada van de menor a mayor.');
      await ctx.db.tx(async (q) => {
        await q.query('insert into settings(key, value, updated_by, updated_at) values ($1,$2::jsonb,$3,$4) on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at', [key, JSON.stringify(next), rq.me.id, ctx.now()]);
        // Cambió con qué se miden los km: se mide de nuevo lo que todavía espera revisión.
        if (next.useOdometer !== all.validation.useOdometer && key === 'validation') await q.query(`update trips set dirty = true where status = 'EN_REVISION' and recognized_source is distinct from 'AJUSTE'`);
        await audit(q, rq.me, 'CAMBIAR_AJUSTES', 'settings', key, all[key], next, rq.ip);
      });
      return next;
    });
    r.get('/audit', roles(A), async (rq) => listAudit(ctx, AuditQuery.parse(rq.query)));
    r.get('/access', roles(A), async (rq) => listAccess(ctx, AccessQuery.parse(rq.query)));

    r.post('/telematics/traccar', { config: { public: true } }, async (rq) => {
      const k = Buffer.from(String(rq.headers['x-gateway-key'] ?? '')), w = Buffer.from(ctx.gatewayKey ?? '');
      if (!w.length || k.length !== w.length || !timingSafeEqual(k, w)) throw new ApiError(401, 'GATEWAY', 'Clave de gateway inválida.');
      return ingestTraccar(ctx, rq.body);
    });
  }, { prefix: '/v1' });
  // Mientras se carga la demo, el reloj de esos viajes es otro: los procesa quien los carga.
  const idle = <T>(fn: () => Promise<T>) => async () => (data.busy() ? undefined : fn()), progress: Progress = new Map();
  return { app, ctx, push, upkeep, processDirty: idle(() => processDirty(ctx, 50, o.recalcS)), evaluateAlerts: idle(() => evaluateAlerts(ctx)), moveDemo: idle(async () => (await import('./demo.ts')).moveDemo(ctx, progress)) };
}

async function dashboard(ctx: Ctx) {
  const now = ctx.now(), { alerts } = await loadSettings(ctx.db), live = await T.liveTrucks(ctx);
  const on = live.filter((l: any) => l.tripId);
  const month = `date_trunc('month', $1::timestamptz at time zone 'America/Asuncion') = date_trunc('month', started_at at time zone 'America/Asuncion')`;
  const [t] = await ctx.db.query(`select count(*) filter (where finished_at is not null)::int as fin, coalesce(sum(gps_m),0)::float8 as dist, count(distinct provider_id)::int as prov from trips where not demo and status not in ('PROGRAMADO','ANULADO') and ${month}`, [now]);
  const [x] = await ctx.db.query(`select (select count(*)::int from trips where status = 'EN_CURSO') as curso, (select count(*)::int from alerts where resolved_at is null) as alertas,
    (select count(*)::int from stops s join trips t on t.id = s.trip_id where t.status = 'EN_CURSO' and s.ended_at is null and s.kind in ('PROLONGADA','POSIBLE_INCIDENCIA')) as largas`);
  // Estimado = km ya reconocidos × tarifa vigente (o precio fijo) + adicionales, de viajes sin liquidar. Los que están en revisión no suman.
  const est = { PYG: 0n, USD: 0n }; let withoutTariff = 0;
  const pend = await ctx.db.query(`select t.truck_id, t.provider_id, t.route_id, t.started_at, t.recognized_m from trips t where not t.demo and t.status in ('FINALIZADO','APROBADO') and not exists (select 1 from settlement_items i where i.trip_id = t.id and not i.voided)`);
  const tariffOf = await T.tariffBook(ctx.db, pend as any[]);
  for (const p of pend) {
    const r = tariffOf(p as any);
    if ('error' in r) withoutTariff++; else if (r.tariff.pricePerKm == null || p.recognized_m != null) est[r.tariff.currency] += computeLine({ recognizedM: p.recognized_m, pricePerKm: r.tariff.pricePerKm, fixedMinor: r.tariff.fixedMinor, currency: r.tariff.currency, extras: [] }).totalMinor;
  }
  for (const e of await ctx.db.query(`select e.currency, sum(e.amount_minor)::text as v from settlement_extras e join trips t on t.id = e.trip_id where e.settlement_item_id is null and t.status in ('FINALIZADO','APROBADO') group by e.currency`)) est[e.currency as 'PYG'] += BigInt(e.v);
  return {
    activeTrucks: on.length, tripsInProgress: x!.curso, stoppedTrucks: on.filter((l: any) => l.stopped).length, longStops: x!.largas, tripsFinished: t!.fin, distanceM: t!.dist, activeProviders: t!.prov,
    estimatedMinor: { PYG: est.PYG.toString(), USD: est.USD.toString() }, tripsWithoutTariff: withoutTariff, openAlerts: x!.alertas,
    pendingSync: on.filter((l: any) => l.linkState !== 'EN_LINEA').length, generatedAt: now.toISOString(), offlineAfterMin: alerts.offlineMin,
  };
}
export { notFound };
