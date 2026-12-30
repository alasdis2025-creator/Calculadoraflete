import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { GeoIndex, geoLoader, kindOf } from '../src/geo.ts';
import type { GeoRow } from '../src/geo.ts';
import { setup } from './helpers.ts';
import type { Env } from './helpers.ts';

const ROWS: GeoRow[] = [
  ['Asunción', 'CALLE', 'Caacupé, Cordillera', -25.38, -57.14, 0.05], ['Asunción', 'CIUDAD', 'Capital', -25.28, -57.63, 0.66],
  ['Avenida Mariscal López', 'CALLE', 'Asunción, Capital', -25.29, -57.6, 0.05], ['Avenida Mariscal López', 'CALLE', 'Encarnación, Itapúa', -27.33, -55.87, 0.05],
  ['Petropar Ñemby', 'COMBUSTIBLE', 'Ñemby, Central', -25.39, -57.53, 0], ['Padre Kreusser 803', 'DIRECCION', 'Encarnación, Itapúa', -27.34, -55.86, 0],
];
const g = new GeoIndex(ROWS), names = (q: string, near?: { lat: number; lon: number }) => g.search(q, 8, near).map((p) => `${p.kind} ${p.detail}`);

test('buscador: sin tildes ni mayúsculas, y la ciudad va antes que la calle con el mismo nombre', () => {
  assert.equal(names('ASUNCION')[0], 'CIUDAD Capital');
  assert.equal(names('nemby petro')[0], 'COMBUSTIBLE Ñemby, Central');
  assert.equal(names('kreusser 803').length, 1);
  assert.deepEqual([names('a'), names('zzz'), names('  '), names('.*')], [[], [], [], []]);
});
test('buscador: se puede sumar la ciudad y, si no, gana lo más cercano a lo que se mira', () => {
  assert.deepEqual(names('mariscal lopez encarna'), ['CALLE Encarnación, Itapúa']);
  assert.equal(names('mariscal', { lat: -27.3, lon: -55.9 })[0], 'CALLE Encarnación, Itapúa');
  assert.equal(names('mariscal', { lat: -25.3, lon: -57.6 })[0], 'CALLE Asunción, Capital');
});
test('clasificación de lo que trae el volcado', () => {
  assert.deepEqual([kindOf('amenity', 'fuel', false), kindOf('place', 'house_number', true), kindOf('place', 'postcode', false), kindOf('highway', 'footway', false), kindOf('shop', 'tyres', false)], ['COMBUSTIBLE', 'DIRECCION', null, null, 'TALLER']);
});

test('ciudades recorridas: en orden, con los km de cada una y sin adivinar en los huecos', () => {
  const at = (lon: number, km: number) => ({ lat: -25.3, lon, cumM: km * 1000, at: km * 60_000 });
  const t = new GeoIndex([['Dos', 'CIUDAD', '', -25.31, -57.3, 0], ['Uno', 'CIUDAD', '', -25.3, -57.5, 0], ['Lejos', 'CIUDAD', '', -25.5, -57.4, 0], ['Pueblo', 'PUEBLO', '', -25.3, -57.4, 0]]);
  const go = [at(-57.6, 0), at(-57.4, 20), at(-57.2, 40)];
  assert.deepEqual(t.passed(go).map((c) => [c.name, Math.round(c.atM / 1000)]), [['Uno', 10], ['Dos', 30]]);
  assert.deepEqual(t.passed([...go, at(-57.4, 60), at(-57.6, 80)]).map((c) => c.name), ['Uno', 'Dos', 'Dos', 'Uno']);
  assert.deepEqual(t.passed(go, new Set([1])).map((c) => c.name), ['Dos']);
  assert.deepEqual(t.passed([]), []);
});

let e: Env;
before(async () => { e = await setup(); });
after(() => e.close());
test('la API busca para la oficina y el conductor, y sin base de lugares lo avisa', async () => {
  const r = await e.ok('oper', 'GET', '/geo/search?q=asuncion');
  assert.equal(typeof r.ready, 'boolean');
  // El conductor busca su destino desde la app; Finanzas no.
  assert.equal((await e.call('chofer', 'GET', '/geo/search?q=asuncion')).status, 200);
  assert.equal((await e.call('fin', 'GET', '/geo/search?q=asuncion')).status, 403);
  assert.equal((await e.call('fin', 'GET', '/geo/route?from=-25.3,-57.6&to=-25.4,-57.1')).status, 403);
  assert.equal((await e.call('fin', 'GET', '/geo/pois')).status, 403);
  assert.equal((await e.call('oper', 'GET', '/geo/search?q=a&lat=500')).status, 400);
  const dir = await mkdtemp(join(tmpdir(), 'alas-geo-')), load = geoLoader(join(dir, 'x.json'));
  assert.equal(await load(), null);
  await writeFile(join(dir, 'x.json'), JSON.stringify(ROWS));
  assert.equal((await load())!.pois.COMBUSTIBLE.length, 1, 'al aparecer el archivo no hace falta reiniciar');
  await rm(dir, { recursive: true });
});
test('nombra lo más cerca de un punto marcado, y lejos de todo no inventa', () => {
  assert.equal(g.nearest(-25.391, -57.531)?.name, 'Petropar Ñemby');
  assert.equal(g.nearest(-22, -60), null);
});

test('la ciudad donde está un camión: adentro, cerca o ninguna', () => {
  const t = new GeoIndex([['Distrito de Uno', 'CIUDAD', '', -25.3, -57.5, 0], ['Dos', 'CIUDAD', '', -25.5, -57.4, 0], ['Barrio', 'BARRIO', 'Uno', -25.32, -57.5, 0]]);
  assert.equal(t.cityAt(-25.31, -57.5), 'Uno');
  assert.equal(t.cityAt(-25.37, -57.48), 'Cerca de Uno');
  assert.equal(t.cityAt(-22, -60), null, 'lejos de todo no se inventa');
});
