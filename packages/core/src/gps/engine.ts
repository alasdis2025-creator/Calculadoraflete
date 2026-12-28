import type { GpsPoint, PointVerdict, TrackingConfig } from '../types.ts';
import { groundM, offsetM } from './geo.ts';
import { cloneMeter, feed, isStillNoise, newMeter, totalM } from './meter.ts';
import type { Fix, Meter } from './meter.ts';

/** Puntos coherentes entre sí que hacen falta para creerle a una posición nueva antes que a la anterior. */
const QUORUM = 3;
/** Un salto de reloj mayor que esto, sostenido por menos de QUORUM puntos, es un reloj mal puesto. */
const CLOCK_LEAP_S = 86400;
const CLOCK_BACK_S = 3600;
const RECENT_IDS = 64;

interface Undo { meter: Meter; prev: Fix | null; last: Fix | null }

/** Todo el estado, serializable a JSON y de tamaño acotado. */
export interface EngineState {
  version: 1;
  meter: Meter;
  /** Último punto aceptado; entra al odómetro recién cuando el siguiente descarta que sea un pico. */
  last: Fix | null;
  /** Anterior a `last`, dentro del mismo tramo. */
  prev: Fix | null;
  /** Posiciones incompatibles con `last`, a la espera de quórum. */
  rivals: Fix[];
  /** Ids del tramo mientras no llega a QUORUM; `undo` es el estado previo al tramo. */
  young: string[];
  undo: Undo | null;
  recentIds: string[];
  sameTime: { t: number; keys: string[] };
}

/** El procesamiento por lotes escucha las correcciones; el teléfono no las necesita. */
export interface EngineHooks {
  verdict?(id: string, v: PointVerdict): void;
  measured?(p: Fix, totalM: number): void;
  gap?(from: Fix, to: Fix): void;
  undoGap?(): void;
}

export const newState = (): EngineState => ({
  version: 1, meter: newMeter(), last: null, prev: null, rivals: [], young: [], undo: null, recentIds: [], sameTime: { t: 0, keys: [] },
});

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function effectiveAccuracy(p: GpsPoint, cfg: TrackingConfig): number {
  // Sin dato (null, o 0 en Android): se admite, tratado como medianamente impreciso.
  return finite(p.accuracyM) && p.accuracyM !== 0 ? p.accuracyM : cfg.maxAccuracyM / 2;
}

export function toFix(p: GpsPoint, cfg: TrackingConfig): Fix {
  return { id: p.id, t: Date.parse(p.deviceTime) / 1000, lat: p.lat, lon: p.lon, acc: effectiveAccuracy(p, cfg), v: finite(p.speedMps) && p.speedMps >= 0 ? p.speedMps : null };
}

function validCoordinate(p: GpsPoint): boolean {
  return finite(p.lat) && finite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180
    && !(Math.abs(p.lat) < 0.001 && Math.abs(p.lon) < 0.001) && Number.isFinite(Date.parse(p.deviceTime));
}

export class Engine {
  s: EngineState;
  private readonly cfg: TrackingConfig;
  private readonly hooks: EngineHooks;

  constructor(cfg: TrackingConfig, state: EngineState = newState(), hooks: EngineHooks = {}) {
    this.cfg = cfg;
    this.s = state;
    this.hooks = hooks;
  }

  push(p: GpsPoint): PointVerdict {
    const v = this.judge(p);
    this.hooks.verdict?.(p.id, v);
    return v;
  }

  /** Metros incluyendo el último punto y el tramo en curso, sin modificar el estado. */
  distanceM(): number {
    if (!this.s.last) return this.s.meter.sum;
    const m = cloneMeter(this.s.meter);
    feed(m, this.s.last, this.cfg);
    return totalM(m);
  }

