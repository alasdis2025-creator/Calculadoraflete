/**
 * Casas y negocios que a OpenStreetMap le faltan en Paraguay, tomados de Overture Maps (datos abiertos). El panel los pide acá y no
 * allá: así viaja solo lo que se dibuja (forma, nombre y rubro; nunca teléfonos ni correos), queda guardado en el disco y, si Overture
 * no responde, el mapa sigue igual con lo que ya hay.
 */
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { VectorTile } from '@mapbox/vector-tile';
import type { VectorTileLayer } from '@mapbox/vector-tile';
import { PbfReader, PbfWriter } from 'pbf';
import { PMTiles } from 'pmtiles';
import { fold } from './geo.ts';

export const DETAIL_DIR = '.data/mapa';
/** Un solo nivel: de cerca, el mapa lo agranda. Alcanza para casas y mantiene chico lo guardado. */
export const DETAIL_ZOOM = 14;
const BUCKET = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com', OSM = 'https://tiles.openfreemap.org/planet';
const PARAGUAY = { west: -62.65, south: -27.61, east: -54.24, north: -19.28 };
const DAY = 86_400_000, FRESH_MS = 90 * DAY, MAX_BYTES = 2_000_000_000, WAIT_MS = 12_000;
/** Con menos que esto, Overture mismo duda de que el negocio exista. */
const SURE = 0.6;

export function inParaguay(z: number, x: number, y: number): boolean {
  if (z !== DETAIL_ZOOM) return false;
  const n = 2 ** z, lat = (v: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * v) / n))) * 180) / Math.PI;
  return ((x + 1) / n) * 360 - 180 > PARAGUAY.west && (x / n) * 360 - 180 < PARAGUAY.east && lat(y) > PARAGUAY.south && lat(y + 1) < PARAGUAY.north;
}

/** Rubro de Overture → clase de OpenMapTiles, que es la que el mapa ya sabe dibujar. El primero que coincide. null = no orienta a nadie. */
const KINDS: [RegExp, string][] = [
  [/gas_station|fuel/, 'fuel'], [/veterinar/, 'veterinary'], [/pharmacy|drugstore/, 'pharmacy'], [/dent(al|ist)/, 'dentist'], [/hospital|clinic|doctor|health|medical|physician/, 'hospital'],
  [/bakery/, 'bakery'], [/ice_cream/, 'ice_cream'], [/cafe|coffee/, 'cafe'], [/restaurant|eatery|pizz|food_court/, 'restaurant'], [/(^|_)(bar|pub|brewery)$/, 'bar'],
  [/school|education|college|university|kindergarten/, 'school'], [/library/, 'library'], [/worship|church|temple|mosque/, 'place_of_worship'], [/(^|_)(bank|atm)(_|$)|credit_union/, 'bank'],
  [/hotel|hostel|motel|lodging|resort|bed_and_breakfast/, 'lodging'], [/(^|_)(park|plaza)$|garden$/, 'park'], [/stadium|fitness|gym|sport_or/, 'sports_centre'],
  [/police/, 'police'], [/fire_station/, 'fire_station'], [/post_office/, 'post'], [/museum|historic|monument/, 'museum'], [/theat|cinema/, 'theatre'], [/government|town_hall|courthouse|embassy/, 'town_hall'],
  [/automotive|auto_|tire|car_|vehicle|motorcycle/, 'car'], [/beauty|hair|barber/, 'hairdresser'], [/grocery|supermarket|food_and_beverage/, 'grocery'], [/store|shop|market|mall|wholesale|hardware/, 'shop'],
];
export const classOf = (category: string): string | null => KINDS.find(([test]) => test.test(category))?.[1] ?? null;

interface Shape { type: 1 | 3; rings: { x: number; y: number }[][]; tags: Record<string, string | number> }
const zigzag = (n: number) => (n << 1) ^ (n >> 31);
/** Escribe las capas en el formato de teselas vectoriales (MVT 2.1). */
export function writeTile(layers: { name: string; extent: number; shapes: Shape[] }[]): Buffer {
  const out = new PbfWriter();
  for (const { name, extent, shapes } of layers) {
    if (!shapes.length) continue;
    const keys = new Map<string, number>(), values = new Map<string | number, number>(), at = <T>(m: Map<T, number>, v: T) => { let i = m.get(v); if (i === undefined) m.set(v, (i = m.size)); return i; };
    const body = new PbfWriter();
    body.writeVarintField(15, 2); body.writeStringField(1, name);
    for (const s of shapes) {
      const geometry: number[] = []; let x = 0, y = 0;
      const to = (p: { x: number; y: number }) => { geometry.push(zigzag(p.x - x), zigzag(p.y - y)); x = p.x; y = p.y; };
      for (const ring of s.rings) {
        geometry.push((1 << 3) | 1); to(ring[0]!);
        if (s.type === 3) { const rest = ring.slice(1, -1); geometry.push((rest.length << 3) | 2); rest.forEach(to); geometry.push((1 << 3) | 7); }
      }
      const f = new PbfWriter();
      f.writePackedVarint(2, Object.entries(s.tags).flatMap(([k, v]) => [at(keys, k), at(values, v)])); f.writeVarintField(3, s.type); f.writePackedVarint(4, geometry);
      body.writeBytesField(2, f.finish());
    }
    for (const k of keys.keys()) body.writeStringField(3, k);
    for (const v of values.keys()) { const w = new PbfWriter(); if (typeof v === 'string') w.writeStringField(1, v); else w.writeDoubleField(3, v); body.writeBytesField(4, w.finish()); }
    body.writeVarintField(5, extent);
    out.writeBytesField(3, body.finish());
  }
  return Buffer.from(out.finish());
}

