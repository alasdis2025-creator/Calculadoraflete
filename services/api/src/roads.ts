/** Trayecto por las calles, calculado en este servidor: la ubicación de los camiones no sale a ningún servicio. Es una guía: los km del viaje los mide el GPS. */
import { access } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { metersApart } from './geo.ts';

export const ROADS_FILE = '.data/roads/paraguay.bin';
/** Un punto a más de esto de toda calle no tiene trayecto: no se completa con una línea recta. */
export const MAX_SNAP_M = 2_000;
const MAGIC = 0x414c5231, CELL = 0.01;

/** Coordenadas en millonésimas de grado. Un tramo va de esquina a esquina; `ways`: 1 = se puede ir de `from` a `to`, 2 = al revés. */
export interface RoadData { vLat: Int32Array; vLon: Int32Array; from: Int32Array; to: Int32Array; len: Float32Array; speed: Uint8Array; ways: Uint8Array; start: Int32Array; shape: Int32Array }
export interface At { lat: number; lon: number }
export interface Path { distanceM: number; durationS: number; line: [lon: number, lat: number][] }

/** Tramos que salen de cada esquina: tramo × 2, + 1 si se lo recorre al revés. */
function exits(n: number, from: Int32Array, to: Int32Array, ways: Uint8Array, reverse = false): { first: Int32Array; out: Int32Array } {
  const first = new Int32Array(n + 1), each = (f: (v: number, x: number) => void) => { for (let e = 0; e < from.length; e++) { if (ways[e]! & 1) f(reverse ? to[e]! : from[e]!, e * 2); if (ways[e]! & 2) f(reverse ? from[e]! : to[e]!, e * 2 + 1); } };
  each((v) => { first[v + 1]!++; });
  for (let i = 0; i < n; i++) first[i + 1]! += first[i]!;
  const out = new Int32Array(first[n]!), next = first.slice(0, n);
  each((v, x) => { out[next[v]!++] = x; });
  return { first, out };
}

/** Deja solo lo que está conectado de ida y de vuelta con la red principal: desde un pasaje suelto nunca habría trayecto. */
export function packRoads(d: RoadData): { file: Buffer; edges: number; vertices: number } {
  const n = d.vLat.length, reach = (from: number, reverse: boolean) => {
    const { first, out } = exits(n, d.from, d.to, d.ways, reverse), seen = new Uint8Array(n), queue = new Int32Array(n); let a = 0, z = 0;
    seen[from] = 1; queue[z++] = from;
    while (a < z) { const v = queue[a++]!; for (let i = first[v]!; i < first[v + 1]!; i++) { const x = out[i]!, e = x >> 1, w = (x & 1) !== Number(reverse) ? d.from[e]! : d.to[e]!; if (!seen[w]) { seen[w] = 1; queue[z++] = w; } } }
    return { seen, count: z };
  };
  const fast = [...d.speed.keys()].sort((a, b) => d.speed[b]! - d.speed[a]!);
  let best: Uint8Array | null = null, size = 0;
  for (let i = 0; i < Math.min(8, fast.length) && size < n / 2; i++) {
    const v = d.from[fast[Math.floor((i * fast.length) / 200)]!]!, f = reach(v, false), b = reach(v, true), both = f.seen.map((x, k) => x & b.seen[k]!); let c = 0; for (const x of both) c += x;
    if (c > size) { size = c; best = both; }
  }
  const id = new Int32Array(n).fill(-1), vLat: number[] = [], vLon: number[] = [], keep: number[] = [];
  for (let e = 0; e < d.from.length; e++) if (best?.[d.from[e]!] && best[d.to[e]!]) { keep.push(e); for (const v of [d.from[e]!, d.to[e]!]) if (id[v] === -1) { id[v] = vLat.length; vLat.push(d.vLat[v]!); vLon.push(d.vLon[v]!); } }
  const E = keep.length, start = new Int32Array(E + 1); keep.forEach((e, i) => { start[i + 1] = start[i]! + d.start[e + 1]! - d.start[e]!; });
  const shape = new Int32Array(start[E]! * 2); keep.forEach((e, i) => shape.set(d.shape.subarray(d.start[e]! * 2, d.start[e + 1]! * 2), start[i]! * 2));
  const parts = [Int32Array.from([MAGIC, vLat.length, E, start[E]!]), Int32Array.from(vLat), Int32Array.from(vLon), Int32Array.from(keep, (e) => id[d.from[e]!]!), Int32Array.from(keep, (e) => id[d.to[e]!]!), Float32Array.from(keep, (e) => d.len[e]!), start, shape, Uint8Array.from(keep, (e) => d.speed[e]!), Uint8Array.from(keep, (e) => d.ways[e]!)];
  return { file: Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength))), edges: E, vertices: vLat.length };
}
export function unpackRoads(file: Buffer): RoadData {
  const buf = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, [magic, V, E, P] = new Int32Array(buf, 0, 4) as unknown as [number, number, number, number];
  if (magic !== MAGIC || buf.byteLength !== 16 + V * 8 + E * 12 + (E + 1) * 4 + P * 8 + E * 2) throw new Error('La red de calles está dañada: volvé a armarla con roads-build.');
  let at = 16; const i32 = (n: number) => { const a = new Int32Array(buf, at, n); at += n * 4; return a; };
  const vLat = i32(V), vLon = i32(V), from = i32(E), to = i32(E), len = new Float32Array(buf, at, E); at += E * 4;
  const start = i32(E + 1), shape = i32(P * 2), speed = new Uint8Array(buf, at, E); at += E;
  return { vLat, vLon, from, to, len, start, shape, speed, ways: new Uint8Array(buf, at, E) };
}

