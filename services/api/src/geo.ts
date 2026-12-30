/** Buscador de lugares sin servicios externos: lo que se busca no sale de este servidor. */
import { readFile } from 'node:fs/promises';

export const GEO_FILE = '.data/geo/paraguay.json';
export const POI_KINDS = ['COMBUSTIBLE', 'TALLER', 'SALUD', 'POLICIA', 'COMIDA'] as const;
export type PoiKind = (typeof POI_KINDS)[number];
export type GeoKind = PoiKind | 'CIUDAD' | 'PUEBLO' | 'BARRIO' | 'CALLE' | 'DIRECCION' | 'OTRO';
export type GeoRow = [name: string, kind: GeoKind, detail: string, lat: number, lon: number, importance: number];
export interface GeoPlace { id: string; name: string; kind: GeoKind; detail: string; lat: number; lon: number }

export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export function metersApart(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return Math.hypot((lon2 - lon1) * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180), lat2 - lat1) * 111_195;
}

const AMENITY: Record<string, GeoKind> = {
  fuel: 'COMBUSTIBLE', hospital: 'SALUD', clinic: 'SALUD', police: 'POLICIA', restaurant: 'COMIDA', fast_food: 'COMIDA',
};
const PLACE: Record<string, GeoKind> = {
  city: 'CIUDAD', town: 'CIUDAD', village: 'PUEBLO', hamlet: 'PUEBLO', locality: 'PUEBLO', suburb: 'BARRIO', neighbourhood: 'BARRIO', quarter: 'BARRIO',
};
const ROAD = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street']);
/** null = no sirve para llegar a un lugar y no entra en la base. */
export function kindOf(key: string, value: string, numbered: boolean): GeoKind | null {
  if (key === 'place') return numbered ? 'DIRECCION' : PLACE[value] ?? null;
  if (key === 'highway') return ROAD.has(value) ? 'CALLE' : null;
  if (key === 'amenity' && AMENITY[value]) return AMENITY[value];
  if (key === 'shop' && ['car_repair', 'tyres', 'truck_repair'].includes(value)) return 'TALLER';
  return ['amenity', 'shop', 'office', 'tourism', 'building', 'leisure', 'industrial', 'craft', 'aeroway', 'healthcare', 'landuse'].includes(key) ? 'OTRO' : null;
}

const WEIGHT: Record<GeoKind, number> = { CIUDAD: 60, PUEBLO: 40, BARRIO: 24, CALLE: 18, COMBUSTIBLE: 14, SALUD: 14, TALLER: 12, POLICIA: 10, COMIDA: 10, OTRO: 8, DIRECCION: 6 };

/** A esta distancia del centro se considera que pasó por la ciudad: las rutas suelen bordearlas. */
const CITY_NEAR_M = 3_500, SAME_PASS_M = 2_000, CITY_FAR_M = 25_000;

