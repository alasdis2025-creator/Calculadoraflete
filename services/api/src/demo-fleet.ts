// Demostración con los camiones de verdad: viajes de prueba marcados, que nunca llegan a pagos ni reportes.
// Solo usa camiones que todavía no hicieron ningún viaje real, para no pisar su última posición.
import { randomUUID } from 'node:crypto';
import type { GpsPoint } from '@alas/core/types';
import type { Me } from './auth.ts';
import { audit } from './context.ts';
import type { Ctx } from './context.ts';
import type { Q } from './db.ts';
import { pointAt, routeEnd, routeLength } from './demo.ts';
import type { Dest, Moving } from './demo.ts';
import { conflict } from './errors.ts';
import { handleSync } from './sync.ts';

const MIN = 60_000, HOUR = 60 * MIN, NAME: Record<Dest, string> = { cde: 'Ciudad del Este', ovi: 'Coronel Oviedo', enc: 'Encarnación' };
interface Plan { dest: Dest; /** Cuánto hace que salió. */ ago: number; done?: boolean; /** Km donde se detuvo y hace cuánto. */ stop?: { km: number; ago: number } }
const PLANS: Plan[] = [
  { dest: 'cde', ago: 100 * MIN }, { dest: 'enc', ago: 75 * MIN }, { dest: 'ovi', ago: 80 * MIN, stop: { km: 55, ago: 25 * MIN } },
  { dest: 'cde', ago: 50 * HOUR, done: true }, { dest: 'ovi', ago: 27 * HOUR, done: true },
];

export const isDemo = async (q: Q) => (await q.query('select 1 from trips where demo limit 1')).length > 0;

export async function startDemo(ctx: Ctx, me: Me) {
  const now = +ctx.now();
  const made = await ctx.db.tx(async (q) => {
    await q.query('select pg_advisory_xact_lock(7102)');
    if (await isDemo(q)) throw conflict('YA_CARGADA', 'La demostración ya está cargada.');
    const trucks = await q.query(`select k.id, k.plate, k.provider_id from trucks k join providers p on p.id = k.provider_id
      where k.status = 'ACTIVO' and p.active and not exists (select 1 from trips t where t.truck_id = k.id) order by row_number() over (partition by k.provider_id order by k.plate), k.plate limit $1`, [PLANS.length]);
    if (!trucks.length) throw conflict('SIN_CAMIONES', 'No hay camiones sin viajes para la demostración.');
    const out: { plan: Plan; m: Moving }[] = [];
    for (const [i, k] of trucks.entries()) {
      const plan = PLANS[i]!, tripId = randomUUID(), end = routeEnd(plan.dest), at = pointAt(plan.dest, 0, 1), started = new Date(now - plan.ago);
      const [d] = await q.query('insert into drivers(full_name, provider_id, demo) values ($1,$2,true) returning id', [`Conductor de prueba ${i + 1}`, k.provider_id]);
      await q.query(`insert into trips(id, code, status, provider_id, truck_id, driver_id, origin_text, destination_text, destination_lat, destination_lon, started_at, start_lat, start_lon, created_at, received_at, dirty, demo)
        values ($1,$2,'EN_CURSO',$3,$4,$5,'San Lorenzo',$6,$7,$8,$9,$10,$11,$9,$9,true,true)`, [tripId, `PRUEBA-${i + 1}`, k.provider_id, k.id, d!.id, NAME[plan.dest], end.lat, end.lon, started, at.lat, at.lon]);
      out.push({ plan, m: { tripId, truckId: k.id, driverId: d!.id, userId: me.id, dest: plan.dest, once: true, ...(plan.stop ? { still: true } : {}) } });
    }
    await q.query(`insert into settings(key, value, updated_by) values ('demo', $1::jsonb, $2) on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
      [JSON.stringify({ loadedAt: new Date(now).toISOString(), fleet: true, moving: out.filter((x) => !x.plan.done).map((x) => x.m) }), me.id]);
    await audit(q, me, 'CARGAR_DEMO', 'settings', 'datos', null, { camiones: trucks.map((k) => k.plate) });
    return out;
  });
  for (const { plan, m } of made) {
    const points = path(plan, m, now), who = demoDriver(m), batch = { deviceId: 'demo', sentAt: new Date(now).toISOString(), pendingAfter: 0, starts: [], events: [] };
    for (let i = 0; i < points.length; i += 500) await handleSync(ctx, who, { ...batch, batchId: randomUUID(), points: points.slice(i, i + 500), finishes: [] });
    if (plan.done) await handleSync(ctx, who, { ...batch, batchId: randomUUID(), points: [], finishes: [{ tripId: m.tripId, finishedAt: points.at(-1)!.deviceTime, odometerEndKm: null, notes: null, lastSeq: points.length }] });
    ctx.emitTruck(m.truckId);
  }
  return { trips: made.length };
}
export const demoDriver = (m: Moving): Me => ({ id: m.userId, username: 'demo', fullName: 'DEMO', role: 'CONDUCTOR', driverId: m.driverId, providerId: null, privacyAcceptedAt: null });

function path(plan: Plan, m: Moving, now: number): GpsPoint[] {
  const out: GpsPoint[] = [], every = 20, total = routeLength(plan.dest); let t = now - plan.ago, s = 0;
  while (t <= now && s < total) {
    const held = plan.stop && s >= plan.stop.km * 1000, kmh = held ? 0 : 62 + 10 * Math.sin(t / 400_000), p = pointAt(plan.dest, s, 1);
    out.push({ id: randomUUID(), tripId: m.tripId, truckId: m.truckId, seq: out.length + 1, lat: p.lat, lon: p.lon, deviceTime: new Date(t).toISOString(), accuracyM: 6, speedMps: kmh / 3.6, headingDeg: p.heading, altitudeM: 150, source: 'APP_ANDROID', batteryPct: 85, online: true, mocked: false });
    s += (kmh / 3.6) * every; t += every * 1000;
  }
  return out;
}

/** Saca solo lo marcado como prueba. Los camiones, proveedores y viajes reales no se tocan. */
export async function stopDemo(ctx: Ctx, me: Me) {
  const trucks = await ctx.db.tx(async (q) => {
    await q.query('select pg_advisory_xact_lock(7102)');
    const ids = (await q.query('select id, truck_id from trips where demo for update')), trips = ids.map((r) => r.id);
    for (const t of ['alerts', 'stops', 'trip_events', 'truck_live', 'gps_points']) await q.query(`delete from ${t} where trip_id = any($1::uuid[])`, [trips]);
    await q.query('update messages set trip_id = null where trip_id = any($1::uuid[])', [trips]);
    await q.query(`delete from sync_batches where device_id = 'demo'`);
    await q.query('delete from trips where demo'); await q.query('delete from drivers where demo'); await q.query(`delete from settings where key = 'demo'`);
    await audit(q, me, 'QUITAR_DEMO', 'settings', 'datos', { viajes: trips.length }, null);
    return ids.map((r) => r.truck_id as string);
  });
  for (const id of trucks) ctx.emitTruck(id);
  return { trips: trucks.length };
}
