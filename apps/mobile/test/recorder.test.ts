import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processTrack } from '@alas/core/gps';
import { DEFAULT_TRACKING } from '@alas/core/types';
import type { GpsPoint } from '@alas/core/types';
import { Recorder, systemIntervalS, UNKNOWN_PHONE } from '../src/domain/recorder.ts';
import type { PhoneState } from '../src/domain/recorder.ts';
import { Store } from '../src/data/store.ts';
import { checkEnd, checkStart, parseOdometer } from '../src/domain/odometer.ts';
import { MAX_TILES, tileCount, ZONES } from '../src/domain/zones.ts';
import { fmtDateTime } from '../src/domain/format.ts';
import { CTX, FakeServer, fix, fixes, newTrip, phone, T0 } from './helpers.ts';

const OK: PhoneState = { permission: 'SIEMPRE', servicesOn: true, online: true, batteryPct: 80, charging: false };
const setup = () => {
  const p = phone(new FakeServer()), rec = new Recorder(p.store);
  rec.phone = OK;
  const at = (i: number) => { p.clock.ms = T0 + i * 10_000; };
  const go = (from: number, n: number) => { for (let i = from; i < from + n; i++) { at(i); rec.record([fix(i)], CTX); } };
  const kinds = (id: string) => p.store.events(id).map((e) => e.kind).reverse();
  return { ...p, rec, at, go, kinds };
};

test('no hay dos viajes activos, ni con doble toque', () => {
  const { store } = setup();
  store.startTrip(newTrip());
  assert.throws(() => store.startTrip(newTrip()), { code: 'VIAJE_ACTIVO' });
  assert.throws(() => store.db.run(`INSERT INTO trips(id, driver_id, truck_id, plate, started_ms, odometer_start_km, active, payload) VALUES ('x','d','t','p',1,1,1,'{}')`), /UNIQUE/);
  assert.equal(store.db.all('SELECT 1 FROM trips').length, 1);
});

test('finalizar dos veces deja un solo fin', () => {
  const { store } = setup(), t = store.startTrip(newTrip());
  store.finishTrip(t.id, 1010, null);
  assert.throws(() => store.finishTrip(t.id, 2000, null), { code: 'SIN_VIAJE' });
  assert.equal(store.trip(t.id)!.odometer_end_km, 1010);
});

test('sin viaje activo no se guarda ninguna ubicación', () => {
  const { store, rec, go } = setup();
  go(0, 5);
  assert.equal(store.db.all('SELECT 1 FROM points').length, 0);
  const t = store.startTrip(newTrip());
  go(5, 5);
  store.finishTrip(t.id, 1010, null);
  go(11, 5);
  assert.equal(store.points(t.id).length, 5);
  assert.equal(rec.lastFix!.t, fix(15).t);
});

test('una ubicación entregada dos veces por el sistema se guarda una vez', () => {
  const { store, rec, at } = setup(), t = store.startTrip(newTrip());
  at(3);
  rec.record(fixes(0, 3), CTX);
  rec.record(fixes(0, 3), CTX);
  assert.deepEqual(store.points(t.id).map((p) => p.seq), [1, 2, 3]);
});

test('ubicación entregada tarde, ya finalizado el viaje: se guarda y actualiza lastSeq', () => {
  const { store, rec, at } = setup(), t = store.startTrip(newTrip());
  at(5);
  rec.record(fixes(0, 4), CTX);
  store.finishTrip(t.id, 1010, null);
  rec.record([fix(4)], CTX);
  assert.equal(store.points(t.id).length, 5);
  assert.equal(JSON.parse(store.db.all<{ payload: string }>('SELECT payload FROM finishes')[0]!.payload).lastSeq, 5);
});

test('posición vieja guardada por el sistema: no entra al viaje nuevo', () => {
  const { store, rec, at } = setup(), t = store.startTrip(newTrip({ startFix: fix(0) }));
  at(1);
  rec.record([{ ...fix(0), t: T0 - 3600_000, lat: -27 }, fix(0), fix(1)], CTX);
  assert.deepEqual(store.points(t.id).map((p) => p.t_ms), [fix(0).t, fix(1).t]);
});