  /** Cierra el lote: mide el último punto y descarta una cola suelta con el reloj muy adelantado. */
  finish(): void {
    const { undo, last } = this.s;
    if (undo?.last && last && last.t - undo.last.t > CLOCK_LEAP_S) this.dropYoung('FUERA_DE_ORDEN');
    if (this.s.last) this.measure(this.s.last);
  }

  private judge(p: GpsPoint): PointVerdict {
    const s = this.s;
    if (s.recentIds.includes(p.id)) return 'DUPLICADO';
    s.recentIds.push(p.id);
    if (s.recentIds.length > RECENT_IDS) s.recentIds.shift();

    if (!validCoordinate(p)) return 'COORDENADA_INVALIDA';
    if (p.mocked === true) return 'SIMULADO';
    const f = toFix(p, this.cfg);
    const key = `${p.lat},${p.lon}`;
    if (s.sameTime.t !== f.t) s.sameTime = { t: f.t, keys: [key] };
    else if (s.sameTime.keys.includes(key)) return 'DUPLICADO';
    else if (s.sameTime.keys.length < RECENT_IDS) s.sameTime.keys.push(key);
    if (f.acc < 0 || f.acc > this.cfg.maxAccuracyM) return 'IMPRECISO';
    return this.place(f);
  }

  private place(p: Fix): PointVerdict {
    const s = this.s;
    if (!s.last) return this.accept(p);

    if (p.t < s.last.t) {
      const lastRanAhead = s.undo !== null && s.last.t - p.t > CLOCK_BACK_S && (s.undo.last === null || p.t >= s.undo.last.t);
      if (!lastRanAhead) return 'FUERA_DE_ORDEN';
      this.dropYoung('FUERA_DE_ORDEN');
      return this.place(p);
    }
    if (s.undo && !s.undo.last && p.t - s.last.t > CLOCK_LEAP_S) {
      this.dropYoung('FUERA_DE_ORDEN');
      return this.accept(p);
    }

    // Un salto deja dos sospechosos: `last` y el rival. El punto siguiente desempata.
    const [rival] = s.rivals;
    if (rival && s.rivals.length === 1 && s.prev && this.reachable(s.prev, rival) && this.reachable(rival, p)
      && (!this.reachable(s.last, p) || detourM(s.prev, rival, p) < detourM(s.prev, s.last, p))) {
      this.hooks.verdict?.(s.last.id, 'SALTO_IMPOSIBLE');
      this.hooks.verdict?.(rival.id, 'OK');
      s.last = rival;
      s.rivals = [];
    }

    const reachable = this.reachable(s.last, p);
    const lastRival = s.rivals[s.rivals.length - 1];
    const rivalFits = lastRival !== undefined && this.reachable(lastRival, p);
    // En un tramo recién empezado `last` no tiene más respaldo que su rival: gana la mayoría, o el movimiento más natural.
    const rivalFitsBetter = rivalFits && s.undo !== null
      && (s.rivals.length + 1 >= QUORUM || speedMps(lastRival, p) < 0.75 * speedMps(s.last, p));
    if (reachable && !rivalFitsBetter) return this.accept(p);

    s.rivals = rivalFits ? [...s.rivals, p] : [p];
    if (s.rivals.length < QUORUM) return 'SALTO_IMPOSIBLE';
    this.relocate();
    return this.noiseOrOk(p);
  }

  private accept(p: Fix): PointVerdict {
    const s = this.s;
    s.rivals = [];
    if (!s.last || p.t - s.last.t > this.cfg.gapS) {
      this.startSegment(p);
      return 'OK';
    }
    if (s.prev && isSpike(s.prev, s.last, p)) {
      this.hooks.verdict?.(s.last.id, 'SALTO_IMPOSIBLE');
    } else {
      this.measure(s.last);
      s.prev = s.last;
    }
    s.last = p;
    if (s.undo) {
      s.young.push(p.id);
      if (s.young.length >= QUORUM) { s.undo = null; s.young = []; }
    }
    return this.noiseOrOk(p);
  }

