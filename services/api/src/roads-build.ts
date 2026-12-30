// Arma la red de calles de Paraguay para calcular trayectos. Datos © OpenStreetMap (ODbL), extracto de Geofabrik.
//   node src/roads-build.ts [paraguay-latest.osm.pbf]      deja el resultado en .data/roads/paraguay.bin
import { open, rename, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { metersApart } from './geo.ts';
import { packRoads, ROADS_FILE } from './roads.ts';
import type { RoadData } from './roads.ts';

const source = process.argv[2] ?? '.data/roads/paraguay-latest.osm.pbf';

/** Lector mínimo de protobuf: solo lo que usa el formato PBF de OpenStreetMap. */
class Reader {
  p = 0;
  readonly b: Buffer;
  constructor(b: Buffer) { this.b = b; }
  /** Los identificadores pasan de 32 bits y entran exactos en un número. */
  int(): number { let v = 0, m = 1; for (;;) { const c = this.b[this.p++]; if (c === undefined) throw new Error('Archivo de calles dañado.'); v += (c & 127) * m; if (c < 128) return v; m *= 128; } }
  sint(): number { const n = this.int(); return n % 2 ? -(n + 1) / 2 : n / 2; }
  bytes(): Buffer { const n = this.int(), s = this.b.subarray(this.p, this.p + n); this.p += n; return s; }
  each(f: (field: number, r: Reader) => boolean): void {
    while (this.p < this.b.length) {
      const tag = this.int();
      if (f(tag >>> 3, this)) continue;
      const wire = tag & 7;
      if (wire === 0) this.int(); else if (wire === 2) this.bytes(); else if (wire === 1) this.p += 8; else if (wire === 5) this.p += 4; else throw new Error('Archivo de calles dañado.');
    }
  }
}
const list = (b: Buffer, signed: boolean): number[] => { const r = new Reader(b), out: number[] = []; while (r.p < b.length) out.push(signed ? r.sint() : r.int()); return out; };

async function blocks(use: (block: Buffer) => void): Promise<void> {
  const file = await open(source);
  try {
    const { size } = await file.stat(), read = async (at: number, n: number) => { const b = Buffer.allocUnsafe(n), { bytesRead } = await file.read(b, 0, n, at); if (bytesRead !== n) throw new Error('El archivo de calles está incompleto.'); return b; };
    for (let at = 0; at < size;) {
      const headLen = (await read(at, 4)).readUInt32BE(0); at += 4;
      let kind = '', len = 0;
      new Reader(await read(at, headLen)).each((f, r) => { if (f === 1) kind = r.bytes().toString(); else if (f === 3) len = r.int(); else return false; return true; });
      at += headLen;
      if (kind === 'OSMData') { let data: Buffer | null = null; new Reader(await read(at, len)).each((f, r) => { if (f === 1) data = r.bytes(); else if (f === 3) data = inflateSync(r.bytes()); else return false; return true; }); if (!data) throw new Error('Compresión no esperada en el archivo de calles.'); use(data); }
      at += len;
    }
  } finally { await file.close(); }
}

/** Velocidad de un camión cargado, en km/h: no es el máximo permitido. */
const SPEED: Record<string, number> = { motorway: 80, trunk: 72, primary: 65, secondary: 52, tertiary: 40, unclassified: 32, residential: 22, living_street: 10, service: 10, track: 12, road: 25 };
const ROUGH = new Set(['unpaved', 'dirt', 'ground', 'earth', 'gravel', 'sand', 'grass', 'mud', 'compacted', 'fine_gravel']);
interface Road { speed: number; forward: boolean; back: boolean }
export function roadOf(t: Map<string, string>): Road | null {
  const h = t.get('highway') ?? '', base = h.replace(/_link$/, ''), first = SPEED[base];
  if (!first || t.get('area') === 'yes') return null;
  const open = t.get('hgv') ?? t.get('motor_vehicle') ?? t.get('vehicle') ?? t.get('access');
  if (open === 'no' || open === 'private' || t.get('access') === 'private' || t.get('access') === 'no' || t.get('service') === 'parking_aisle') return null;
  const max = Number(/^\d+/.exec(t.get('maxspeed') ?? '')?.[0] ?? NaN), surface = t.get('surface') ?? '';
  let speed = h.endsWith('_link') ? Math.min(first, 35) : first;
  if (ROUGH.has(surface)) speed *= 0.6; else if (['cobblestone', 'sett', 'unhewn_cobblestone', 'paving_stones'].includes(surface)) speed *= 0.8;
  if (max >= 5) speed = Math.min(speed, max * 0.9);
  const one = t.get('oneway'), round = t.get('junction') === 'roundabout' || t.get('junction') === 'circular' || base === 'motorway';
  return { speed: Math.max(5, Math.round(speed)), forward: one !== '-1', back: one === '-1' || (one !== 'yes' && one !== '1' && one !== 'true' && !(round && one !== 'no')) };
}

if (import.meta.main) {
  const t0 = Date.now(), ways: { refs: number[]; road: Road }[] = [];
  await blocks((b) => {
    let strings: Buffer[] = []; const groups: Buffer[] = [];
    new Reader(b).each((f, r) => { if (f === 1) { strings = []; new Reader(r.bytes()).each((g, s) => { if (g !== 1) return false; strings.push(s.bytes()); return true; }); } else if (f === 2) groups.push(r.bytes()); else return false; return true; });
    let names: string[] | null = null;
    for (const g of groups) new Reader(g).each((f, r) => {
      if (f !== 3) return false;
      names ??= strings.map((s) => s.toString('utf8'));
      let keys: number[] = [], vals: number[] = [], refs: Buffer | null = null;
      new Reader(r.bytes()).each((w, q) => { if (w === 2) keys = list(q.bytes(), false); else if (w === 3) vals = list(q.bytes(), false); else if (w === 8) refs = q.bytes(); else return false; return true; });
      if (!refs || !keys.some((k) => names![k] === 'highway')) return true;
      const road = roadOf(new Map(keys.map((k, i) => [names![k]!, names![vals[i]!]!])));
      if (!road) return true;
      let id = 0; const ids = list(refs, true).map((d) => (id += d));
      if (ids.length > 1) ways.push({ refs: ids, road });
      return true;
    });
  });
  // Cada punto una vez, ordenado, para ubicarlo rápido sin gastar memoria.
  let total = 0; for (const w of ways) total += w.refs.length;
  const all = new Float64Array(total); let n = 0; for (const w of ways) for (const r of w.refs) all[n++] = r;
  all.sort(); let u = 0; for (let i = 0; i < n; i++) if (!i || all[i] !== all[i - 1]) all[u++] = all[i]!;
  const ids = all.subarray(0, u), find = (id: number) => { let a = 0, z = u - 1; while (a <= z) { const m = (a + z) >> 1, v = ids[m]!; if (v === id) return m; if (v < id) a = m + 1; else z = m - 1; } return -1; };
  const lat = new Int32Array(u), lon = new Int32Array(u), have = new Uint8Array(u), uses = new Uint8Array(u);
  await blocks((b) => {
    let gran = 100, latOff = 0, lonOff = 0; const groups: Buffer[] = [];
    new Reader(b).each((f, r) => { if (f === 2) groups.push(r.bytes()); else if (f === 17) gran = r.int(); else if (f === 19) latOff = r.int(); else if (f === 20) lonOff = r.int(); else return false; return true; });
    const put = (id: number, la: number, lo: number) => { const i = find(id); if (i < 0) return; lat[i] = Math.round((latOff + gran * la) / 1000); lon[i] = Math.round((lonOff + gran * lo) / 1000); have[i] = 1; };
    for (const g of groups) new Reader(g).each((f, r) => {
      if (f !== 2) return false;
      let i: Buffer | null = null, la: Buffer | null = null, lo: Buffer | null = null;
      new Reader(r.bytes()).each((d, q) => { if (d === 1) i = q.bytes(); else if (d === 8) la = q.bytes(); else if (d === 9) lo = q.bytes(); else return false; return true; });
      if (!i || !la || !lo) return true;
      const ri = new Reader(i), rla = new Reader(la), rlo = new Reader(lo); let a = 0, y = 0, x = 0;
      while (ri.p < ri.b.length) { a += ri.sint(); y += rla.sint(); x += rlo.sint(); put(a, y, x); }
      return true;
    });
  });
  for (const w of ways) w.refs.forEach((r, k) => { const i = find(r); w.refs[k] = i; const end = k === 0 || k === w.refs.length - 1; uses[i] = Math.min(9, uses[i]! + (end ? 2 : 1)); });
  // Una esquina es donde se tocan dos calles o termina una. Entre esquinas queda un solo tramo con su forma.
  const vertex = new Int32Array(u).fill(-1); let vs = 0; const vLat: number[] = [], vLon: number[] = [];
  const at = (i: number) => { if (vertex[i] === -1) { vertex[i] = vs++; vLat.push(lat[i]!); vLon.push(lon[i]!); } return vertex[i]!; };
  const from: number[] = [], to: number[] = [], len: number[] = [], speed: number[] = [], ways2: number[] = [], start: number[] = [0], shape: number[] = [];
  for (const { refs, road } of ways) {
    let run: number[] = [], m = 0;
    const cut = () => { if (run.length > 1 && m > 0) { from.push(at(run[0]!)); to.push(at(run.at(-1)!)); len.push(m); speed.push(road.speed); ways2.push((road.forward ? 1 : 0) | (road.back ? 2 : 0)); for (const i of run) shape.push(lat[i]!, lon[i]!); start.push(shape.length / 2); } };
    for (const i of refs) {
      if (!have[i]) { cut(); run = []; m = 0; continue; } // fuera del extracto
      if (run.length) { const p = run.at(-1)!; m += metersApart(lat[p]! / 1e6, lon[p]! / 1e6, lat[i]! / 1e6, lon[i]! / 1e6); }
      run.push(i);
      if (run.length > 1 && uses[i]! > 1) { cut(); run = [i]; m = 0; }
    }
    cut();
  }
  const data: RoadData = { vLat: Int32Array.from(vLat), vLon: Int32Array.from(vLon), from: Int32Array.from(from), to: Int32Array.from(to), len: Float32Array.from(len), speed: Uint8Array.from(speed), ways: Uint8Array.from(ways2), start: Int32Array.from(start), shape: Int32Array.from(shape) };
  if (from.length < 100_000) throw new Error(`Solo ${from.length} tramos: el archivo parece incompleto.`);
  const packed = packRoads(data);
  await writeFile(`${ROADS_FILE}.tmp`, packed.file); await rename(`${ROADS_FILE}.tmp`, ROADS_FILE);
  console.log(`${packed.edges} tramos y ${packed.vertices} esquinas en ${ROADS_FILE} (${Math.round(packed.file.length / 1e6)} MB, ${Math.round((Date.now() - t0) / 1000)} s). Fuera de la red conectada: ${from.length - packed.edges}.`);
}