test('salida sin señal: la posición que el teléfono ya tenía no entra, la nueva sí', () => {
  const { store, rec, at } = setup(), old = { ...fix(0), t: T0 - 3600_000, lat: -27 }, t = store.startTrip(newTrip({ startFix: null, afterMs: old.t + 1 }));
  at(1);
  rec.record([old, fix(0), fix(1)], CTX);
  assert.deepEqual(store.points(t.id).map((p) => p.t_ms), [fix(0).t, fix(1).t]);
});

test('GPS apagado no se informa como permiso negado', () => {
  const s = setup(), t = s.store.startTrip(newTrip());
  s.go(0, 2);
  s.rec.check({ ...OK, servicesOn: false, permission: 'NEGADO' });
  assert.deepEqual(s.kinds(t.id), ['GPS_PERDIDO']);
});

test('reloj del teléfono dos horas adelantado: no se descarta ningún punto', () => {
  const { store, rec, clock } = setup();
  clock.ms = T0 + 7200_000;
  const t = store.startTrip(newTrip({ startFix: fix(0) }));
  rec.record(fixes(0, 20), CTX);
  assert.equal(store.points(t.id).length, 20);
  clock.ms = T0; // y si después se corrige, el fin no queda antes del inicio
  assert.equal(store.finishTrip(t.id, 1010, null).finished_ms, T0 + 7200_000);
});

test('la distancia en vivo coincide con la del motor y sobrevive a reabrir la app', () => {
  const { store, go, db, clock } = setup(), t = store.startTrip(newTrip());
  go(0, 60);
  const mid = store.distanceM(t.id);
  assert.ok(mid > 10_000, String(mid));
  go(60, 60);
  const reopened = new Store(db, { now: clock.now, uuid: store.deps.uuid });
  const all = db.all<{ payload: string }>('SELECT payload FROM points ORDER BY seq').map((r) => JSON.parse(r.payload) as GpsPoint);
  assert.equal(reopened.distanceM(t.id), processTrack(all, DEFAULT_TRACKING).distanceM);
  db.run(`UPDATE accumulators SET snapshot = '{"roto":1}'`);
  assert.equal(new Store(db, { now: clock.now, uuid: store.deps.uuid }).distanceM(t.id), processTrack(all, DEFAULT_TRACKING).distanceM);
});

test('detenido guarda menos puntos y vuelve al ritmo normal en cuanto se mueve', () => {
  const { store, rec, at } = setup(), t = store.startTrip(newTrip());
  for (let i = 0; i < 60; i++) { at(i); rec.record([fix(i, { speedMps: 0, lat: -25.3 })], CTX); }
  assert.equal(store.points(t.id).length, 12); // uno cada 50-60 s en 10 min
  const n = store.points(t.id).length;
  at(61); rec.record([fix(61)], CTX);
  at(62); rec.record([fix(62)], CTX);
  assert.equal(store.points(t.id).length, n + 2);
});

test('sin velocidad informada se guarda al ritmo de movimiento', () => {
  const { store, rec, at } = setup(), t = store.startTrip(newTrip());
  for (let i = 0; i < 10; i++) { at(i); rec.record([fix(i, { speedMps: null })], CTX); }
  assert.equal(store.points(t.id).length, 10);
});

test('intervalo pedido al sistema: nunca el de detenido; con batería baja se espacia sin llegar a hueco', () => {
  assert.equal(systemIntervalS(UNKNOWN_PHONE, DEFAULT_TRACKING), 10);
  assert.equal(systemIntervalS({ ...OK, batteryPct: 10 }, DEFAULT_TRACKING), 30);
  assert.equal(systemIntervalS({ ...OK, batteryPct: 10, charging: true }, DEFAULT_TRACKING), 10);
});

