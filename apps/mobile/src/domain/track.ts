import { simplify } from '@alas/core/gps';
import type { PointRow } from '../data/store.ts';

export type Pt = [lon: number, lat: number];
export interface TrailConfig { gapMs: number; maxAccuracyM: number }
/** Lo que se le pregunta al servidor: puntos seguidos de un mismo tramo. */
export interface StreetAsk { run: number; from: number; points: [lat: number, lon: number, accuracyM: number | null][] }

/** Los últimos puntos se preguntan de nuevo con los que siguen: recién ahí se sabe bien por qué calle iba. */
const AGAIN = 14, SETTLE = 6, CHUNK = 400;
/** De a cuántos puntos se deja de rehacer lo ya dibujado. */
const PACK = 60;
interface Run { pts: PointRow[]; /** Por punto, el camino por la calle desde el anterior; termina donde va ese punto. */ via: (Pt[] | undefined)[]; /** Cuántos ya tienen respuesta. */ done: number; packed: { to: number; line: Pt[] }; rough: { from: number; to: number; line: Pt[] } | null }

const raw = (p: PointRow): Pt => [p.lon, p.lat];
const thin = (line: Pt[], m: number): Pt[] => simplify(line.map(([lon, lat]) => ({ lon, lat })), m).map((p) => [p.lon, p.lat]);

/**
 * El recorrido de un viaje para dibujar. Con internet va por las calles; sin internet, de punto a punto, y se corrige al volver.
 * Entre dos tramos con señal no se dibuja nada: no se sabe por dónde fue. No toca los km ni lo guardado.
 */
export class Trail {
  readonly tripId: string;
  readonly #cfg: TrailConfig;
  #runs: Run[] = [];
  #seq = 0;
  #open = false;

  constructor(tripId: string, cfg: TrailConfig) { this.tripId = tripId; this.#cfg = cfg; }

  /** Suma lo nuevo. `all` lee el viaje entero: solo al empezar o si faltan puntos en el medio, que en un día largo son miles. */
  sync(last: PointRow | null, all: () => PointRow[]): void {
    if (!last || last.seq === this.#seq) return;
    if (this.#open && last.seq === this.#seq + 1) this.#add(last);
    else { this.#runs = []; for (const p of all()) this.#add(p); }
    this.#open = true; this.#seq = last.seq;
  }
  #add(p: PointRow): void {
    if (p.accuracy_m !== null && p.accuracy_m > this.#cfg.maxAccuracyM) return;
    const run = this.#runs.at(-1), prev = run?.pts.at(-1);
    if (!prev || p.t_ms - prev.t_ms > this.#cfg.gapMs) this.#runs.push({ pts: [p], via: [], done: 0, packed: { to: 0, line: [] }, rough: null });
    else run!.pts.push(p);
  }

  /** Lo próximo para preguntar, primero lo más nuevo. null = está todo. */
  ask(): StreetAsk | null {
    for (let run = this.#runs.length - 1; run >= 0; run--) {
      const { pts, done } = this.#runs[run]!; if (pts.length < 2 || done >= pts.length) continue;
      const from = Math.max(0, done - AGAIN);
      return { run, from, points: pts.slice(from, from + CHUNK).map((p) => [+p.lat.toFixed(6), +p.lon.toFixed(6), p.accuracy_m === null ? null : Math.round(p.accuracy_m)]) };
    }
    return null;
  }
  answer({ run, from, points }: StreetAsk, steps: readonly Pt[][]): void {
    const r = this.#runs[run]; if (!r || steps.length !== points.length) return;
    // Lo ya decidido no se mueve; solo lo último, que se eligió sin saber cómo seguía.
    for (let i = from ? from + SETTLE : 0; i < from + steps.length; i++) if (steps[i - from]!.length) r.via[i] = steps[i - from]!;
    r.done = Math.max(r.done, from + steps.length); r.rough = null;
  }

  /** Dónde dibujar el camión y por dónde llegó. Una lectura imprecisa no lo manda a otra cuadra si hay una buena reciente. */
  spot(last: PointRow): { lat: number; lon: number; via: Pt[] } {
    const run = this.#runs.at(-1), i = (run?.pts.length ?? 0) - 1, p = run?.pts[i];
    if (!run || !p || last.t_ms - p.t_ms > this.#cfg.gapMs) return { lat: last.lat, lon: last.lon, via: [] };
    const via = run.via[i], end = via?.at(-1) ?? raw(p);
    return { lat: end[1], lon: end[0], via: via && i ? via.slice(0, -1) : [] };
  }

  lines(): Pt[][] { return this.#runs.filter((r) => r.pts.length > 1).map((r) => this.#line(r)); }
  #line(r: Run): Pt[] {
    const settled = Math.max(0, r.done - AGAIN), piece = (from: number, to: number) => { const out: Pt[] = []; for (let i = from; i < to; i++) out.push(...(r.via[i] ?? [raw(r.pts[i]!)])); return out; };
    if (settled - r.packed.to >= PACK) r.packed = { to: settled, line: [...r.packed.line, ...thin(piece(r.packed.to, settled), 2)] };
    const from = Math.max(r.done, r.packed.to), n = r.pts.length, line = [...r.packed.line, ...piece(r.packed.to, from)];
    // Sin internet puede ser todo el día: lo crudo también se simplifica una vez cada tanto.
    if (n - from >= PACK && (!r.rough || r.rough.from !== from || n - r.rough.to >= PACK)) r.rough = { from, to: n, line: thin(piece(from, n), 6) };
    if (r.rough?.from === from) line.push(...r.rough.line, ...piece(r.rough.to, n)); else line.push(...piece(from, n));
    return line;
  }
}