interface Snap { edge: number; /** Metros desde el comienzo del tramo. */ d: number; off: number; heading: number }
const turn = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

export class Roads {
  readonly #d: RoadData; readonly #first: Int32Array; readonly #out: Int32Array;
  readonly #cells = new Map<number, number[]>(); readonly #top: number;
  readonly #cost: Float64Array; readonly #via: Int32Array;
  constructor(d: RoadData) {
    this.#d = d; ({ first: this.#first, out: this.#out } = exits(d.vLat.length, d.from, d.to, d.ways));
    this.#cost = new Float64Array(d.vLat.length); this.#via = new Int32Array(d.vLat.length);
    let top = 1; for (const s of d.speed) if (s > top) top = s; this.#top = top / 3.6;
    for (let e = 0; e < d.from.length; e++) for (let i = d.start[e]! + 1; i < d.start[e + 1]!; i++) {
      const y0 = this.#cell(Math.min(d.shape[i * 2]!, d.shape[i * 2 - 2]!)), y1 = this.#cell(Math.max(d.shape[i * 2]!, d.shape[i * 2 - 2]!)), x0 = this.#cell(Math.min(d.shape[i * 2 + 1]!, d.shape[i * 2 - 1]!)), x1 = this.#cell(Math.max(d.shape[i * 2 + 1]!, d.shape[i * 2 - 1]!));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const k = y * 40_000 + x, c = this.#cells.get(k); if (!c) this.#cells.set(k, [e]); else if (c.at(-1) !== e) c.push(e); }
    }
  }
  #cell(micro: number): number { return Math.floor(micro / 1e6 / CELL); }

