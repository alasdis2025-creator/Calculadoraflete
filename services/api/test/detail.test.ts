import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { classOf, detailTiles, distill, inParaguay, writeTile } from '../src/detail.ts';
import { setup, type Env } from './helpers.ts';

const box = (x: number, y: number) => [[{ x, y }, { x: x + 10, y }, { x: x + 10, y: y + 8 }, { x, y: y + 8 }, { x, y }]];
const shop = (x: number, tags: Record<string, string | number>) => ({ type: 1 as const, rings: [[{ x, y: 5 }]], tags: { operating_status: 'open', confidence: 0.9, basic_category: 'restaurant', ...tags } });
const buildings = writeTile([{ name: 'building', extent: 4096, shapes: [
  { type: 3, rings: box(100, 200), tags: { '@geometry_source': 'Google Open Buildings', height: 6.24 } }, { type: 3, rings: box(-20, 40), tags: { '@geometry_source': 'Microsoft ML Buildings' } }, { type: 3, rings: box(300, 300), tags: { '@geometry_source': 'OpenStreetMap' } },
] }]);
const places = writeTile([{ name: 'place', extent: 4096, shapes: [
  shop(10, { '@name': 'Parrilla Ñandutí', phones: '0981 000 000', emails: 'x@example.com' }), shop(20, { '@name': 'Ya está', confidence: 0.95 }), shop(30, { '@name': 'Dudoso', confidence: 0.3 }),
  shop(40, { '@name': 'Cerrado', operating_status: 'permanently_closed' }), shop(50, { '@name': 'Sin rubro', basic_category: 'professional_service' }), shop(60, { '@name': 'Surtidor', basic_category: 'gas_station', confidence: 0.99 }),
] }]);
const osm = writeTile([{ name: 'poi', extent: 4096, shapes: [{ type: 1, rings: [[{ x: 1, y: 1 }]], tags: { name: 'YA ESTA' } }] }]);
const open = (b: Buffer) => new VectorTile(new PbfReader(b)).layers;

test('suma las casas que faltan y no repite las de OpenStreetMap', () => {
  const l = open(distill(buildings, places, osm))['casas']!;
  assert.equal(l.length, 2);
  assert.deepEqual({ ...l.feature(0).properties }, { alto: 6.2 });
  assert.deepEqual(l.feature(0).loadGeometry()[0]!.map((p) => [p.x, p.y]), box(100, 200)[0]!.map((p) => [p.x, p.y]));
  assert.deepEqual(l.feature(1).loadGeometry()[0]!.map((p) => [p.x, p.y]), box(-20, 40)[0]!.map((p) => [p.x, p.y]));
});
test('de los negocios pasan solo nombre y rubro: ni teléfonos ni correos, ni dudosos, cerrados o repetidos', () => {
  const l = open(distill(buildings, places, osm))['negocios']!;
  assert.deepEqual(Array.from({ length: l.length }, (_, i) => ({ ...l.feature(i).properties })), [{ name: 'Surtidor', class: 'fuel', rank: 1 }, { name: 'Parrilla Ñandutí', class: 'restaurant', rank: 2 }]);
});
test('rubros', () => {
  for (const [a, b] of [['gas_station', 'fuel'], ['dental_clinic', 'dentist'], ['casual_eatery', 'restaurant'], ['christian_place_of_worship', 'place_of_worship'], ['food_and_beverage_store', 'grocery'], ['electronics_store', 'shop'], ['automotive_service', 'car'], ['sporting_goods_store', 'shop'], ['hotel', 'lodging'], ['bar', 'bar'], ['real_estate_service', null], ['undefined', null]] as const) assert.equal(classOf(a), b, a);
});
test('solo Paraguay y un solo nivel', () => { assert.ok(inParaguay(14, 5573, 9384)); assert.ok(!inParaguay(14, 8000, 6000)); assert.ok(!inParaguay(13, 2786, 4692)); });

let dir: string, e: Env, asked = 0, down = false;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mapa-'));
  e = await setup(null, { detailDir: dir, detailSource: { read: async () => { asked++; if (down) throw new Error('caído'); return [buildings, places, osm]; } } });
});
after(async () => { await e.close(); await rm(dir, { recursive: true, force: true }); });

test('el mapa la pide sin sesión, se guarda en el disco y no se vuelve a bajar', async () => {
  const [a, b] = await Promise.all([e.call(null, 'GET', '/mapa/detalle/14/5573/9384'), e.call(null, 'GET', '/mapa/detalle/14/5573/9384')]);
  assert.equal(a.status, 200); assert.equal(b.status, 200); assert.equal(asked, 1);
  assert.equal(open(gunzipSync(a.raw))['casas']!.length, 2);
  await e.call(null, 'GET', '/mapa/detalle/14/5573/9384'); assert.equal(asked, 1);
  assert.deepEqual(await readdir(join(dir, '14', '5573')), ['9384.mvt.gz']);
});
test('afuera del país, u Overture caído: vacío, sin error y sin insistir', async () => {
  assert.equal((await e.call(null, 'GET', '/mapa/detalle/14/1/1')).status, 204); assert.equal(asked, 1);
  down = true;
  assert.equal((await e.call(null, 'GET', '/mapa/detalle/14/5574/9384')).status, 204); assert.equal((await e.call(null, 'GET', '/mapa/detalle/14/5575/9384')).status, 204); assert.equal(asked, 2);
  assert.equal((await e.call(null, 'GET', '/mapa/detalle/14/5573/9384')).status, 200);
});
test('lo guardado viejo se sigue mostrando si no se puede renovar', async () => {
  let ok = true; const get = detailTiles(dir, { read: async () => { if (!ok) throw new Error('caído'); return [buildings, places, osm]; } }, () => Date.now() + 200 * 86_400_000);
  ok = false; assert.ok((await get(14, 5573, 9384))!.length > 20);
});
test('sin clave no hay satélite; con clave la ve quien ingresó y no queda en la auditoría', async () => {
  assert.equal((await e.call(null, 'GET', '/mapa')).status, 401);
  assert.deepEqual((await e.call('oper', 'GET', '/mapa')).body, { satellite: null });
  const key = 'clave-de-prueba-del-satelite-1';
  assert.equal((await e.call('oper', 'PUT', '/settings/map', { satelliteToken: key })).status, 403);
  await e.ok('admin', 'PUT', '/settings/map', { satelliteToken: key });
  assert.match((await e.call('chofer', 'GET', '/mapa')).body.satellite.tiles, /World_Imagery.*\{z\}\/\{y\}\/\{x\}\?token=clave-de-prueba/);
  assert.equal((await e.db.query(`select count(*)::int as n from audit_log where before::text like $1 or after::text like $1`, [`%${key}%`]))[0]!.n, 0);
  assert.equal((await e.call('admin', 'PUT', '/settings/map', { satelliteToken: 'x&y=<script>aaaaaaaaaaaaaa' })).status, 400);
});
