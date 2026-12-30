import assert from 'node:assert/strict';
import { test } from 'node:test';
import { haversineM } from '@alas/core/gps';
import type { PointRow } from '../src/data/store.ts';
import { placeAt } from '../src/domain/place.ts';
import { nextNeed } from '../src/domain/ready.ts';
import type { PhoneState } from '../src/domain/recorder.ts';
import { grow, segments } from '../src/domain/track.ts';
import type { Drawn } from '../src/domain/track.ts';
import { findTrucks, sizeOf, suggested } from '../src/domain/truck.ts';
import { zoneAt } from '../src/domain/zones.ts';

const PHONE: PhoneState = { permission: 'SIEMPRE', servicesOn: true, online: true, batteryPct: 80, charging: false, precise: true, notif: true, saver: false };
test('dejar algo para después salta el aviso, pero no lo que impide registrar', () => {
  const p: PhoneState = { ...PHONE, notif: false, saver: true };
  assert.equal(nextNeed(p, ['AVISOS'])?.id, 'BATERIA');
  assert.equal(nextNeed(p, ['AVISOS', 'BATERIA']), null);
  assert.equal(nextNeed({ ...PHONE, servicesOn: false }, ['GPS'])?.id, 'GPS');
});
test('la zona del mapa es la de más detalle donde está el teléfono', () => {
  assert.equal(zoneAt({ lat: -25.28, lon: -57.6 }).id, 'asuncion');
  assert.equal(zoneAt({ lat: -25.51, lon: -54.61 }).id, 'este');
  assert.equal(zoneAt(null).id, 'asuncion');
  assert.equal(zoneAt({ lat: 10, lon: 10 }).id, 'asuncion');
});
const trucks = [{ id: 'a', plate: 'AAA111', model: 'Móvil Único', brand: 'Scania' }, { id: 'b', plate: 'SINCHAPA2', model: 'Tigre 08', mine: true }, { id: 'c', plate: 'CCC333' }];
test('viene elegido el que asignó la oficina o el único; si otro lo está usando, se elige a mano', () => {
  assert.equal(suggested(trucks), 'b'); assert.equal(suggested([trucks[0]!, { ...trucks[1]!, inUse: true }]), null);
  assert.equal(suggested([trucks[2]!]), 'c'); assert.equal(suggested([]), null);
});
test('se busca por nombre, chapa o marca, sin acentos', () => {
  const ids = (q: string) => findTrucks(trucks, q).map((k) => k.id);
  assert.deepEqual(ids('movil unico'), ['a']); assert.deepEqual(ids('ccc'), ['c']); assert.deepEqual(ids('scania'), ['a']); assert.deepEqual(ids(''), ['a', 'b', 'c']); assert.deepEqual(ids('zzz'), []);
});
test('un servidor anterior no manda el tamaño: sale del tipo', () => {
  assert.equal(sizeOf({ size: 'ABIERTO', vehicleType: 'FURGON' }), 'ABIERTO'); assert.equal(sizeOf({ vehicleType: 'FURGON' }), 'CHICO'); assert.equal(sizeOf(undefined), 'GRANDE');
});
test('la salida es el lugar donde está parado, y si no está en ninguno queda vacía', () => {
  const near = { id: '1', lat: -25.3, lon: -57.6, radiusM: 200 }, wide = { id: '2', lat: -25.301, lon: -57.6, radiusM: 150 };
  assert.ok(haversineM(near, wide) < 150);
  assert.equal(placeAt([wide, near], near)?.id, '1'); assert.equal(placeAt([near], { lat: -25.4, lon: -57.6 }), null); assert.equal(placeAt([near], null), null);
});

const pt = (seq: number, o: Partial<PointRow> = {}): PointRow => ({ seq, t_ms: seq * 5000, lat: -25.3 - seq * 0.0005, lon: -57.6 + (seq % 2) * 0.0004, speed_mps: 10, accuracy_m: 8, ...o });
test('el recorrido crece punto a punto sin releer el viaje, y termina igual que dibujado de una vez', () => {
  const all: PointRow[] = []; let was: Drawn | null = null, reads = 0;
  for (let i = 1; i <= 200; i++) { all.push(pt(i)); was = grow(was, 'v', all.at(-1)!, () => { reads++; return all; }, 90_000, 100); }
  assert.ok(reads < 8, `leyó ${reads} veces`);
  assert.deepEqual(was!.lines[0]!.at(-1), [all.at(-1)!.lon, all.at(-1)!.lat]);
  assert.deepEqual(grow({ ...was!, raw: 60 }, 'v', (all.push(pt(201)), all.at(-1)!), () => all, 90_000, 100).lines, segments(all, 90_000, 100));
});
test('un corte de señal no se une con una recta, y un punto impreciso no se dibuja', () => {
  const all = [pt(1), pt(2), pt(3)]; let was = grow(null, 'v', all.at(-1)!, () => all, 90_000, 100);
  all.push(pt(4, { accuracy_m: 900 })); was = grow(was, 'v', all.at(-1)!, () => assert.fail('no hace falta'), 90_000, 100);
  assert.equal(was.lines.length, 1); assert.deepEqual(was.lines[0]!.at(-1), [pt(3).lon, pt(3).lat]);
  for (const p of [pt(5, { t_ms: 500_000 }), pt(6, { t_ms: 505_000 })]) { all.push(p); was = grow(was, 'v', p, () => all, 90_000, 100); }
  assert.equal(was.lines.length, 2);
  assert.equal(grow(was, 'otro', null, () => [], 90_000, 100).lines.length, 0, 'otro viaje empieza limpio');
});