  /** La calle más cercana. Con rumbo, entre dos manos de una misma ruta gana la que va para ese lado. */
  #snap(p: At, heading: number | null): Snap | null {
    const { shape, start, from, ways } = this.#d, kx = Math.cos((p.lat * Math.PI) / 180) * 0.111195, ky = 0.111195, cy = this.#cell(p.lat * 1e6), cx = this.#cell(p.lon * 1e6), seen = new Set<number>();
    let best: (Snap & { score: number }) | null = null;
    for (let ring = 0; ring <= 3; ring++) {
      if (best && best.score < (ring - 1) * CELL * 100_000) break;
      for (let y = cy - ring; y <= cy + ring; y++) for (let x = cx - ring; x <= cx + ring; x++) {
        if (Math.max(Math.abs(y - cy), Math.abs(x - cx)) !== ring) continue;
        for (const e of this.#cells.get(y * 40_000 + x) ?? []) {
          if (seen.has(e)) continue; seen.add(e);
          let run = 0;
          for (let i = start[e]! + 1; i < start[e + 1]!; i++) {
            const ax = (shape[i * 2 - 1]! - p.lon * 1e6) * kx, ay = (shape[i * 2 - 2]! - p.lat * 1e6) * ky, dx = (shape[i * 2 + 1]! - shape[i * 2 - 1]!) * kx, dy = (shape[i * 2]! - shape[i * 2 - 2]!) * ky, l2 = dx * dx + dy * dy, l = Math.sqrt(l2);
            const k = l2 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / l2)) : 0, off = Math.hypot(ax + dx * k, ay + dy * k);
            if (off <= MAX_SNAP_M && (!best || off < best.score)) {
              const dir = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360, wrong = heading !== null && ways[e] !== 3 && turn(heading, ways[e] === 2 ? dir + 180 : dir) > 100, score = off + (wrong ? 40 : 0);
              if (!best || score < best.score) best = { edge: e, d: run + l * k, off, heading: dir, score };
            }
            run += l;
          }
        }
      }
    }
    void from; return best;
  }
  /** Forma de un tramo entre dos distancias, en el sentido en que se lo recorre. */
  #slice(e: number, a: number, b: number): [number, number][] {
    const { shape, start } = this.#d, back = a > b, lo = Math.min(a, b), hi = Math.max(a, b), out: [number, number][] = []; let run = 0;
    const pt = (i: number, k: number): [number, number] => [(shape[i * 2 - 1]! + (shape[i * 2 + 1]! - shape[i * 2 - 1]!) * k) / 1e6, (shape[i * 2 - 2]! + (shape[i * 2]! - shape[i * 2 - 2]!) * k) / 1e6];
    for (let i = start[e]! + 1; i < start[e + 1]!; i++) {
      const l = metersApart(shape[i * 2 - 2]! / 1e6, shape[i * 2 - 1]! / 1e6, shape[i * 2]! / 1e6, shape[i * 2 + 1]! / 1e6), end = run + l;
      if (end >= lo && run <= hi && l > 0) { if (!out.length) out.push(pt(i, Math.max(0, (lo - run) / l))); out.push(pt(i, Math.min(1, (hi - run) / l))); }
      run = end;
    }
    return back ? out.reverse() : out;
  }

  route(a: At, b: At, heading: number | null = null): Path | null {
    const { from, to, len, speed, ways, vLat, vLon } = this.#d, s = this.#snap(a, heading), t = this.#snap(b, null);
    if (!s || !t) return null;
    const secs = (e: number, m: number) => (m * 3.6) / speed[e]!, S = s.edge, T = t.edge, sL = len[S]!, tL = len[T]!, sd = Math.min(s.d, sL), td = Math.min(t.d, tL);
    // Arrancar para atrás de como viene andando cuesta: un camión no pega la vuelta en cualquier lado.
    const flip = (back: boolean) => (heading !== null && turn(heading, back ? s.heading + 180 : s.heading) > 120 ? 90 : 0);
    let done = Infinity, last = -1, direct: Path | null = null;
    if (S === T && ((td >= sd && ways[S]! & 1) || (td <= sd && ways[S]! & 2))) { const m = Math.abs(td - sd); done = secs(S, m) + flip(td < sd); direct = { distanceM: m, durationS: secs(S, m), line: this.#slice(S, sd, td) }; }
    const cost = this.#cost.fill(Infinity), via = this.#via.fill(-1), heap = new Heap(), kx = Math.cos((b.lat * Math.PI) / 180) * 0.111195;
    const left = (v: number) => (Math.hypot((vLon[v]! - b.lon * 1e6) * kx, (vLat[v]! - b.lat * 1e6) * 0.111195) * 0.995 - t.off) / this.#top;
    const reach = (v: number, c: number, x: number) => { if (c < cost[v]!) { cost[v] = c; via[v] = x; heap.push(c + Math.max(0, left(v)), v); } };
    if (ways[S]! & 1) reach(to[S]!, secs(S, sL - sd) + flip(false), -2);
    if (ways[S]! & 2) reach(from[S]!, secs(S, sd) + flip(true), -3);
    while (heap.size) {
      const key = heap.key, v = heap.pop(), c = cost[v]!;
      if (key >= done) break;
      if (key > c + Math.max(0, left(v)) + 1e-9) continue; // quedó una entrada vieja
      if (v === from[T] && ways[T]! & 1 && c + secs(T, td) < done) { done = c + secs(T, td); last = 0; direct = null; }
      if (v === to[T] && ways[T]! & 2 && c + secs(T, tL - td) < done) { done = c + secs(T, tL - td); last = 1; direct = null; }
      for (let i = this.#first[v]!; i < this.#first[v + 1]!; i++) { const x = this.#out[i]!, e = x >> 1; reach(x & 1 ? from[e]! : to[e]!, c + secs(e, len[e]!), x); }
    }
    if (direct) return direct;
    if (last === -1) return null;
    const chain: number[] = []; let v = last ? to[T]! : from[T]!;
    while (via[v]! >= 0) { const x = via[v]!; chain.push(x); v = x & 1 ? to[x >> 1]! : from[x >> 1]!; }
    const back = via[v] === -3, line = this.#slice(S, sd, back ? 0 : sL); let distanceM = back ? sd : sL - sd, durationS = secs(S, distanceM);
    const add = (e: number, x: number, y: number) => { const m = Math.abs(y - x); distanceM += m; durationS += secs(e, m); for (const p of this.#slice(e, x, y)) { const q = line.at(-1); if (!q || q[0] !== p[0] || q[1] !== p[1]) line.push(p); } };
    for (const x of chain.reverse()) { const e = x >> 1, L = len[e]!; if (x & 1) add(e, L, 0); else add(e, 0, L); }
    add(T, last ? tL : 0, td);
    return { distanceM, durationS, line };
  }
}

class Heap {
  #k: number[] = []; #v: number[] = [];
  get size() { return this.#k.length; } get key() { return this.#k[0]!; }
  push(key: number, val: number) { const k = this.#k, v = this.#v; let i = k.length; k.push(key); v.push(val); while (i) { const p = (i - 1) >> 1; if (k[p]! <= key) break; k[i] = k[p]!; v[i] = v[p]!; i = p; } k[i] = key; v[i] = val; }
  pop(): number { const k = this.#k, v = this.#v, top = v[0]!, key = k.pop()!, val = v.pop()!, n = k.length; if (n) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= n) break; if (c + 1 < n && k[c + 1]! < k[c]!) c++; if (k[c]! >= key) break; k[i] = k[c]!; v[i] = v[c]!; i = c; } k[i] = key; v[i] = val; } return top; }
}

export type RouteAnswer = { ready: false } | { ready: true; path: Path | null };
/** Calcula en un hilo aparte: un trayecto largo no frena el mapa en vivo. Se carga al primer pedido y, sin uso, libera la memoria. */
export function roadService(file = ROADS_FILE, idleMs = 20 * 60_000) {
  let worker: Worker | null = null, turnId = 0, idle: ReturnType<typeof setTimeout> | null = null;
  const waiting = new Map<number, { ok: (p: Path | null) => void; no: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  const stop = (why: string) => { const w = worker; worker = null; if (idle) clearTimeout(idle); for (const x of waiting.values()) { clearTimeout(x.timer); x.no(new Error(why)); } waiting.clear(); return w?.terminate(); };
  const open = () => {
    if (worker) return worker;
    const w = worker = new Worker(new URL('./roads-worker.ts', import.meta.url), { workerData: file }); w.unref();
    w.on('message', (m: { id: number; path: Path | null }) => { const x = waiting.get(m.id); if (!x) return; waiting.delete(m.id); clearTimeout(x.timer); x.ok(m.path); });
    w.on('error', (e) => { console.error('[trayecto]', e); if (worker === w) void stop('El cálculo del trayecto falló.'); });
    return w;
  };
  return {
    async route(from: At, to: At, heading: number | null): Promise<RouteAnswer> {
      if (!worker && !(await access(file).then(() => true, () => false))) return { ready: false };
      if (waiting.size >= 30) throw new Error('Demasiados trayectos a la vez.');
      const w = open(), id = ++turnId;
      if (idle) clearTimeout(idle); idle = setTimeout(() => { if (!waiting.size) void stop(''); }, idleMs); idle.unref();
      const path = await new Promise<Path | null>((ok, no) => { const timer = setTimeout(() => { waiting.delete(id); no(new Error('El trayecto tardó demasiado.')); }, 20_000); waiting.set(id, { ok, no, timer }); w.postMessage({ id, from, to, heading }); });
      return { ready: true, path };
    },
    close: () => stop('Cerrando.'),
  };
}
