import type { DetectedStop, Geofence, GpsPoint, IsoTime, StopKind, TrackingConfig } from '../types.ts';
import { toFix } from './engine.ts';
import { groundM } from './geo.ts';
import type { LatLon } from './geo.ts';
import type { Fix } from './meter.ts';
import { canonicalOrder, isValidVerdict, processTrack } from './track.ts';

/** Puntos seguidos fuera del radio para dar por terminada una parada. */
const LEAVE_POINTS = 3;

interface Cluster { fixes: Fix[]; /** Se cortó por falta de señal o de datos, no porque se vio salir al camión. */ open: boolean; recentlyOutside: boolean }

const mean = (fixes: Fix[]): LatLon & { acc: number } => ({
  lat: fixes.reduce((s, f) => s + f.lat, 0) / fixes.length,
  lon: fixes.reduce((s, f) => s + f.lon, 0) / fixes.length,
  acc: fixes.reduce((s, f) => s + f.acc, 0) / fixes.length,
});
const durationS = (fixes: Fix[]): number => fixes[fixes.length - 1]!.t - fixes[0]!.t;

/**
 * Paradas demostradas por puntos válidos. Un hueco de señal corta la parada en la última evidencia: no se
 * supone que el camión siguió quieto. Con `now`, una parada queda abierta (`endedAt: null`) solo si hay
 * datos de hace menos de `gapS`.
 */
export function detectStops(points: GpsPoint[], geofences: Geofence[], cfg: TrackingConfig, now: IsoTime | null): DetectedStop[] {
  const sorted = canonicalOrder(points);
  const verdicts = processTrack(sorted, cfg).verdicts;
  const fixes = sorted.filter((_, i) => isValidVerdict(verdicts[i]!.verdict)).map((p) => toFix(p, cfg));
  const nowS = now === null ? null : Date.parse(now) / 1000;

  const stops: DetectedStop[] = [];
  let from = 0;
  for (let i = 1; i <= fixes.length; i++) {
    if (i < fixes.length && fixes[i]!.t - fixes[i - 1]!.t <= cfg.gapS) continue;
    const isLast = i === fixes.length;
    for (const c of clusters(fixes.slice(from, i), cfg)) {
      const stop = describe(c, geofences, cfg, isLast ? nowS : null);
      if (stop) stops.push(stop);
    }
    from = i;
  }
  return stops;
}

/** Agrupa un tramo sin huecos en permanencias dentro de un radio. */
function clusters(fixes: Fix[], cfg: TrackingConfig): Cluster[] {
  const out: Cluster[] = [];
  let inside: Fix[] = [];
  let outside: Fix[] = [];
  let sumLat = 0;
  let sumLon = 0;
  const add = (f: Fix): void => { inside.push(f); sumLat += f.lat; sumLon += f.lon; };
  const fits = (f: Fix, skip: number): boolean => {
    const n = inside.length - skip;
    return groundM({ lat: sumLat / n, lon: sumLon / n }, f) <= Math.max(1.5 * cfg.stopRadiusM, 3 * f.acc);
  };

  for (const f of fixes) {
    if (inside.length === 0 || fits(f, 0)) { outside = []; add(f); continue; }
    outside.push(f);
    if (outside.length < LEAVE_POINTS) continue;
    const pending = outside;
    outside = [];
    if (durationS(inside) >= cfg.minStopS) {
      out.push({ fixes: inside, open: false, recentlyOutside: false });
      inside = []; sumLat = 0; sumLon = 0;
      for (const p of pending) add(p);
      continue;
    }
    // Todavía no era una parada: la ventana avanza hasta contener la posición actual.
    let drop = 0;
    while (drop < inside.length && !fits(f, drop)) {
      sumLat -= inside[drop]!.lat;
      sumLon -= inside[drop]!.lon;
      drop++;
    }
    inside = inside.slice(drop);
    if (inside.length === 0) { sumLat = 0; sumLon = 0; }
    for (const p of pending) add(p);
  }
  if (inside.length > 0) out.push({ fixes: inside, open: true, recentlyOutside: outside.length > 0 });
  return out;
}

function describe(c: Cluster, geofences: Geofence[], cfg: TrackingConfig, nowS: number | null): DetectedStop | null {
  // Recorta la llegada y la salida: solo cuenta desde que está junto al centro.
  const rough = mean(c.fixes);
  const near = (f: Fix): boolean => groundM(rough, f) <= Math.max(cfg.stopRadiusM / 2, f.acc);
  const a = c.fixes.findIndex(near);
  const b = c.fixes.findLastIndex(near);
  if (a < 0 || b <= a) return null;
  const fixes = c.fixes.slice(a, b + 1);
  const evidenceS = durationS(fixes);
  if (evidenceS < cfg.minStopS) return null;
  const k = Math.min(3, Math.floor(fixes.length / 2));
  const netM = groundM(mean(fixes.slice(0, k)), mean(fixes.slice(-k)));
  if ((netM / evidenceS) * 3.6 >= cfg.stopSpeedKmh) return null;

  const last = c.fixes[c.fixes.length - 1]!;
  const ongoing = c.open && nowS !== null && nowS - last.t <= cfg.gapS;
  const start = fixes[0]!.t;
  const end = fixes[fixes.length - 1]!.t;
  const center = mean(fixes);
  const place = findPlace(center, Math.min(center.acc, cfg.stopRadiusM / 2), geofences);
  // La alerta se apoya en puntos recibidos, no en el tiempo transcurrido hasta `now`.
  const alert = place === null && evidenceS > cfg.alertStopS;
  const duration = ongoing && !c.recentlyOutside ? Math.max(evidenceS, nowS - start) : evidenceS;
  return {
    lat: center.lat, lon: center.lon,
    startedAt: new Date(start * 1000).toISOString(),
    endedAt: ongoing ? null : new Date(end * 1000).toISOString(),
    durationS: duration,
    kind: kindOf(place, duration, alert, cfg),
    geofenceId: place?.id ?? null,
    alert,
  };
}

function kindOf(place: Geofence | null, durationS: number, alert: boolean, cfg: TrackingConfig): StopKind {
  if (place?.isDestination) return 'EN_DESTINO';
  if (place && own(place)) return 'EN_DEPOSITO';
  if (alert) return 'POSIBLE_INCIDENCIA';
  return durationS >= cfg.longStopS ? 'PROLONGADA' : 'NORMAL';
}

const own = (g: Geofence) => g.kind === 'DEPOSITO' || g.kind === 'CENTRAL';
const rank = (g: Geofence): number => (g.isDestination ? 0 : own(g) ? 1 : 2);

function findPlace(at: LatLon, toleranceM: number, geofences: Geofence[]): Geofence | null {
  let best: { g: Geofence; d: number } | null = null;
  for (const g of geofences) {
    const d = groundM(at, g);
    if (d > g.radiusM + toleranceM) continue;
    if (!best || rank(g) < rank(best.g) || (rank(g) === rank(best.g) && d < best.d)) best = { g, d };
  }
  return best?.g ?? null;
}
