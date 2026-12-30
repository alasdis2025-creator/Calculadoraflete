import { useEffect, useMemo, useRef, useState } from 'react';
import { approxMeters, type LatLon } from '../map/geo.ts';
import { api } from './session.tsx';
import type { LiveTruck } from './types.ts';
import type { Fix } from './tracker.ts';

/** Trayecto por las calles hasta el destino. Es una guía: los km del viaje los pone siempre el GPS. */
export interface Route { distanceM: number; durationS: number; line: [lon: number, lat: number][]; /** Metros desde el comienzo hasta cada punto. */ cum: number[] }
export interface Spot { m: number; off: number }
export interface Guide { key: string; line: [number, number][]; leftM: number; leftS: number }

export function measured(r: { distanceM: number; durationS: number; line: [number, number][] }): Route {
  const cum = [0]; for (let i = 1; i < r.line.length; i++) cum.push(cum[i - 1]! + approxMeters({ lon: r.line[i - 1]![0], lat: r.line[i - 1]![1] }, { lon: r.line[i]![0], lat: r.line[i]![1] }));
  return { ...r, cum };
}
/** Por dónde va. Donde la ruta pasa dos veces por el mismo lugar vale lo más cerca de lo ya andado. */
export function progress(r: Route, p: LatLon, from = 0): Spot {
  const kx = Math.cos((p.lat * Math.PI) / 180) * 111_195, ky = 111_195; let best: Spot = { m: from, off: Infinity }, score = Infinity;
  for (let i = 1; i < r.line.length; i++) {
    const [ax, ay] = [(r.line[i - 1]![0] - p.lon) * kx, (r.line[i - 1]![1] - p.lat) * ky], dx = (r.line[i]![0] - p.lon) * kx - ax, dy = (r.line[i]![1] - p.lat) * ky - ay, l2 = dx * dx + dy * dy, k = l2 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / l2)) : 0;
    const off = Math.hypot(ax + dx * k, ay + dy * k), m = r.cum[i - 1]! + (r.cum[i]! - r.cum[i - 1]!) * k, s = off + Math.min(60, Math.abs(m - from) / 100);
    if (s < score) { score = s; best = { m, off }; }
  }
  return best;
}
/** Lo que falta, desde `m` metros. */
export function ahead(r: Route, m: number): [number, number][] {
  const total = r.cum.at(-1)!; if (m <= 0) return r.line; if (m >= total) return r.line.slice(-1);
  let a = 1, z = r.cum.length - 1; while (a < z) { const q = (a + z) >> 1; if (r.cum[q]! <= m) a = q + 1; else z = q; }
  const [x0, y0] = r.line[a - 1]!, [x1, y1] = r.line[a]!, l = r.cum[a]! - r.cum[a - 1]!, k = l ? (m - r.cum[a - 1]!) / l : 0;
  return [[x0 + (x1 - x0) * k, y0 + (y1 - y0) * k], ...r.line.slice(a)];
}

/** Más lejos que esto de la línea ya no es el error del GPS: se fue por otro lado. */
const OFF_M = 70, AGAIN_MS = 12_000, RETRY_MS = 30_000, NEAR_M = 60;
/** Trayecto del camión que se mira: se pide una vez y otra solo si se desvía. */
export function useGuide(truck: LiveTruck | null, own: Fix | null): Guide | null {
  const lat = own?.lat ?? truck?.lat ?? null, lon = own?.lon ?? truck?.lon ?? null, heading = own ? own.headingDeg : truck?.headingDeg ?? null, accuracy = own ? own.accuracyM : truck?.accuracyM ?? null, moving = ((own ? own.speedMps : truck?.speedMps) ?? 0) > 2;
  const toLat = truck?.tripId ? truck.destinationLat ?? null : null, toLon = truck?.tripId ? truck.destinationLon ?? null : null, trip = toLat === null || toLon === null ? null : `${truck!.tripId} ${toLat} ${toLon}`;
  const [found, setFound] = useState<{ trip: string; n: number; route: Route } | null>(null), [at, setAt] = useState<{ now: number; shown: number }>({ now: 0, shown: 0 });
  const live = useRef({ trip, n: 0, asked: 0, busy: false, out: 0, m: 0, none: false }), box = live.current;
  if (box.trip !== trip) live.current = { trip, n: box.n, asked: 0, busy: false, out: 0, m: 0, none: false };
  const route = found && found.trip === trip ? found.route : null, ready = lat !== null && lon !== null;
  useEffect(() => {
    const s = live.current; if (!trip || !ready) return;
    if (route) {
      const p = progress(route, { lat, lon }, s.m);
      if (p.off <= Math.max(OFF_M, (accuracy ?? 0) * 2)) { s.out = 0; const before = s.m; s.m = p.m; if (p.m !== before) setAt({ now: p.m, shown: Math.min(before, p.m) }); return; }
      if (++s.out < 2) return;
    }
    if (s.busy || s.none || Date.now() - s.asked < (route ? AGAIN_MS : s.asked ? RETRY_MS : 0)) return;
    s.busy = true; s.asked = Date.now();
    void api.get<{ ready: boolean; path: { distanceM: number; durationS: number; line: [number, number][] } | null }>('/geo/route', { from: `${lat},${lon}`, to: `${toLat},${toLon}`, ...(moving && heading !== null ? { heading: Math.round(heading) } : {}) }).then(({ ready: installed, path }) => {
      if (live.current !== s) return;
      if (!path || path.line.length < 2) { s.none = !installed; return; }
      s.m = 0; s.out = 0; s.n++; setAt({ now: 0, shown: 0 }); setFound({ trip, n: s.n, route: measured(path) });
    }, () => { /* sin conexión: queda el trayecto que había y se vuelve a intentar */ }).finally(() => { s.busy = false; });
  }, [trip, ready, lat, lon, route]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => {
    if (!route || !found) return null;
    const total = route.cum.at(-1)!, left = Math.max(0, total - at.now), share = total ? left / total : 0;
    // La línea arranca en la posición anterior: el camión todavía viene andando hasta la última.
    return left < NEAR_M ? null : { key: `${found.trip} ${found.n}`, line: ahead(route, at.shown), leftM: route.distanceM * share, leftS: route.durationS * share };
  }, [route, found, at]);
}
