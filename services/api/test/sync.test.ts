import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { batch, drive, fullTrip, setup, start } from './helpers.ts';
import type { Env } from './helpers.ts';
let e: Env;
before(async () => { e = await setup(); }); after(() => e.close());
beforeEach(async () => { await e.db.query(`update trips set status = 'ANULADO' where status = 'EN_CURSO'`); e.advance(3600); await e.relogin(); });
const count = async (t: string, id: string) => (await e.db.query(`select count(*)::int as n from ${t} where trip_id = $1`, [id]))[0]!.n;

test('viaje con internet: km medidos, sin revisión y con km reconocidos', async () => {
  const { trip } = await fullTrip(e, { km: 20 });
  assert.equal(trip.status, 'FINALIZADO', JSON.stringify(trip.reviewReasons));
  assert.ok(Math.abs(trip.gpsM - 20_000) < 100, `gps ${trip.gpsM}`);
  assert.equal(trip.recognizedM, 20_000);
});

test('reenvío idéntico y en desorden no duplica nada', async () => {
  const s = start(e.a, e.clock.t), pts = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: e.clock.t, km: 5 });
  e.advance(600);
  const b = batch({ starts: [s], points: pts });
  const r1 = await e.ok('chofer', 'POST', '/sync', b), r2 = await e.ok('chofer', 'POST', '/sync', { ...b, points: [...pts].reverse() });
  assert.equal(r1.acked.points.length, pts.length); assert.equal(r2.acked.points.length, pts.length); assert.deepEqual(r2.acked.starts, [s.id]);
  assert.equal(await count('gps_points', s.id), pts.length);
  assert.equal((await e.db.query('select count(*)::int as n from trips where id = $1', [s.id]))[0]!.n, 1);
});

test('viaje entero sin internet: llega horas después con la hora real de captura', async () => {
  const t0 = e.clock.t, s = start(e.a, t0, 1200), pts = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: t0, km: 60, over: { online: false } });
  const end = Date.parse(pts.at(-1)!.deviceTime);
  e.clock.t = end + 5 * 3600_000;
  // Los puntos llegan antes que el inicio: se piden de nuevo, no se pierden.
  const early = await e.ok('chofer', 'POST', '/sync', batch({ points: pts.slice(0, 10) }));
  assert.equal(early.acked.points.length, 0); assert.ok(early.rejected.every((x: any) => x.retryable && x.code === 'VIAJE_DESCONOCIDO'));
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: pts.slice(0, 200), finishes: [{ tripId: s.id, finishedAt: new Date(end).toISOString(), odometerEndKm: 1260, notes: null, lastSeq: pts.length }] }));
  await e.processDirty();
  let t = await e.ok('admin', 'GET', `/trips/${s.id}`);
  assert.equal(t.status, 'EN_REVISION'); assert.ok(t.reviewReasons.includes('FALTAN_PUNTOS_POR_SINCRONIZAR')); assert.equal(t.recognizedM, null);
  await e.ok('chofer', 'POST', '/sync', batch({ points: pts.slice(200) }));
  await e.processDirty();
  t = await e.ok('admin', 'GET', `/trips/${s.id}`);
  assert.equal(t.status, 'FINALIZADO', JSON.stringify(t.reviewReasons)); assert.equal(t.recognizedM, 60_000); assert.equal(t.startedAt, new Date(t0).toISOString());
});

test('un punto inválido no frena al resto del lote', async () => {
  const s = start(e.a, e.clock.t), pts: any[] = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: e.clock.t, km: 1 });
  const badId = randomUUID();
  const r = await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: [...pts, { ...pts[0], id: badId, lat: 999 }] }));
  assert.equal(r.acked.points.length, pts.length); assert.deepEqual(r.rejected.map((x: any) => [x.id, x.retryable]), [[badId, false]]);
});

test('un id repetido con otro contenido no se confirma como recibido', async () => {
  const s = start(e.a, e.clock.t), [p] = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: e.clock.t, km: 1 });
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: [p!] }));
  const r = await e.ok('chofer', 'POST', '/sync', batch({ points: [{ ...p!, seq: 77 }] }));
  assert.deepEqual(r.acked.points, []); assert.equal(r.rejected[0].code, 'ID_EN_USO');
});

