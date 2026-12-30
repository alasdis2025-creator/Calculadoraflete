// Lo que encontró la revisión general: km inventados o perdidos, y lecturas de más a la base.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { GpsPoint } from '@alas/core/types';
import { onePhone } from '../src/points.ts';
import type { Packed } from '../src/points.ts';
import { processDirty, purgeOldPoints } from '../src/process.ts';
import { batch, drive, PASS, setup, start } from './helpers.ts';
import type { Env } from './helpers.ts';

let e: Env, tok = '';
const iso = (t: number) => new Date(t).toISOString();
const as = (method: string, url: string, body?: unknown) => e.call(null, method, url, body, { authorization: `Bearer ${tok}` });
const ok = async (method: string, url: string, body?: unknown) => { const r = await as(method, url, body); assert.ok(r.status < 300, `${method} ${url} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const web = (p: GpsPoint[]) => p.map(({ tripId, truckId, source, online, mocked, ...x }) => x);
const trip = (id: string) => e.ok('admin', 'GET', `/trips/${id}`);
const stored = async (id: string) => (await e.db.query('select count(*)::int as n from gps_points where trip_id = $1', [id]))[0]!.n as number;
const begin = async (deviceId: string) => (await ok('POST', '/trips/start', { deviceId, truckId: e.a.truck.id, driverId: e.a.driver.id, lat: -25.3, lon: -57.5 })).trip;

before(async () => {
  e = await setup(null, {}, false);
  await e.ok('admin', 'POST', '/users', { username: 'uno', fullName: 'Uno', role: 'PROVEEDOR', providerId: e.prov.id, password: PASS });
  tok = (await e.call(null, 'POST', '/auth/login', { username: 'uno', password: PASS })).body.token; await e.relogin();
});
after(() => e.close());

test('dos teléfonos con la app en el mismo camión y relojes corridos: los km son los de uno y queda para revisar', async () => {
  const s = start(e.a, e.clock.t, 1000), t0 = e.clock.t, one = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: t0, km: 30 });
  const two = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: t0 + 8_000, km: 20 });
  e.clock.t = t0 + 31 * 60_000;
  await e.ok('chofer', 'POST', '/sync', batch({ deviceId: 'tel-1', starts: [s], points: one }));
  await e.ok('chofer', 'POST', '/sync', batch({ deviceId: 'tel-2', points: two }));
  await e.ok('chofer', 'POST', '/sync', batch({ deviceId: 'tel-1', finishes: [{ tripId: s.id, finishedAt: iso(t0 + 30 * 60_000), odometerEndKm: null, notes: null, lastSeq: one.length }] }));
  await e.processDirty();
  const t = await trip(s.id);
  assert.ok(Math.abs(t.gpsM - 30_000) < 150, String(t.gpsM)); assert.equal(t.status, 'EN_REVISION'); assert.deepEqual(t.reviewReasons, ['DOS_TELEFONOS']); assert.equal(t.recognizedM, null);
  assert.equal(await stored(s.id), one.length + two.length, 'los puntos de los dos quedan guardados');
});

test('un teléfono sigue donde quedó el otro: se suman los dos tramos y no hay nada que revisar', async () => {
  e.advance(600);
  const s = start(e.a, e.clock.t, 1000), t0 = e.clock.t, all = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: t0, km: 30 });
  e.clock.t = t0 + 31 * 60_000;
  await e.ok('chofer', 'POST', '/sync', batch({ deviceId: 'tel-1', starts: [s], points: all.slice(0, 90) }));
  await e.ok('chofer', 'POST', '/sync', batch({ deviceId: 'tel-2', points: all.slice(90), finishes: [{ tripId: s.id, finishedAt: iso(t0 + 30 * 60_000), odometerEndKm: null, notes: null, lastSeq: all.length }] }));
  await e.processDirty();
  const t = await trip(s.id);
  assert.deepEqual([t.status, t.reviewReasons], ['FINALIZADO', []]); assert.ok(Math.abs(t.recognizedM - 30_000) < 150, String(t.recognizedM));
});

test('el segundo teléfono solo llena lo que el primero no tomó', () => {
  const p = (i: number, phone: number): Packed => [`${phone}-${i}`, i, 0, 0, i * 1000, null, null, null, 'APP_ANDROID', null, phone, 0];
  const a = [...Array(30)].map((_, i) => p(i * 10, 1)).concat([...Array(30)].map((_, i) => p(1000 + i * 10, 1))), b = [...Array(100)].map((_, i) => p(i * 10 + 5, 2));
  const r = onePhone([...a, ...b].sort((x, y) => x[4] - y[4]), 120), extra = r.rows.filter((x) => x[10] === 2);
  // El de más puntos manda (b); del otro queda solo lo que b no cubre.
  assert.ok(r.rows.filter((x) => x[10] === 1).every((x) => x[4] > 995_000 || x[4] < 5_000)); assert.equal(extra.length, 100); assert.ok(r.overlapS > 250);
  assert.equal(onePhone(a.map((x) => { const y = [...x] as Packed; y[10] = null; return y; }), 120).overlapS, 0, 'los de antes de anotar el teléfono son de uno solo');
});

test('la oficina cierra antes de tiempo: el teléfono no pierde puntos, se entera, y su cierre vale', async () => {
  e.advance(600);
  const t = await begin('telefono-a'), t0 = e.clock.t, pts = web(drive({ tripId: t.id, truckId: t.truckId, startMs: t0, km: 60 }));
  e.clock.t = t0 + 20 * 60_000;
  const first = await ok('POST', `/trips/${t.id}/points`, { deviceId: 'telefono-a', points: pts.slice(0, 120) });
  assert.deepEqual([first.status, first.following], ['EN_CURSO', true]);
  e.clock.t = t0 + 25 * 60_000;
  await e.ok('oper', 'POST', `/trips/${t.id}/close`, { finishedAt: iso(t0 + 20 * 60_000), odometerEndKm: null, reason: 'pensamos que ya llegó' });
  e.clock.t = t0 + 61 * 60_000;
  const late = await ok('POST', `/trips/${t.id}/points`, { deviceId: 'telefono-a', points: pts.slice(120) });
  assert.deepEqual([late.status, late.following], ['EN_REVISION', false]);console.log(await e.db.query("select min(seq), max(seq), count(*), max(device_time) from gps_points where trip_id=$1",[t.id]), iso(t0), iso(e.clock.t), pts.length, pts.at(-1)!.deviceTime); assert.equal(await stored(t.id), pts.length);
  await e.processDirty(); assert.ok(Math.abs((await trip(t.id)).gpsM - 20_000) < 200, 'sin el cierre del teléfono valen los km hasta donde dijo la oficina');
  const done = await ok('POST', `/trips/${t.id}/finish`, { deviceId: 'telefono-a', finishedAt: iso(t0 + 60 * 60_000) });
  assert.ok(Math.abs(done.gpsM - 60_000) < 200, String(done.gpsM)); assert.equal(done.status, 'FINALIZADO');
  assert.ok((await e.ok('admin', 'GET', `/audit?entity=trips&entityId=${t.id}`)).items.some((x: any) => x.action === 'CIERRE_TARDIO_DEL_TELEFONO'));
});

test('otro teléfono tomó el viaje: el de antes vuelve con señal y entrega lo que tenía', async () => {
  e.advance(600);
  const t = await begin('telefono-a'), t0 = e.clock.t, pts = web(drive({ tripId: t.id, truckId: t.truckId, startMs: t0, km: 30 }));
  await ok('POST', `/trips/${t.id}/points`, { deviceId: 'telefono-a', points: pts.slice(0, 30) });
  e.clock.t = t0 + 20 * 60_000;
  await ok('POST', `/trips/${t.id}/take`, { deviceId: 'telefono-b' });
  const back = await ok('POST', `/trips/${t.id}/points`, { deviceId: 'telefono-a', points: pts.slice(30, 120) });
  assert.deepEqual([back.status, back.following], ['EN_CURSO', false]); assert.equal(await stored(t.id), 120);
  assert.equal((await as('POST', `/trips/${t.id}/points`, { deviceId: 'telefono-c', points: [] })).status, 409);
  await e.ok('oper', 'POST', `/trips/${t.id}/void`, { reason: 'fin de la prueba' });
  assert.equal((await ok('POST', `/trips/${t.id}/points`, { deviceId: 'telefono-a', points: [] })).following, false, 'anulado: el teléfono lo suelta');
});

test('posición congelada y salto: no paga de menos sin que nadie mire', async () => {
  e.advance(600);
  const s = start(e.a, e.clock.t, 1000), t0 = e.clock.t, all = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: t0, km: 120 }), stuck = all.map((p, i) => (i > 200 && i < 380 ? { ...p, lat: all[200]!.lat, lon: all[200]!.lon } : p));
  e.clock.t = t0 + 121 * 60_000;
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: stuck.slice(0, 400) })); await e.ok('chofer', 'POST', '/sync', batch({ points: stuck.slice(400) }));
  await e.ok('chofer', 'POST', '/sync', batch({ finishes: [{ tripId: s.id, finishedAt: iso(t0 + 120 * 60_000), odometerEndKm: null, notes: null, lastSeq: all.length }] }));
  await e.processDirty();
  const t = await trip(s.id);
  assert.deepEqual([t.status, t.reviewReasons, t.recognizedM], ['EN_REVISION', ['SALTO_GPS'], null]); assert.ok(Number(t.coverage) > 0.9);
});

test('quedó abierto el viaje anterior: al anularlo o cerrarlo, el que sigue vuelve al mapa', async () => {
  for (const how of ['void', 'close']) {
    e.advance(3600);
    const s1 = start(e.a, e.clock.t, 1000); await e.ok('chofer', 'POST', '/sync', batch({ starts: [s1] }));
    e.advance(3600);
    const s2 = start(e.a, e.clock.t, 1000), pts = drive({ tripId: s2.id, truckId: e.a.truck.id, startMs: e.clock.t, km: 5 }); await e.ok('chofer', 'POST', '/sync', batch({ starts: [s2] }));
    e.advance(1200);
    if (how === 'void') await e.ok('oper', 'POST', `/trips/${s1.id}/void`, { reason: 'salida por error del chofer' }); else await e.ok('oper', 'POST', `/trips/${s1.id}/close`, { finishedAt: iso(e.clock.t), odometerEndKm: null, reason: 'se olvidó de finalizar' });
    await e.ok('chofer', 'POST', '/sync', batch({ points: pts })); await e.processDirty();
    const t = await trip(s2.id), l = (await e.ok('oper', 'GET', '/live')).items.find((i: any) => i.truckId === e.a.truck.id);
    assert.equal(t.conflictWith, null, how); assert.equal(l.tripId, s2.id, how); assert.deepEqual(t.reviewReasons, how === 'void' ? [] : ['VIAJE_SIMULTANEO']);
    await e.ok('oper', 'POST', `/trips/${s2.id}/void`, { reason: 'limpieza de la prueba' });
  }
});

test('el camión no cambia de proveedor en pleno viaje, y el chofer no recibe las notas de la oficina', async () => {
  e.advance(600);
  const t = await begin('telefono-a');
  const r = await e.call('admin', 'POST', `/trucks/${t.truckId}/assign`, { driverId: null, providerId: e.prov2.id }); assert.deepEqual([r.status, r.body.error.code], [409, 'CAMION_EN_VIAJE']);
  assert.equal((await e.call('admin', 'PATCH', `/trucks/${t.truckId}`, { providerId: e.prov2.id })).status, 409);
  await e.ok('oper', 'POST', `/trips/${t.id}/notes`, { operatorNotes: 'no pagar todavía' });
  assert.ok(!/no pagar|SIMULTANEO|DOS_TEL/.test(JSON.stringify([await e.ok('chofer', 'GET', '/driver/trips'), await e.ok('chofer', 'GET', '/driver/bootstrap')])));
  e.advance(60); await ok('POST', `/trips/${t.id}/finish`, { deviceId: 'telefono-a', finishedAt: iso(e.clock.t) });
  await e.ok('admin', 'POST', `/trucks/${t.truckId}/assign`, { driverId: null, providerId: e.prov2.id }); await e.ok('admin', 'POST', `/trucks/${t.truckId}/assign`, { driverId: e.a.driver.id, providerId: e.prov.id });
});

test('recalcular un viaje en curso lee solo los puntos nuevos, da lo mismo que leerlo entero y ninguno queda esperando', async () => {
  e.advance(600);
  const t = await begin('telefono-a'), t0 = e.clock.t, pts = web(drive({ tripId: t.id, truckId: t.truckId, startMs: t0, km: 100 }));
  const send = async (from: number, to: number) => { e.clock.t = Math.max(e.clock.t, Date.parse(pts[to - 1]!.deviceTime) + 500); await ok('POST', `/trips/${t.id}/points`, { deviceId: 'telefono-a', points: pts.slice(from, to) }); };
  await send(0, 385); await e.processDirty(); await send(385, 390); await e.processDirty(); await send(390, 400); await e.processDirty();
  let bytes = 0; const tx = e.ctx.db.tx.bind(e.ctx.db);
  e.ctx.db.tx = ((fn: any) => tx((q) => fn({ query: async (s: string, p?: unknown[]) => { const r = await q.query(s, p); if (s.includes('from gps_points g')) bytes += JSON.stringify(r).length; return r; } }))) as typeof tx;
  try { await send(400, 403); await e.processDirty(); } finally { e.ctx.db.tx = tx; }
  assert.ok(bytes > 0 && bytes < 4_000, `${bytes} bytes`);
  await send(410, 420); await send(403, 410); await e.processDirty(); // llegan en otro orden
  const live = (await trip(t.id)).gpsM, full = Math.round((await e.ok('admin', 'GET', `/trips/${t.id}/track`)).points.at(-1).cumM);
  assert.ok(Math.abs(live - (419 * 100_000) / (pts.length - 1)) < 150, String(live)); assert.equal(live, full);
  // Entre dos recálculos de un viaje en curso pasa un rato; terminado, no espera.
  await send(420, 421); assert.equal(await processDirty(e.ctx, 50, 20), 0); e.advance(21); assert.equal(await processDirty(e.ctx, 50, 20), 1);
  await ok('POST', `/trips/${t.id}/finish`, { deviceId: 'telefono-a', finishedAt: iso(e.clock.t) });
  assert.ok(Math.abs((await trip(t.id)).gpsM - (420 * 100_000) / (pts.length - 1)) < 150);
});

test('conservación: borra lo viejo solo si se configuró, y nunca puntos de viajes sin pagar', async () => {
  const count = async () => (await e.db.query('select (select count(*)::int from gps_points) as p, (select count(*)::int from sync_batches) as b'))[0]!, was = await count();
  e.advance(400 * 86_400); assert.equal(await purgeOldPoints(e.ctx), 0); assert.deepEqual(await count(), was);
  await e.db.query(`insert into settings(key, value) values ('retention', '{"gpsDays":90}'::jsonb) on conflict (key) do update set value = excluded.value`);
  const gone = await purgeOldPoints(e.ctx), now = await count(); assert.equal(now.b, 0); assert.equal(now.p, was.p - gone);
  assert.equal((await e.db.query(`select count(distinct p.trip_id)::int as n from gps_points p join trips t on t.id = p.trip_id where t.status in ('LIQUIDADO','ANULADO')`))[0]!.n, 0); assert.ok(now.p > 0);
});