export class GeoIndex {
  readonly #rows: { row: GeoRow; name: string; all: string }[];
  readonly pois: Record<PoiKind, [lon: number, lat: number, name: string, detail: string][]>;
  readonly #cities: GeoRow[];
  constructor(rows: GeoRow[]) {
    this.#cities = rows.filter((r) => r[1] === 'CIUDAD');
    this.#rows = rows.map((row) => { const name = fold(row[0]); return { row, name, all: ` ${name} ${fold(row[2])}` }; });
    this.pois = Object.fromEntries(POI_KINDS.map((k) => [k, rows.filter((r) => r[1] === k).map((r) => [r[4], r[3], r[0], r[2]])])) as unknown as GeoIndex['pois'];
  }
  /** Ciudades por las que pasó un recorrido, en orden y con los metros andados al pasar. Una vuelta por el mismo lugar cuenta de nuevo. Los huecos sin señal no se adivinan. */
  passed(points: { lat: number; lon: number; cumM: number; at: number }[], breaks: Set<number> = new Set(), nearM = CITY_NEAR_M): { name: string; detail: string; atM: number; at: number }[] {
    if (points.length < 2) return [];
    const lats = points.map((p) => p.lat), lons = points.map((p) => p.lon), span = (v: number[]) => v.reduce(([a, b], x) => [Math.min(a, x), Math.max(b, x)], [Infinity, -Infinity]) as [number, number];
    const [s, n] = span(lats), [w, e] = span(lons), margin = (nearM / 111_195) * 1.2, out: { name: string; detail: string; atM: number; at: number; rank: number }[] = [];
    for (const [name, , detail, lat, lon, rank] of this.#cities) {
      if (lat < s - margin || lat > n + margin || lon < w - margin || lon > e + margin) continue;
      const kx = Math.cos((lat * Math.PI) / 180) * 111_195, ky = 111_195;
      let best: { d: number; atM: number; at: number } | null = null;
      const close = () => { if (best) out.push({ name: name.replace(/^Distrito de /, ''), detail, atM: Math.round(best.atM), at: best.at, rank }); best = null; };
      for (let i = 1; i < points.length; i++) {
        if (breaks.has(i)) { close(); continue; }
        const a = points[i - 1]!, b = points[i]!, ax = (a.lon - lon) * kx, ay = (a.lat - lat) * ky, dx = (b.lon - a.lon) * kx, dy = (b.lat - a.lat) * ky, len = dx * dx + dy * dy;
        const k = len ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len)) : 0, d = Math.hypot(ax + dx * k, ay + dy * k);
        if (d > nearM) { close(); continue; }
        if (!best || d < best.d) best = { d, atM: a.cumM + (b.cumM - a.cumM) * k, at: a.at + (b.at - a.at) * k };
        // Salió de la zona: si vuelve, es otra pasada.
        if (Math.hypot(ax + dx, ay + dy) > nearM) close();
      }
      close();
    }
    // Dos centros casi en el mismo kilómetro son un solo paso: queda la ciudad más importante.
    const kept: typeof out = [];
    for (const c of out.sort((a, b) => a.atM - b.atM)) {
      const last = kept.at(-1);
      if (!last || last.name === c.name || c.atM - last.atM >= SAME_PASS_M) kept.push(c); else if (c.rank > last.rank) kept[kept.length - 1] = c;
    }
    return kept.map(({ rank: _, ...c }) => c);
  }
  /** En qué ciudad está. Se mide contra el centro y no contra el límite del distrito: lejos del centro solo se dice cerca de cuál. */
  cityAt(lat: number, lon: number): string | null {
    let best: { name: string; meters: number } | null = null;
    for (const [name, , , a, o] of this.#cities) { if (Math.abs(a - lat) > 0.25 || Math.abs(o - lon) > 0.3) continue; const meters = metersApart(lat, lon, a, o); if (meters <= CITY_FAR_M && (!best || meters < best.meters)) best = { name: name.replace(/^Distrito de /, ''), meters }; }
    return best && (best.meters <= CITY_NEAR_M ? best.name : `Cerca de ${best.name}`);
  }
  /** Lo más cerca de un punto marcado en el mapa, para poder nombrarlo. */
  nearest(lat: number, lon: number, maxM = 3_000): { name: string; meters: number } | null {
    let best: { name: string; meters: number } | null = null;
    for (const { row } of this.#rows) { if (Math.abs(row[3] - lat) > 0.03 || Math.abs(row[4] - lon) > 0.035) continue; const meters = metersApart(lat, lon, row[3], row[4]); if (meters <= maxM && (!best || meters < best.meters)) best = { name: row[0], meters: Math.round(meters) }; }
    return best;
  }
  /** Cada palabra tiene que ser el comienzo de una palabra del lugar. Entre parecidos, gana lo más importante y lo más cerca de `near`. */
  search(text: string, limit: number, near?: { lat: number; lon: number }): GeoPlace[] {
    const q = fold(text), words = q.split(' ').filter(Boolean);
    if (q.length < 2) return [];
    const found: { i: number; score: number }[] = [];
    for (let i = 0; i < this.#rows.length; i++) {
      const { row, name, all } = this.#rows[i]!;
      if (!words.every((w) => all.includes(` ${w}`)) || !words.some((w) => ` ${name}`.includes(` ${w}`))) continue;
      const fit = name === q ? 50 : name.startsWith(q) ? 25 : words.every((w) => ` ${name}`.includes(` ${w}`)) ? 10 : 0;
      const close = near ? 20 / (1 + metersApart(near.lat, near.lon, row[3], row[4]) / 20_000) : 0;
      found.push({ i, score: fit + WEIGHT[row[1]] + row[5] * 40 + close });
    }
    return found.sort((a, b) => b.score - a.score || a.i - b.i).slice(0, limit).map(({ i }) => {
      const [name, kind, detail, lat, lon] = this.#rows[i]!.row;
      return { id: String(i), name, kind, detail, lat, lon };
    });
  }
}

/** Se lee la primera vez que hace falta. Sin archivo devuelve null y se vuelve a probar en el próximo pedido. */
export function geoLoader(file = GEO_FILE): () => Promise<GeoIndex | null> {
  let index: Promise<GeoIndex | null> | null = null;
  return () => (index ??= readFile(file, 'utf8').then((s) => new GeoIndex(JSON.parse(s) as GeoRow[]), (e: NodeJS.ErrnoException) => {
    index = null;
    if (e.code === 'ENOENT') return null;
    throw e;
  }));
}