const each = <T>(l: VectorTileLayer | undefined, f: (x: ReturnType<VectorTileLayer['feature']>) => T | null): T[] => Array.from({ length: l?.length ?? 0 }, (_, i) => f(l!.feature(i))).filter((x) => x !== null) as T[];
const layers = (b: ArrayBuffer | Uint8Array | null | undefined) => (b?.byteLength ? new VectorTile(new PbfReader(b instanceof Uint8Array ? b : new Uint8Array(b))).layers : {});
type Raw = ArrayBuffer | Uint8Array | null | undefined;
/** De lo que publica Overture, lo que el mapa no tiene todavía. `osm`: la tesela del mapa base, para no repetir un negocio. */
export function distill(buildings: Raw, places: Raw, osm: Raw): Buffer {
  const b = layers(buildings)['building'], p = layers(places)['place'], known = each(layers(osm)['poi'], (f) => fold(String(f.properties['name'] ?? '')) || null), seen = new Set(known);
  const houses = each(b, (f): Shape | null => {
    // Las de OpenStreetMap ya están en el mapa base.
    if (f.type !== 3 || f.properties['@geometry_source'] === 'OpenStreetMap' || f.properties['is_underground'] === true) return null;
    const rings = f.loadGeometry().filter((r) => r.length > 3), h = Number(f.properties['height']) || (Number(f.properties['num_floors']) || 0) * 3.2;
    return rings.length ? { type: 3, rings, tags: h ? { alto: Math.round(h * 10) / 10 } : {} } : null;
  });
  const shops = each(p, (f) => {
    const q = f.properties, name = String(q['@name'] ?? '').trim(), kind = classOf(String(q['basic_category'] ?? '')), sure = Number(q['confidence'] ?? 0), status = String(q['operating_status'] ?? 'open'), key = fold(name);
    if (!name || name.length > 60 || !key || !kind || sure < SURE || status !== 'open' || f.type !== 1 || seen.has(key)) return null;
    seen.add(key);
    return { sure, shape: { type: 1, rings: [f.loadGeometry()[0]!.slice(0, 1)], tags: { name, class: kind } } as Shape };
  }).sort((x, y) => y.sure - x.sure).map(({ shape }, i) => ({ ...shape, tags: { ...shape.tags, rank: i + 1 } }));
  return writeTile([{ name: 'casas', extent: b?.extent ?? 4096, shapes: houses }, { name: 'negocios', extent: p?.extent ?? 4096, shapes: shops }]);
}

export interface DetailSource { read: (z: number, x: number, y: number) => Promise<[buildings: Raw, places: Raw, osm: Raw]> }
/** Overture publica una versión por mes y borra las viejas: la última se busca una vez por día. */
export function overture(get: typeof fetch = fetch): DetailSource {
  let open: Promise<{ buildings: PMTiles; places: PMTiles; osm: string | null }> | null = null, at = 0;
  const ask = async (url: string) => { const r = await get(url, { signal: AbortSignal.timeout(WAIT_MS) }); if (!r.ok) throw new Error(`HTTP ${r.status} al pedir ${new URL(url).host}`); return r; };
  const find = async () => {
    const xml = await (await ask(`${BUCKET}/?list-type=2&prefix=tiles/&delimiter=/`)).text(), last = [...xml.matchAll(/<Prefix>tiles\/([\d.-]+)\/<\/Prefix>/g)].map((m) => m[1]!).sort().at(-1);
    if (!last) throw new Error('Overture no publica ninguna versión.');
    const osm = await ask(OSM).then((r) => r.json() as Promise<{ tiles?: string[] }>).then((j) => j.tiles?.[0] ?? null, () => null);
    return { buildings: new PMTiles(`${BUCKET}/tiles/${last}/buildings.pmtiles`), places: new PMTiles(`${BUCKET}/tiles/${last}/places.pmtiles`), osm };
  };
  return { read: async (z, x, y) => {
    if (!open || Date.now() - at > DAY) { at = Date.now(); open = find(); open.catch(() => { open = null; }); }
    const s = await open, until = () => AbortSignal.timeout(WAIT_MS);
    return Promise.all([s.buildings.getZxy(z, x, y, until()).then((t) => t?.data), s.places.getZxy(z, x, y, until()).then((t) => t?.data),
      s.osm ? ask(s.osm.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))).then((r) => r.arrayBuffer()).catch(() => null) : null]);
  } };
}

/** Teselas ya comprimidas, de a una descarga por tesela. null = ahora no se puede. */
export function detailTiles(dir: string, source: DetailSource = overture(), now: () => number = Date.now, onError: (e: unknown) => void = () => {}) {
  const busy = new Map<string, Promise<Buffer | null>>(); let used = 0, failedAt = 0;
  const make = async (z: number, x: number, y: number): Promise<Buffer | null> => {
    const file = join(dir, String(z), String(x), `${y}.mvt.gz`), age = await stat(file).then((s) => now() - s.mtimeMs, () => null), kept = () => readFile(file).catch(() => null);
    if (age !== null && age < FRESH_MS) return kept();
    // Recién falló: no insistir con cada tesela.
    if (now() - failedAt < 30_000) return kept();
    try {
      const tile = gzipSync(distill(...await source.read(z, x, y)), { level: 9 });
      if (used < MAX_BYTES) { used += tile.length; await mkdir(dirname(file), { recursive: true }); const part = `${file}.${process.pid}`; await writeFile(part, tile); await rename(part, file); }
      return tile;
    } catch (e) { failedAt = now(); onError(e); return kept(); }
  };
  return (z: number, x: number, y: number): Promise<Buffer | null> => {
    const key = `${z}/${x}/${y}`; let job = busy.get(key);
    if (!job) { job = make(z, x, y).finally(() => busy.delete(key)); busy.set(key, job); }
    return job;
  };
}