  private noiseOrOk(p: Fix): PointVerdict {
    return isStillNoise(this.s.meter, p, this.cfg) ? 'RUIDO_DETENIDO' : 'OK';
  }

  private measure(p: Fix): void {
    feed(this.s.meter, p, this.cfg);
    this.hooks.measured?.(p, totalM(this.s.meter));
  }

  /** Empieza a medir desde `p`. Lo que haya entre el último punto y `p` queda como hueco, sin sumar. */
  private startSegment(p: Fix): void {
    const s = this.s;
    s.undo = { meter: cloneMeter(s.meter), prev: s.prev, last: s.last };
    if (s.last) {
      this.measure(s.last);
      this.hooks.gap?.(s.last, p);
    }
    s.meter = newMeter(totalM(s.meter));
    s.prev = null;
    s.last = p;
    s.young = [p.id];
  }

  private dropYoung(v: PointVerdict): void {
    const s = this.s;
    const undo = s.undo!;
    for (const id of s.young) this.hooks.verdict?.(id, v);
    if (undo.last) this.hooks.undoGap?.();
    s.meter = undo.meter;
    s.prev = undo.prev;
    s.last = undo.last;
    s.undo = null;
    s.young = [];
  }

  /** Hay quórum en otra posición: si el tramo actual no lo tenía, era él el equivocado; si lo tenía, hueco. */
  private relocate(): void {
    const s = this.s;
    const [first, ...rest] = s.rivals as [Fix, ...Fix[]];
    s.rivals = [];
    if (s.undo) this.dropYoung('SALTO_IMPOSIBLE');
    this.startSegment(first);
    this.hooks.verdict?.(first.id, 'OK');
    for (const p of rest) {
      const v = this.accept(p); // fuera de la llamada opcional: sin hook, `?.()` no evalúa sus argumentos
      this.hooks.verdict?.(p.id, v);
    }
  }

  private reachable(a: Fix, b: Fix): boolean {
    return groundM(a, b) - a.acc - b.acc - 20 <= (this.cfg.maxSpeedKmh / 3.6) * (b.t - a.t);
  }
}

const speedMps = (a: Fix, b: Fix): number => groundM(a, b) / Math.max(1, b.t - a.t);
const detourM = (a: Fix, b: Fix, c: Fix): number => groundM(a, b) + groundM(b, c);

/**
 * `b` se aparta de la línea a-c más de lo que un vehículo puede hacer en ese tiempo (a·t1·t2/2 para una
 * aceleración a). Detecta puntos disparados que no llegan a superar la velocidad máxima.
 */
function isSpike(a: Fix, b: Fix, c: Fix): boolean {
  const t1 = b.t - a.t;
  const t2 = c.t - b.t;
  if (t1 + t2 <= 0) return false;
  const ab = offsetM(a, b);
  const ac = offsetM(a, c);
  const k = t1 / (t1 + t2);
  const off = Math.hypot(ab.x - ac.x * k, ab.y - ac.y * k);
  const noise = 2 * Math.max(15, b.acc) + (Math.max(15, a.acc) + Math.max(15, c.acc)) / 2;
  const reach = (t1 * t2) / 2;
  if (off > noise + 6 * reach) return true;
  if (off <= noise || a.v === null || b.v === null || c.v === null) return false;
  // Zona dudosa: ambos tramos tienen que contradecir la velocidad que informa el propio GPS en los tres puntos…
  const v = Math.max(a.v, b.v, c.v);
  if (Math.min(speedMps(a, b), speedMps(b, c)) <= 1.3 * v + noise / Math.max(1, Math.min(t1, t2))) return false;
  // …y además la aceleración ser poco creíble, o el punto ser una ida y vuelta.
  const back = groundM(a, c);
  return off > noise + 3 * reach || ((v > 1 || back <= noise) && detourM(a, b, c) > 2 * back);
}