test('GPS e internet se informan por separado, un evento por cambio', () => {
  const s = setup(), t = s.store.startTrip(newTrip());
  s.go(0, 3);
  s.rec.check({ ...OK, online: false }); s.rec.check({ ...OK, online: false });
  s.go(3, 3);
  assert.deepEqual(s.kinds(t.id), ['RED_PERDIDA']);
  assert.equal(s.rec.gpsState(), 'OK');
  s.at(5 + 13); // 130 s sin ubicaciones
  s.rec.check({ ...OK, online: false }); s.rec.check({ ...OK, online: false });
  assert.equal(s.rec.gpsState(), 'SIN_SENAL');
  assert.deepEqual(s.kinds(t.id), ['RED_PERDIDA', 'GPS_PERDIDO']);
  s.go(19, 2);
  s.rec.check(OK);
  assert.deepEqual(s.kinds(t.id), ['RED_PERDIDA', 'GPS_PERDIDO', 'GPS_RECUPERADO', 'RED_RECUPERADA']);
  assert.equal(s.store.points(t.id).length, 8);
});

test('corte de GPS con la pantalla bloqueada: se anota al volver, con la hora del último punto', () => {
  const s = setup(), t = s.store.startTrip(newTrip());
  s.go(0, 3);
  s.go(60, 1);
  const ev = s.store.events(t.id).reverse();
  assert.deepEqual(ev.map((e) => [e.kind, e.occurredAt]), [['GPS_PERDIDO', new Date(fix(2).t).toISOString()], ['GPS_RECUPERADO', new Date(fix(60).t).toISOString()]]);
});

test('GPS impreciso se distingue de GPS sin señal, y ubicación apagada se informa', () => {
  const s = setup(), t = s.store.startTrip(newTrip());
  s.rec.record([fix(0, { accuracyM: 300 })], CTX);
  assert.equal(s.rec.gpsState(), 'IMPRECISO');
  s.rec.check({ ...OK, servicesOn: false });
  assert.equal(s.rec.gpsState(), 'SIN_SENAL');
  assert.match(s.store.events(t.id)[0]!.note!, /apagada/);
});

test('permiso revocado: un solo evento, y no se confunde con pérdida de GPS', () => {
  const s = setup(), t = s.store.startTrip(newTrip());
  s.go(0, 2);
  s.at(40);
  s.rec.check({ ...OK, permission: 'NEGADO' }); s.rec.check({ ...OK, permission: 'NEGADO' });
  assert.deepEqual(s.kinds(t.id), ['PERMISO_REVOCADO']);
});

test('reabrir con viaje activo: APP_REINICIADA una vez, con el hueco, sin inventar pérdida de GPS', () => {
  const s = setup(), t = s.store.startTrip(newTrip());
  s.go(0, 3);
  for (const order of ['pantalla', 'tarea']) {
    s.clock.add(1800);
    const rec = new Recorder(s.store), t2 = s.clock.ms;
    rec.phone = OK;
    if (order === 'pantalla') rec.check(OK);
    rec.record([{ ...fix(500), t: t2 }], CTX);
    rec.check(OK);
    const ev = s.store.events(t.id);
    assert.equal(ev[0]!.kind, 'APP_REINICIADA');
    assert.match(ev[0]!.note!, /30 min sin registro/);
  }
  assert.deepEqual(s.kinds(t.id), ['APP_REINICIADA', 'APP_REINICIADA']);
  assert.equal(s.store.points(t.id).length, 5);
});

test('purga: solo lo confirmado, de viajes cerrados y pasada la retención', async () => {
  const s = setup(), a = s.store.startTrip(newTrip());
  s.go(0, 10);
  s.store.finishTrip(a.id, 1010, null);
  s.clock.add(60 * 86_400);
  s.store.purge(30);
  assert.equal(s.store.points(a.id).length, 10, 'sin sincronizar no se borra aunque sea viejo');
  await s.engine.sync({ force: true });
  assert.equal(s.store.purge(30), 0, 'recién confirmado');
  const b = s.store.startTrip(newTrip({ odometerStartKm: 1010 }));
  s.store.addPoints(b.id, fixes(1000, 5), CTX);
  await s.engine.sync({ force: true });
  s.clock.add(31 * 86_400);
  assert.equal(s.store.purge(30), 10);
  assert.equal(s.store.points(a.id).length, 0);
  assert.equal(s.store.points(b.id).length, 5, 'viaje en curso');
  assert.equal(s.store.trips(a.driver_id).length, 2, 'el viaje sigue en el historial');
});