test('viaje simultáneo: no se pierde, queda en conflicto y genera alerta', async () => {
  const s1 = start(e.a, e.clock.t), s2 = start(e.a, e.clock.t + 1000);
  const r = await e.ok('chofer', 'POST', '/sync', batch({ starts: [s1, s2] }));
  assert.equal(r.acked.starts.length, 2);
  const t = await e.ok('admin', 'GET', `/trips/${s2.id}`);
  assert.equal(t.conflictWith, s1.id); assert.ok(t.reviewReasons.includes('VIAJE_SIMULTANEO'));
  assert.ok((await e.ok('oper', 'GET', '/alerts?open=true&kind=CONFLICTO_VIAJE')).items.some((a: any) => a.tripId === s2.id));
  await assert.rejects(e.db.query('update trips set conflict_with = null where id = $1', [s2.id]), /one_active_trip/);
});

test('un conductor no escribe en el viaje ni en el camión de otro', async () => {
  const s = start(e.a, e.clock.t), pts = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: e.clock.t, km: 1 });
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s] }));
  const r = await e.ok('chofer2', 'POST', '/sync', batch({ points: pts, finishes: [{ tripId: s.id, finishedAt: new Date(e.clock.t).toISOString(), odometerEndKm: 2000, notes: null, lastSeq: 1 }] }));
  assert.equal(r.acked.points.length + r.acked.finishes.length, 0); assert.ok(r.rejected.every((x: any) => x.code === 'VIAJE_AJENO'));
  const r2 = await e.ok('chofer2', 'POST', '/sync', batch({ starts: [{ ...start(e.b, e.clock.t), truckId: e.a.truck.id }] }));
  assert.equal(r2.rejected[0].code, 'CAMION_NO_AUTORIZADO');
});

test('sale con cualquier camión de su proveedor, y desde un lugar de ALAS queda ese origen', async () => {
  const k = await e.ok('admin', 'POST', '/trucks', { plate: 'AAA500', providerId: e.prov.id, vehicleType: 'CAMION_MEDIANO' }), place = await e.ok('admin', 'POST', '/places', { name: 'Depósito Prueba', kind: 'DEPOSITO', lat: -25.31, lon: -57.51, radiusM: 200 });
  e.advance(5);
  const s = { ...start(e.a, e.clock.t), truckId: k.id, originText: null, startLat: -25.3101, startLon: -57.5101 }, r = await e.ok('chofer', 'POST', '/sync', batch({ starts: [s] }));
  assert.deepEqual([r.acked.starts, r.rejected], [[s.id], []]);
  const t = await e.ok('admin', 'GET', `/trips/${s.id}`);
  assert.equal(t.truckId, k.id); assert.equal(t.providerId, e.prov.id); assert.equal(t.originPlaceId ?? t.originName, t.originPlaceId ? place.id : 'Depósito Prueba');
  assert.ok(!t.reviewReasons.includes('CAMION_NO_ASIGNADO_AL_SALIR'));
  // Otro conductor de la misma empresa ve que está ocupado; el que lo lleva, no.
  assert.equal((await e.ok('chofer', 'GET', '/driver/bootstrap')).trucks.find((x: any) => x.id === k.id).inUse, false);
});

