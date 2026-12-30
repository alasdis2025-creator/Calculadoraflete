import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { metersApart } from '../src/geo.ts';
import { roadOf } from '../src/roads-build.ts';
import { packRoads, Roads, roadService, unpackRoads } from '../src/roads.ts';
import { setup } from './helpers.ts';
import type { Env } from './helpers.ts';

// Esquinas cada 0,01°:   0 ─ 1 ─ 2     Arriba (3-4-5) es ruta rápida; 0-1-2 es calle lenta; 1→4 es de una sola mano.
//                        │   ↓   │     6-7 está suelta: no lleva a ningún lado.
//                        3 ═ 4 ═ 5
const V: [number, number][] = [[-25.30, -57.60], [-25.30, -57.59], [-25.30, -57.58], [-25.31, -57.60], [-25.31, -57.59], [-25.31, -57.58], [-25.40, -57.40], [-25.40, -57.39]];
const E: [number, number, number, number][] = [[0, 1, 10, 3], [1, 2, 10, 3], [0, 3, 40, 3], [2, 5, 40, 3], [3, 4, 80, 3], [4, 5, 80, 3], [1, 4, 40, 1], [6, 7, 40, 3]];
const net = () => packRoads({ vLat: Int32Array.from(V, (v) => Math.round(v[0] * 1e6)), vLon: Int32Array.from(V, (v) => Math.round(v[1] * 1e6)), from: Int32Array.from(E, (e) => e[0]), to: Int32Array.from(E, (e) => e[1]), len: Float32Array.from(E, ([a, b]) => metersApart(...V[a]!, ...V[b]!)), speed: Uint8Array.from(E, (e) => e[2]), ways: Uint8Array.from(E, (e) => e[3]), start: Int32Array.from({ length: E.length + 1 }, (_, i) => i * 2), shape: Int32Array.from(E.flatMap(([a, b]) => [...V[a]!, ...V[b]!].map((x) => Math.round(x * 1e6)))) });
const at = (i: number, dLat = 0, dLon = 0) => ({ lat: V[i]![0] + dLat, lon: V[i]![1] + dLon }), roads = new Roads(unpackRoads(net().file));
const sum = (l: [number, number][]) => l.slice(1).reduce((s, p, i) => s + metersApart(l[i]![1], l[i]![0], p[1], p[0]), 0);

test('la red conserva solo lo conectado y se guarda y lee igual', () => { const n = net(); assert.deepEqual([n.edges, n.vertices], [7, 6]); assert.throws(() => unpackRoads(n.file.subarray(0, 200)), /dañada/); });
test('elige lo más rápido, no lo más corto, y la línea mide lo que dice', () => {
  const p = roads.route(at(0), at(2))!; assert.ok(p);
  assert.ok(p.line.some(([lon, lat]) => Math.abs(lat + 25.31) < 1e-6 && Math.abs(lon + 57.59) < 1e-6), 'va por la ruta de abajo');
  assert.ok(Math.abs(sum(p.line) - p.distanceM) < 2, `${sum(p.line)} ${p.distanceM}`);
});
test('respeta la mano única', () => {
  const down = roads.route(at(1, -0.0005), at(4))!, up = roads.route(at(4), at(1, -0.0005))!;
  assert.ok(down.distanceM < 1_200); assert.ok(up.distanceM > 3_000, `en contramano serían ${up.distanceM}`);
});
test('sale y llega a mitad de cuadra, también dentro del mismo tramo', () => {
  const p = roads.route(at(3, 0.0001, 0.002), at(3, 0.0001, 0.006))!; assert.ok(Math.abs(p.distanceM - 402) < 5, String(p.distanceM)); assert.ok(p.line[0]![0] < p.line.at(-1)![0]);
  const back = roads.route(at(3, 0, 0.006), at(3, 0, 0.002))!; assert.ok(Math.abs(back.distanceM - 402) < 5); assert.ok(back.line[0]![0] > back.line.at(-1)![0]);
});
test('andando para un lado no manda a pegar la vuelta en el lugar si hay cómo seguir', () => { const p = roads.route(at(3, 0, 0.005), at(0, -0.002), 90)!; assert.ok(p.line[1]![0] > p.line[0]![0], 'sigue hacia el este'); });
test('lejos de toda calle no hay trayecto: nunca una recta', () => { assert.equal(roads.route({ lat: -22, lon: -60 }, at(2)), null); assert.equal(roads.route(at(0), at(6)), null); });
test('qué calles sirven para un camión', () => {
  const r = (t: Record<string, string>) => roadOf(new Map(Object.entries(t)));
  assert.equal(r({ highway: 'footway' }), null); assert.equal(r({ highway: 'primary', hgv: 'no' }), null); assert.equal(r({ highway: 'service', access: 'private' }), null);
  assert.deepEqual(r({ highway: 'residential', oneway: '-1' }), { speed: 22, forward: false, back: true });
  assert.deepEqual(r({ highway: 'primary', junction: 'roundabout' }), { speed: 65, forward: true, back: false });
  assert.ok(r({ highway: 'secondary', surface: 'dirt' })!.speed < r({ highway: 'secondary' })!.speed); assert.equal(r({ highway: 'trunk', maxspeed: '40' })!.speed, 36);
});

let dir: string, e: Env;
before(async () => { dir = await mkdtemp(join(tmpdir(), 'calles-')); await writeFile(join(dir, 'red.bin'), net().file); e = await setup(null, { roadsFile: join(dir, 'red.bin') }); });
after(async () => { await e.close(); await rm(dir, { recursive: true, force: true }); });
test('el servidor lo calcula en un hilo aparte, varios a la vez, y sin la red lo avisa', async () => {
  const url = `/geo/route?from=${at(0).lat},${at(0).lon}&to=${at(2).lat},${at(2).lon}`, [a, b] = await Promise.all([e.ok('admin', 'GET', url), e.ok('admin', 'GET', url)]);
  assert.equal(a.ready, true); assert.ok(a.path.distanceM > 4_000 && a.path.line.length >= 4); assert.deepEqual(a, b);
  assert.deepEqual(await e.ok('admin', 'GET', `/geo/route?from=-22,-60&to=${at(2).lat},${at(2).lon}`), { ready: true, path: null });
  assert.equal((await e.call('admin', 'GET', '/geo/route?from=x&to=1,2')).status, 400);
  assert.deepEqual(await roadService(join(dir, 'no-esta.bin')).route(at(0), at(2), null), { ready: false });
});