test('viaje adoptado del servidor: no reenvía el inicio y sí puntos y fin', async () => {
  const server = new FakeServer(), p = phone(server), id = 'a0000000-0000-4000-8000-000000000009';
  server.starts.set(id, {});
  p.store.adoptTrip({ id, driverId: newTrip().driverId, truckId: newTrip().truckId, plate: 'ABC123', startedAt: new Date(T0).toISOString(), odometerStartKm: 1000, origin: null, destination: null });
  p.store.addPoints(id, fixes(0, 3), CTX);
  p.store.finishTrip(id, 1010, null);
  assert.equal(await p.engine.sync(), 'AL_DIA');
  assert.deepEqual(server.received.map((b) => [b.starts.length, b.points.length, b.finishes.length]), [[0, 3, 1]]);
});

test('odómetro: lo ambiguo no se adivina', () => {
  for (const [raw, want] of [['123456', 123456], ['123.456', 123456], ['1.234.567', 1234567], ['123.456,7', 123456.7], ['123456,7', 123456.7], ['123456.7', 123456.7], [' 98 000 ', 98000],
    ['', null], ['12.34', null], ['1234.567', null], ['12,34', null], ['-5', null], ['1e5', null], ['99999999', null]] as const) assert.equal(parseOdometer(raw), want, raw);
});

test('odómetro: menor al de referencia o muy distinto del GPS pide confirmar', () => {
  assert.equal(checkStart(999, 1000).ok, false);
  assert.equal(checkStart(1000, 1000).ok, true);
  assert.equal(checkStart(5, null).ok, true);
  assert.equal(checkStart(10_000, 1000).ok, false);
  assert.equal(checkEnd(990, 1000, 0).ok, false);
  assert.equal(checkEnd(1370, 1000, 365_000).ok, true);
  assert.equal(checkEnd(1370, 1000, 120_000).ok, false);
});

test('zonas del mapa: dentro del límite de OpenFreeMap y cubren las ciudades principales', () => {
  for (const z of ZONES) assert.ok(tileCount(z) <= MAX_TILES, `${z.name}: ${tileCount(z)}`);
  const cities: Record<string, [number, number]> = {
    Asunción: [-57.58, -25.28], 'Ciudad del Este': [-54.61, -25.51], Encarnación: [-55.87, -27.33], 'Pedro Juan Caballero': [-55.73, -22.55], Concepción: [-57.43, -23.41], Villarrica: [-56.44, -25.78],
    'Coronel Oviedo': [-56.44, -25.44], Pilar: [-58.3, -26.86], 'San Juan Bautista': [-57.15, -26.67], Caacupé: [-57.14, -25.39], 'Salto del Guairá': [-54.31, -24.06], 'San Estanislao': [-56.44, -24.66],
    'Villa Hayes': [-57.52, -25.1], 'Pozo Colorado': [-58.8, -23.49], Filadelfia: [-60.03, -22.35], 'Mariscal Estigarribia': [-60.62, -22.03], 'Fuerte Olimpo': [-57.87, -21.04], Caazapá: [-56.37, -26.2], Paraguarí: [-57.15, -25.62], 'Bahía Negra': [-58.17, -20.23],
  };
  for (const [n, [lon, lat]] of Object.entries(cities)) assert.ok(ZONES.some((z) => z.maxZoom >= 12 && lon >= z.bounds[0] && lon <= z.bounds[2] && lat >= z.bounds[1] && lat <= z.bounds[3]), n);
});

test('la hora se muestra en UTC-3', () => {
  assert.equal(fmtDateTime(Date.parse('2026-07-01T02:05:00Z')), '30/06/2026 23:05');
});
