import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leftOn, tripNotice } from '../src/domain/notice.ts';
import type { NoticeTrip } from '../src/domain/notice.ts';

const TRIP: NoticeTrip = { destination: 'Encarnación', startedMs: 1000, distanceM: 82_400, truck: 'ALAS TRIPLE EJE', size: 'GRANDE' };
const PATH = { distanceM: 200_000, durationS: 7200, line: [[-57, -25], [-56, -25], [-55, -25]] as [number, number][] };
const at = (lon: number, lat = -25) => ({ lat, lon, accuracyM: 10 });

test('la notificación dice a dónde va, con qué camión y cuánto hizo', () => {
  const n = tripNotice(TRIP, null);
  assert.deepEqual([n.title, n.body, n.more, n.progress, n.startedMs, n.size], ['En viaje a Encarnación', 'ALAS TRIPLE EJE · 82,4 km recorridos', null, null, 1000, 'GRANDE']);
  assert.equal(tripNotice({ ...TRIP, destination: null }, null).title, 'En viaje');
});
test('con trayecto muestra lo que falta; fuera del trayecto no inventa', () => {
  const left = leftOn(PATH, at(-56), 0)!;
  assert.equal(left.pct, 50); assert.equal(tripNotice(TRIP, left).more, 'Faltan 100,0 km · 1 h 00 min aprox.'); assert.equal(tripNotice(TRIP, left).progress, 50);
  assert.equal(leftOn(PATH, at(-56, -25.2), 0), null, 'a 22 km de la ruta'); assert.equal(leftOn(null, at(-56), 0), null); assert.equal(leftOn(PATH, null, 0), null);
  assert.equal(tripNotice(TRIP, leftOn(PATH, at(-55), 200_000)).more, 'Llegaste al destino');
});
test('con el GPS apagado avisa eso y nada más', () => {
  const n = tripNotice(TRIP, leftOn(PATH, at(-56), 0), true);
  assert.equal(n.title, 'El GPS está apagado'); assert.equal(n.more, null); assert.equal(n.progress, null);
});