test('cambiar de proveedor desde Usuarios: ve los camiones nuevos y lo que hizo antes sin señal no se pierde', async () => {
  const x = await setup(); try {
    const spare = await x.ok('admin', 'POST', '/trucks', { plate: 'AAA600', providerId: x.prov.id, vehicleType: 'CAMION_MEDIANO' }); x.advance(60);
    const before = { ...start(x.a, x.clock.t), truckId: spare.id }; x.advance(3600);
    await x.ok('admin', 'PATCH', `/users/${x.users['chofer']}`, { providerId: x.prov2.id }); x.advance(60);
    assert.deepEqual((await x.ok('chofer', 'GET', '/driver/bootstrap')).trucks.map((t: any) => t.plate), ['BBB222']);
    assert.equal((await x.ok('admin', 'GET', '/trucks')).items.find((t: any) => t.plate === 'AAA111').driverId, null, 'suelta el camión de antes');
    const r = await x.ok('chofer', 'POST', '/sync', batch({ starts: [before] })); assert.deepEqual(r.acked.starts, [before.id]);
    const t = await x.ok('admin', 'GET', `/trips/${before.id}`); assert.equal(t.providerId, x.prov.id); assert.ok(t.reviewReasons.includes('CAMION_NO_ASIGNADO_AL_SALIR'));
    const busy = await x.call('admin', 'PATCH', `/users/${x.users['chofer']}`, { providerId: x.prov.id }); assert.equal(busy.body.error.code, 'CONDUCTOR_EN_VIAJE');
  } finally { await x.close(); }
});

test('viaje programado: al iniciar conserva su código', async () => {
  const p = await e.ok('oper', 'POST', '/trips', { truckId: e.a.truck.id, driverId: e.a.driver.id, scheduledFor: new Date(e.clock.t).toISOString(), originText: 'X', destinationText: 'Y' });
  const s = { ...start(e.a, e.clock.t), plannedTripId: p.id };
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s] })); await e.ok('chofer', 'POST', '/sync', batch({ starts: [s] }));
  const t = await e.ok('admin', 'GET', `/trips/${s.id}`);
  assert.equal(t.code, p.code); assert.equal(t.status, 'EN_CURSO');
  assert.equal((await e.call('admin', 'GET', `/trips/${p.id}`)).status, 404);
});

test('odómetro que no coincide: a revisión, alerta y sin km reconocidos', async () => {
  const { trip } = await fullTrip(e, { km: 20, odoKm: 35 });
  assert.equal(trip.status, 'EN_REVISION'); assert.equal(trip.recognizedM, null); assert.ok(trip.reviewReasons.includes('DIFERENCIA_GPS_ODOMETRO'));
  assert.ok((await e.ok('oper', 'GET', '/alerts?kind=KM_INCONSISTENTE')).items.some((a: any) => a.tripId === trip.id));
});

test('hueco de señal: la línea recta no se suma', async () => {
  const s = start(e.a, e.clock.t), all = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: e.clock.t, km: 30 });
  const pts = all.filter((_, i) => i < 60 || i > 120).map((p, i) => ({ ...p, seq: i + 1 }));
  e.clock.t = Date.parse(all.at(-1)!.deviceTime);
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: pts, finishes: [{ tripId: s.id, finishedAt: new Date(e.clock.t).toISOString(), odometerEndKm: 1030, notes: null, lastSeq: pts.length }] }));
  await e.processDirty();
  const t = await e.ok('admin', 'GET', `/trips/${s.id}`), track = await e.ok('oper', 'GET', `/trips/${s.id}/track`);
  assert.equal(track.gaps.length, 1); assert.ok(t.gpsM < 20_500 && t.gpsM > 19_000, `gps ${t.gpsM}`); assert.equal(t.status, 'EN_REVISION');
});

