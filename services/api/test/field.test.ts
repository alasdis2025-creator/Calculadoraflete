// Cuenta de proveedor y viajes desde el mapa.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { batch, drive, PASS, setup, start } from './helpers.ts';
import type { Env } from './helpers.ts';

let e: Env, t2: any, d2: any;
const A = 'telefono-a', B = 'telefono-b', C = 'telefono-c';
/** Dos sesiones del MISMO usuario de proveedor, como en dos teléfonos. */
const tok: Record<string, string> = {};
const as = (who: string, method: string, url: string, body?: unknown) => e.call(null, method, url, body, { authorization: `Bearer ${tok[who]}` });
const ok = async (who: string, method: string, url: string, body?: unknown) => { const r = await as(who, method, url, body); assert.ok(r.status < 300, `${method} ${url} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const fails = async (r: Promise<{ status: number; body: any }>, status: number, code?: string) => { const x = await r; assert.equal(x.status, status, JSON.stringify(x.body)); if (code) assert.equal(x.body.error.code, code); };
const web = (tripId: string, truckId: string, startMs: number, km: number, seq0 = 1, lon0 = -57.5) => drive({ tripId, truckId, startMs, km, seq0, lon0 }).map(({ tripId: _t, truckId: _k, source, online, mocked, ...p }) => p);
const go = (deviceId: string, truckId: string, driverId: string, over: object = {}) => ({ deviceId, truckId, driverId, lat: -25.3, lon: -57.5, ...over });

before(async () => {
  e = await setup();
  await e.ok('admin', 'POST', '/users', { username: 'uno', fullName: 'Transporte Uno', role: 'PROVEEDOR', providerId: e.prov.id, password: PASS });
  await e.ok('admin', 'POST', '/users', { username: 'dos', fullName: 'Transporte Dos', role: 'PROVEEDOR', providerId: e.prov2.id, password: PASS });
  for (const [who, u] of [['a', 'uno'], ['b', 'uno'], ['otro', 'dos']]) tok[who!] = (await e.call(null, 'POST', '/auth/login', { username: u, password: PASS })).body.token;
  d2 = await e.ok('admin', 'POST', '/drivers', { fullName: 'Segundo chofer', providerId: e.prov.id });
  t2 = await e.ok('admin', 'POST', '/trucks', { plate: 'AAA222', providerId: e.prov.id, vehicleType: 'CAMION_MEDIANO' });
  await e.relogin();
});
after(() => e.close());

test('el usuario de proveedor exige proveedor y los demás no lo llevan', async () => {
  await fails(e.call('admin', 'POST', '/users', { username: 'sin', fullName: 'Sin', role: 'PROVEEDOR', password: PASS }), 400, 'FALTA_PROVEEDOR');
  const u = await e.ok('admin', 'POST', '/users', { username: 'ofi', fullName: 'Oficina', role: 'OPERADOR', providerId: e.prov.id, password: PASS });
  assert.equal(u.providerId, null);
});

test('mismo usuario en dos teléfonos: cada uno con su camión, y un camión en uso no se puede tomar hasta que se libera', async () => {
  const one = (await ok('a', 'POST', '/trips/start', go(A, e.a.truck.id, e.a.driver.id, { odometerStartKm: 1000 }))).trip;
  assert.equal(one.status, 'EN_CURSO');
  // Repetir el pedido desde el mismo teléfono no crea otro viaje.
  assert.equal((await ok('a', 'POST', '/trips/start', go(A, e.a.truck.id, e.a.driver.id))).trip.id, one.id);
  await fails(as('b', 'POST', '/trips/start', go(B, e.a.truck.id, d2.id)), 409, 'CAMION_EN_USO');
  await fails(as('b', 'POST', '/trips/start', go(B, t2.id, e.a.driver.id)), 409, 'CONDUCTOR_EN_VIAJE');
  await fails(as('a', 'POST', '/trips/start', go(A, t2.id, d2.id)), 409, 'EQUIPO_EN_VIAJE');
  const opt = await ok('b', 'GET', `/trips/start-options?deviceId=${B}`), busy = opt.trucks.find((k: any) => k.id === e.a.truck.id);
  assert.equal(busy.tripId, one.id); assert.equal(busy.mine, false); assert.equal(opt.trucks.find((k: any) => k.id === t2.id).tripId, null);
  const two = (await ok('b', 'POST', '/trips/start', go(B, t2.id, d2.id))).trip;
  // El teléfono de uno no puede mandar ni terminar el viaje del otro.
  await fails(as('b', 'POST', `/trips/${one.id}/points`, { deviceId: B, points: [] }), 409, 'OTRO_EQUIPO');
  await fails(as('b', 'POST', `/trips/${one.id}/finish`, { deviceId: B, finishedAt: new Date(e.clock.t).toISOString() }), 409, 'OTRO_EQUIPO');

  const pts = web(one.id, e.a.truck.id, e.clock.t, 20); e.clock.t = Date.parse(pts.at(-1)!.deviceTime) + 1000;
  await ok('a', 'POST', `/trips/${one.id}/points`, { deviceId: A, points: pts.slice(0, 100) }); await ok('a', 'POST', `/trips/${one.id}/points`, { deviceId: A, points: pts });
  await e.processDirty();
  const live = (await ok('a', 'GET', '/live')).items.find((x: any) => x.truckId === e.a.truck.id);
  assert.ok(Math.abs(live.distanceM - 20_000) < 100, `${live.distanceM}`); assert.equal(live.linkState, 'EN_LINEA');
  const done = await ok('a', 'POST', `/trips/${one.id}/finish`, { deviceId: A, finishedAt: new Date(e.clock.t).toISOString(), odometerEndKm: 1020 });
  assert.equal(done.status, 'FINALIZADO'); assert.equal(done.recognizedM, 20_000);
  // Sin respuesta, el teléfono repite: mismo resultado.
  assert.equal((await ok('a', 'POST', `/trips/${one.id}/finish`, { deviceId: A, finishedAt: new Date(e.clock.t).toISOString() })).id, one.id);
  // Libre de nuevo.
  e.advance(60);
  await ok('b', 'POST', `/trips/${two.id}/finish`, { deviceId: B, finishedAt: new Date(e.clock.t).toISOString() });
  const again = (await ok('b', 'POST', '/trips/start', go(B, e.a.truck.id, d2.id))).trip;
  await ok('b', 'POST', `/trips/${again.id}/finish`, { deviceId: B, finishedAt: new Date(e.clock.t).toISOString() });
});

test('dos teléfonos piden el mismo camión a la vez: sale uno solo', async () => {
  e.advance(60);
  const r = await Promise.all([as('a', 'POST', '/trips/start', go(A, t2.id, e.a.driver.id)), as('b', 'POST', '/trips/start', go(B, t2.id, d2.id))]);
  assert.deepEqual(r.map((x) => x.status).sort(), [201, 409]);
  const won = r.findIndex((x) => x.status === 201);
  e.advance(60); await ok('a', 'POST', `/trips/${r[won]!.body.trip.id}/finish`, { deviceId: [A, B][won], finishedAt: new Date(e.clock.t).toISOString() });
});

test('sin odómetro el viaje queda para revisar: el GPS solo no fija los km que se pagan', async () => {
  e.advance(60);
  const { trip } = await ok('a', 'POST', '/trips/start', go(A, t2.id, d2.id)), pts = web(trip.id, t2.id, e.clock.t, 10);
  e.clock.t = Date.parse(pts.at(-1)!.deviceTime) + 1000;
  await ok('a', 'POST', `/trips/${trip.id}/points`, { deviceId: A, points: pts });
  const done = await ok('a', 'POST', `/trips/${trip.id}/finish`, { deviceId: A, finishedAt: new Date(e.clock.t).toISOString() });
  assert.equal(done.status, 'EN_REVISION'); assert.equal(done.recognizedM, null); assert.ok(Math.abs(done.gpsM - 10_000) < 100);
  assert.deepEqual((await e.ok('admin', 'GET', `/trips/${trip.id}`)).reviewReasons, ['ODOMETRO_FALTANTE']);
});

test('un proveedor no ve ni toca nada de otro, ni importes ni notas internas', async () => {
  e.advance(60);
  const { trip } = await ok('a', 'POST', '/trips/start', go(A, e.a.truck.id, e.a.driver.id));
  await e.ok('admin', 'POST', `/trips/${trip.id}/notes`, { operatorNotes: 'nota interna' });
  await e.ok('fin', 'POST', `/trips/${trip.id}/extras`, { kind: 'PEAJE', amountMinor: '30000', currency: 'PYG', reason: 'Peaje Ypacaraí' });
  const seen = JSON.stringify(await ok('a', 'GET', `/trips/${trip.id}`)) + JSON.stringify(await ok('a', 'GET', '/trips'));
  assert.ok(!/nota interna|30000|operatorNotes|validation/.test(seen));
  for (const [m, u, b] of [['GET', `/trips/${trip.id}`], ['GET', `/trips/${trip.id}/track`], ['POST', `/trips/${trip.id}/take`, { deviceId: C }], ['POST', `/trips/${trip.id}/points`, { deviceId: A, points: [] }], ['POST', `/trips/${trip.id}/finish`, { deviceId: A, finishedAt: new Date(e.clock.t).toISOString() }], ['POST', '/trips/start', go(C, e.a.truck.id, e.a.driver.id)]] as [string, string, unknown?][]) await fails(as('otro', m, u, b), 404);
  const other = [await ok('otro', 'GET', '/live'), await ok('otro', 'GET', `/trips?providerId=${e.prov.id}`), await ok('otro', 'GET', '/live/tracks'), await ok('otro', 'GET', '/trips/start-options')];
  assert.ok(!JSON.stringify(other).includes('AAA')); assert.ok(!JSON.stringify(other).includes(trip.id)); assert.ok(JSON.stringify(other[0]).includes('BBB222'));
  for (const u of ['/dashboard', '/providers', '/trucks', '/drivers', '/tariffs', '/settlements', '/alerts', '/users', '/trips/summary', '/audit', '/reports/monthly?month=2026-06']) await fails(as('a', 'GET', u), 403);
  await fails(as('a', 'POST', `/trips/${trip.id}/approve`), 403); await fails(as('a', 'POST', `/trips/${trip.id}/close`, {}), 403);
  e.advance(60); await ok('a', 'POST', `/trips/${trip.id}/finish`, { deviceId: A, finishedAt: new Date(e.clock.t).toISOString() });
});

test('la oficina inicia y un teléfono del proveedor lo toma; con otro activo no se puede, y sin señal sí', async () => {
  e.advance(60);
  const { trip } = await e.ok('oper', 'POST', '/trips/start', go('computadora', e.a.truck.id, e.a.driver.id));
  await fails(as('a', 'POST', `/trips/${trip.id}/points`, { deviceId: 'computadora', points: [] }), 409, 'OTRO_EQUIPO'); // la computadora no es el equipo del viaje
  assert.equal((await ok('a', 'POST', `/trips/${trip.id}/take`, { deviceId: A })).lastSeq, 0);
  const pts = web(trip.id, e.a.truck.id, e.clock.t, 2); e.clock.t = Date.parse(pts.at(-1)!.deviceTime) + 1000;
  await ok('a', 'POST', `/trips/${trip.id}/points`, { deviceId: A, points: pts });
  await fails(as('b', 'POST', `/trips/${trip.id}/take`, { deviceId: B }), 409, 'OTRO_EQUIPO');
  e.advance(6 * 60);
  assert.equal((await ok('b', 'POST', `/trips/${trip.id}/take`, { deviceId: B })).lastSeq, pts.length);
  assert.equal((await ok('a', 'POST', `/trips/${trip.id}/points`, { deviceId: A, points: [] })).following, false); // entrega lo que tenía y lo suelta
  // Desde la oficina se puede terminar, pero siempre queda para revisar.
  const closed = await e.ok('oper', 'POST', `/trips/${trip.id}/finish`, { finishedAt: new Date(e.clock.t).toISOString() });
  assert.equal(closed.status, 'EN_REVISION'); assert.ok(closed.reviewReasons.includes('CERRADO_DESDE_LA_OFICINA'));
});

test('la oficina puede ir en el camión: su equipo manda la ubicación y cierra como un teléfono', async () => {
  e.advance(60);
  await fails(e.call('admin', 'POST', '/trips/start', { truckId: e.a.truck.id, driverId: e.a.driver.id, here: true }), 400, 'EQUIPO');
  const { trip } = await e.ok('admin', 'POST', '/trips/start', { ...go('celular-jefe', e.a.truck.id, e.a.driver.id), here: true });
  const live = (await e.ok('admin', 'GET', '/live')).items.find((t: any) => t.truckId === e.a.truck.id);
  assert.deepEqual([live.tripId, live.lat, live.lon, live.gpsState], [trip.id, -25.3, -57.5, 'OK']);
  const pts = web(trip.id, e.a.truck.id, e.clock.t, 3); e.clock.t = Date.parse(pts.at(-1)!.deviceTime) + 1000;
  await fails(e.call('oper', 'POST', `/trips/${trip.id}/points`, { deviceId: 'otro-equipo', points: pts }), 409, 'OTRO_EQUIPO');
  assert.equal((await e.ok('admin', 'POST', `/trips/${trip.id}/points`, { deviceId: 'celular-jefe', points: pts })).following, true);
  const done = await e.ok('admin', 'POST', `/trips/${trip.id}/finish`, { deviceId: 'celular-jefe', finishedAt: new Date(e.clock.t).toISOString() });
  assert.ok(Math.abs(done.gpsM - 3000) < 60, String(done.gpsM)); assert.ok(!done.reviewReasons.includes('CERRADO_DESDE_LA_OFICINA'));
});

test('el destino marcado en el mapa viaja con el viaje, y sin marcar sigue siendo opcional', async () => {
  e.advance(60);
  const end = (id: string) => e.ok('admin', 'POST', `/trips/${id}/finish`, { finishedAt: new Date(e.clock.t).toISOString() });
  const marked = (await e.ok('admin', 'POST', '/trips/start', { truckId: e.a.truck.id, driverId: e.a.driver.id, destinationText: 'Cerca de Caacupé', destinationLat: -25.386, destinationLon: -57.14 })).trip;
  assert.deepEqual([marked.destinationName, marked.destinationLat, marked.destinationLon], ['Cerca de Caacupé', -25.386, -57.14]);
  const live = (await e.ok('admin', 'GET', '/live')).items.find((t: any) => t.truckId === e.a.truck.id);
  assert.deepEqual([live.destinationLat, live.destinationLon], [-25.386, -57.14]);
  await end(marked.id); e.advance(60);
  const bare = (await e.ok('admin', 'POST', '/trips/start', { truckId: e.a.truck.id, driverId: e.a.driver.id })).trip;
  assert.deepEqual([bare.destinationName, bare.destinationLat], [null, null]);
  await end(bare.id); await fails(e.call('admin', 'POST', '/trips/start', { truckId: e.a.truck.id, driverId: e.a.driver.id, destinationText: 'x', destinationLat: 95, destinationLon: 0 }), 400);
});

test('el viaje de la app del conductor ocupa el camión y no se le puede quitar', async () => {
  e.advance(60);
  const s = start(e.a, e.clock.t, 2000); await e.ok('chofer', 'POST', '/sync', batch({ starts: [s] }));
  await fails(as('a', 'POST', '/trips/start', go(A, e.a.truck.id, d2.id)), 409, 'CAMION_EN_USO');
  await fails(as('a', 'POST', `/trips/${s.id}/take`, { deviceId: A }), 409, 'VIAJE_DE_LA_APP');
  e.advance(60); await e.ok('chofer', 'POST', '/sync', batch({ finishes: [{ tripId: s.id, finishedAt: new Date(e.clock.t).toISOString(), odometerEndKm: 2001, notes: null, lastSeq: 0 }] }));
});

test('un viaje programado se inicia una sola vez y conserva su código', async () => {
  e.advance(60);
  await e.ok('admin', 'POST', `/trucks/${t2.id}/assign`, { driverId: d2.id, providerId: e.prov.id });
  const p = await e.ok('oper', 'POST', '/trips', { truckId: t2.id, driverId: d2.id, scheduledFor: new Date(e.clock.t).toISOString(), destinationText: 'Villarrica' });
  assert.equal((await ok('a', 'GET', '/trips/start-options')).planned[0].id, p.id);
  const { trip } = await ok('a', 'POST', '/trips/start', go(A, t2.id, d2.id, { plannedTripId: p.id }));
  assert.equal(trip.id, p.id); assert.equal(trip.code, p.code); assert.equal(trip.destinationName, 'Villarrica');
  e.advance(60); await ok('a', 'POST', `/trips/${trip.id}/finish`, { deviceId: A, finishedAt: new Date(e.clock.t).toISOString() });
  await fails(as('a', 'POST', '/trips/start', go(A, t2.id, d2.id, { plannedTripId: p.id })), 409, 'PROGRAMADO');
});

test('dar de baja al proveedor corta el acceso de su usuario', async () => {
  await e.ok('admin', 'PATCH', `/providers/${e.prov2.id}`, { active: false });
  await fails(as('otro', 'GET', '/live'), 401);
  await fails(e.call(null, 'POST', '/auth/login', { username: 'dos', password: PASS }), 401);
});
test('la app manda el destino marcado y sin señal llega igual; con lugar propio vale el del lugar', async () => {
  const at = { destinationText: 'Cerca de Itá', destinationLat: -25.5, destinationLon: -57.36 }, a = { ...start(e.a, e.clock.t), ...at };
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [a] }));
  const seen = await e.ok('admin', 'GET', `/trips/${a.id}`), boot = await e.ok('chofer', 'GET', '/driver/bootstrap');
  assert.deepEqual([seen.destinationName, seen.destinationLat, seen.destinationLon], ['Cerca de Itá', -25.5, -57.36]);
  assert.deepEqual([boot.activeTrip.destinationLat, boot.activeTrip.destinationLon], [-25.5, -57.36]);
  // Una app anterior no manda ubicación, y sin destino también sale.
  const b = { ...start(e.b, e.clock.t), destinationText: null };
  await e.ok('chofer2', 'POST', '/sync', batch({ starts: [b] }));
  const bare = await e.ok('admin', 'GET', `/trips/${b.id}`); assert.deepEqual([bare.destinationName, bare.destinationLat], [null, null]);
});

test('un usuario conductor queda con su ficha y puede iniciar viajes; si ya estaba cargado usa esa', async () => {
  const drivers = async (providerId: string) => ((await e.ok('admin', 'GET', '/drivers?limit=200')).items as { id: string; fullName: string; providerId: string; userId: string | null }[]).filter((d) => d.providerId === providerId);
  const make = (username: string, fullName: string, providerId?: string) => e.ok('admin', 'POST', '/users', { username, fullName, role: 'CONDUCTOR', password: PASS, ...(providerId && { providerId }) });
  const nuevo = await make('chofer.nuevo', 'Chofer Nuevo', e.prov.id); assert.equal(nuevo.providerId, null);
  assert.equal((await drivers(e.prov.id)).filter((d) => d.userId === nuevo.id).length, 1);
  const me = (await e.call(null, 'POST', '/auth/login', { username: 'chofer.nuevo', password: PASS })).body; assert.ok(me.user.driverId, 'la app lo reconoce como conductor');
  const had = await e.ok('admin', 'POST', '/drivers', { fullName: 'Ana  Ruiz', providerId: e.prov.id }), n = (await drivers(e.prov.id)).length, ana = await make('ana', 'ana ruiz', e.prov.id);
  const after = await drivers(e.prov.id); assert.equal(after.length, n, 'no la duplica'); assert.equal(after.find((d) => d.id === had.id)!.userId, ana.id);
  // Uno creado antes de esto, sin ficha: se arregla al elegirle proveedor.
  const viejo = await make('viejo', 'Viejo Sin Ficha'); await e.ok('admin', 'PATCH', `/users/${viejo.id}`, { providerId: e.prov.id }); await e.ok('admin', 'PATCH', `/users/${viejo.id}`, { providerId: e.prov.id });
  assert.equal((await drivers(e.prov.id)).filter((d) => d.userId === viejo.id).length, 1);
});

test('un punto malo no hace perder a los demás, y el teléfono se entera de cuáles no se guardaron', async () => {
  const k = await e.ok('admin', 'POST', '/trucks', { plate: 'AAA777', providerId: e.prov.id, vehicleType: 'CAMION_MEDIANO' }), d = await e.ok('admin', 'POST', '/drivers', { fullName: 'Chofer Malo', providerId: e.prov.id });
  const call = (m: string, u: string, b: object) => e.app.inject({ method: m as 'POST', url: `/v1${u}`, headers: { authorization: `Bearer ${tok.a}` }, payload: b });
  const s = (await call('POST', '/trips/start', go('equipo-malo-1', k.id, d.id))).json(), t0 = Date.parse(s.trip.startedAt), pts = web(s.trip.id, k.id, t0, 1).slice(0, 5) as Record<string, unknown>[];
  pts[1] = { ...pts[1], lat: 999 }; pts[2] = { ...pts[2], deviceTime: new Date(t0 + 5 * 3600_000).toISOString() }; pts[3] = { ...pts[3], deviceTime: new Date(t0 - 3600_000).toISOString() };
  const r = await call('POST', `/trips/${s.trip.id}/points`, { deviceId: 'equipo-malo-1', points: pts }); assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual([...r.json().rejected].sort(), [pts[1]!.id, pts[2]!.id, pts[3]!.id].sort());
  assert.equal((await e.db.query('select count(*)::int as n from gps_points where trip_id = $1', [s.trip.id]))[0]!.n, 2);
});
test('camión pasado a otra empresa en pleno viaje: lo sigue viendo solo la que salió', async () => {
  const k = await e.ok('admin', 'POST', '/trucks', { plate: 'AAA888', providerId: e.prov.id, vehicleType: 'CAMION_MEDIANO' }), d = await e.ok('admin', 'POST', '/drivers', { fullName: 'Chofer Pase', providerId: e.prov.id });
  const as = (who: string, m: string, u: string, b?: object) => e.app.inject({ method: m as 'GET', url: `/v1${u}`, headers: { authorization: `Bearer ${tok[who]}` }, ...(b ? { payload: b } : {}) });
  assert.equal((await as('a', 'POST', '/trips/start', go('equipo-pase-1', k.id, d.id))).statusCode, 201);
  await e.ok('admin', 'PATCH', `/providers/${e.prov2.id}`, { active: true });
  await e.db.query('update trucks set provider_id = $2 where id = $1', [k.id, e.prov2.id]);
  await e.ok('admin', 'POST', '/users', { username: 'pase.uno', fullName: 'Pase Uno', role: 'PROVEEDOR', providerId: e.prov.id, password: PASS }); await e.ok('admin', 'POST', '/users', { username: 'pase.dos', fullName: 'Pase Dos', role: 'PROVEEDOR', providerId: e.prov2.id, password: PASS });
  for (const [who, u] of [['a', 'pase.uno'], ['otro', 'pase.dos']]) tok[who!] = (await e.call(null, 'POST', '/auth/login', { username: u, password: PASS })).body.token;
  const sees = async (who: string) => { const q = await as(who, 'GET', '/live'), r = q.json(); assert.equal(q.statusCode, 200, q.body); return (r.items ?? r.trucks ?? r).some((x: { truckId: string }) => x.truckId === k.id); };
  assert.equal(await sees('a'), true); assert.equal(await sees('otro'), false);
});
