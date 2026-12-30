import assert from 'node:assert/strict';
import { test } from 'node:test';
import { haversineM } from '@alas/core/gps';
import type { PointRow } from '../src/data/store.ts';
import { placeAt } from '../src/domain/place.ts';
import { nextNeed } from '../src/domain/ready.ts';
import type { PhoneState } from '../src/domain/recorder.ts';
import { along, rest } from '../src/domain/along.ts';
import { Trail } from '../src/domain/track.ts';
import type { Pt, StreetAsk } from '../src/domain/track.ts';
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
const CFG = { gapMs: 90_000, maxAccuracyM: 100 };
const trail = (all: PointRow[], t = new Trail('v', CFG)) => { t.sync(all.at(-1) ?? null, () => all); return t; };
/** Contesta como el servidor: cada punto corrido 1 m al este, con una esquina en el medio. */
const streets = (a: StreetAsk): Pt[][] => a.points.map(([lat, lon], i) => (i ? [[lon + 0.0002, lat], [lon + 0.00001, lat]] : [[lon + 0.00001, lat]]));
test('el recorrido crece punto a punto sin releer el viaje, y termina en el último', () => {
  const all: PointRow[] = [], t = new Trail('v', CFG); let reads = 0;
  for (let i = 1; i <= 200; i++) { all.push(pt(i)); t.sync(all.at(-1)!, () => { reads++; return all; }); }
  assert.equal(reads, 1); assert.deepEqual(t.lines()[0]!.at(-1), [all.at(-1)!.lon, all.at(-1)!.lat]);
  const line = t.lines()[0]!; assert.deepEqual(line[0], [pt(1).lon, pt(1).lat]); assert.ok(line.length <= 200);
  all.push(pt(201), pt(202)); t.sync(all.at(-1)!, () => { reads++; return all; }); assert.equal(reads, 2, 'si falta uno, lee de nuevo');
});
test('un corte de señal no se une con una recta, y un punto impreciso no se dibuja', () => {
  const all = [pt(1), pt(2), pt(3)], t = trail(all);
  all.push(pt(4, { accuracy_m: 900 })); trail(all, t);
  assert.equal(t.lines().length, 1); assert.deepEqual(t.lines()[0]!.at(-1), [pt(3).lon, pt(3).lat]);
  assert.deepEqual(t.spot(all.at(-1)!), { lat: pt(3).lat, lon: pt(3).lon, via: [] }, 'el camión tampoco salta');
  const alone = pt(4, { accuracy_m: 900, t_ms: 400_000 }); assert.equal(t.spot(alone).lat, alone.lat, 'sin otra reciente, vale esa');
  for (const p of [pt(5, { t_ms: 500_000 }), pt(6, { t_ms: 505_000 })]) { all.push(p); trail(all, t); }
  assert.equal(t.lines().length, 2); assert.equal(new Trail('otro', CFG).lines().length, 0);
});
test('con internet el recorrido y el camión van por la calle, y lo nuevo se pregunta con lo anterior', () => {
  const all = Array.from({ length: 30 }, (_, i) => pt(i + 1)), t = trail(all), first = t.ask()!;
  assert.deepEqual([first.from, first.points.length], [0, 30]); t.answer(first, streets(first)); assert.equal(t.ask(), null);
  assert.equal(t.lines()[0]!.length, 59); const s = t.spot(all.at(-1)!); assert.equal(s.lon, +(pt(30).lon + 0.00001).toFixed(6)); assert.equal(s.via.length, 1);
  all.push(pt(31)); trail(all, t); assert.deepEqual(t.spot(all.at(-1)!), { lat: pt(31).lat, lon: pt(31).lon, via: [] }, 'mientras no responde, el GPS');
  const more = t.ask()!; assert.deepEqual([more.from, more.points.length], [16, 15]); t.answer(more, streets(more)); assert.equal(t.ask(), null); assert.equal(t.lines()[0]!.length, 61);
});
test('un día entero sin internet se corrige por partes al volver, primero lo último', () => {
  const all = Array.from({ length: 1500 }, (_, i) => pt(i + 1, { t_ms: (i + 1) * 5000 + (i >= 700 ? 600_000 : 0) })), t = trail(all); let asks = 0;
  assert.equal(t.ask()!.run, 1);
  for (let a = t.ask(); a; a = t.ask()) { assert.ok(a.points.length <= 400 && ++asks < 10); t.answer(a, streets(a)); }
  assert.equal(t.lines().length, 2); assert.ok(t.lines().every((l) => l.length > 100)); assert.equal(t.lines()[1]!.at(-1)![0], +(pt(1500).lon + 0.00001).toFixed(6));
  const wrong = trail(all.slice(0, 5)), q = wrong.ask()!; wrong.answer(q, [[]]); assert.equal(wrong.ask()!.from, 0, 'una respuesta que no coincide no se usa');
});
test('el camión avanza por la esquina y no vuelve a una que ya pasó', () => {
  const p = along([[-57.6, -25.3], [-57.599, -25.3], [-57.599, -25.301]]);
  assert.deepEqual([p(0).lon, p(1).lat], [-57.6, -25.301]); assert.ok(Math.abs(p(0.3).lat + 25.3) < 1e-9); assert.equal(Math.round(p(0.2).course!), 90); assert.equal(Math.round(p(0.9).course!), 180);
  assert.equal(along([[-57.6, -25.3], [-57.6, -25.3]])(0.5).course, null);
  const line: Pt[] = [[-57.6, -25.3], [-57.599, -25.3], [-57.599, -25.301]]; assert.equal(rest(line, [-57.6001, -25.3]).length, 3); assert.equal(rest(line, [-57.5995, -25.30001]).length, 2); assert.equal(rest(line, [-57.599, -25.3006]).length, 1); assert.equal(rest([line[0]!], line[1]!).length, 1);
});