test('internet y GPS se informan por separado; parada larga genera un solo aviso', async () => {
  const s = start(e.a, e.clock.t), go = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: e.clock.t, km: 5 }), last = go.at(-1)!;
  const still = Array.from({ length: 50 }, (_, i) => ({ ...last, id: randomUUID(), seq: go.length + 1 + i, speedMps: 0, deviceTime: new Date(Date.parse(last.deviceTime) + (i + 1) * 60_000).toISOString() }));
  e.clock.t = Date.parse(still.at(-1)!.deviceTime) + 1000;
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: [...go, ...still], pendingAfter: 0 }));
  await e.processDirty(); await e.db.query('update trips set dirty = true where id = $1', [s.id]); await e.processDirty();
  const al = (await e.ok('oper', 'GET', '/alerts?kind=PARADA_PROLONGADA')).items.filter((a: any) => a.tripId === s.id);
  assert.equal(al.length, 1);
  const live = async () => (await e.ok('oper', 'GET', '/live')).items.find((x: any) => x.truckId === e.a.truck.id);
  let l = await live(); assert.equal(l.linkState, 'EN_LINEA'); assert.equal(l.gpsState, 'OK'); assert.equal(l.stopped, true); assert.ok(Math.abs(Date.parse(l.stoppedAt) - Date.parse(last.deviceTime)) < 120_000, 'dice desde cuándo está parado');
  await e.ok('chofer', 'POST', '/sync', batch({ events: [{ id: randomUUID(), tripId: s.id, kind: 'GPS_PERDIDO', occurredAt: new Date(e.clock.t).toISOString(), lat: null, lon: null, note: null }] }));
  l = await live(); assert.equal(l.linkState, 'EN_LINEA'); assert.equal(l.gpsState, 'SIN_SENAL');
  e.advance(30 * 60); l = await live(); assert.equal(l.linkState, 'SIN_CONEXION');
  e.advance(3600); await e.relogin(); await e.evaluateAlerts(); await e.evaluateAlerts();
  assert.equal((await e.ok('oper', 'GET', '/alerts?kind=SIN_SINCRONIZAR')).items.filter((a: any) => a.tripId === s.id).length, 1);
});

const move = (tripId: string, at: number, d: object) => ({ id: randomUUID(), tripId, kind: 'OBSERVACION', occurredAt: new Date(at).toISOString(), lat: null, lon: null, note: 'Nuevo destino', destination: { placeId: null, text: null, lat: null, lon: null, ...d } }) as any;
test('cambiar el destino en viaje: queda el nuevo, auditado, y el reenvío no lo repite', async () => {
  const s = start(e.a, e.clock.t); await e.ok('chofer', 'POST', '/sync', batch({ starts: [s] }));
  const one = move(s.id, e.clock.t, { text: 'Depósito nuevo', lat: -25.4, lon: -57.2 }), two = move(s.id, e.clock.t + 1000, { text: 'Otro portón', lat: -25.41, lon: -57.21 });
  await e.ok('chofer', 'POST', '/sync', batch({ events: [one] })); await e.ok('chofer', 'POST', '/sync', batch({ events: [two] }));
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], events: [one] }));
  const row = async () => (await e.db.query('select destination_text, destination_lat, destination_lon, destination_place_id from trips where id = $1', [s.id]))[0];
  assert.deepEqual(await row(), { destination_text: 'Otro portón', destination_lat: -25.41, destination_lon: -57.21, destination_place_id: null });
  assert.equal((await e.db.query("select count(*)::int as n from audit_log where action = 'CAMBIAR_DESTINO' and entity_id = $1", [s.id]))[0]!.n, 2);
  // El de otro conductor no se toca.
  const r = await e.ok('chofer2', 'POST', '/sync', batch({ events: [move(s.id, e.clock.t, { text: 'Ajeno' })] }));
  assert.equal(r.rejected[0].code, 'VIAJE_AJENO'); assert.equal((await row())!.destination_text, 'Otro portón');
});
test('viaje programado con el destino corrido antes de salir', async () => {
  const place = await e.ok('admin', 'POST', '/places', { name: 'Cliente Movido', kind: 'CLIENTE', lat: -25.6, lon: -57.1, radiusM: 200 });
  const p = await e.ok('oper', 'POST', '/trips', { truckId: e.a.truck.id, driverId: e.a.driver.id, scheduledFor: new Date(e.clock.t).toISOString(), originText: 'X', destinationPlaceId: place.id });
  const s = { ...start(e.a, e.clock.t), plannedTripId: p.id, destinationText: 'Cliente Movido', destinationLat: -25.601, destinationLon: -57.101 };
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s] }));
  const [t] = await e.db.query('select destination_place_id, destination_text, destination_lat from trips where id = $1', [s.id]);
  assert.deepEqual(t, { destination_place_id: null, destination_text: 'Cliente Movido', destination_lat: -25.601 });
});
