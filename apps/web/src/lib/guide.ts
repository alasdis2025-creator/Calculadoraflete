import { useEffect, useMemo, useRef, useState } from 'react';
import { ahead, ARRIVED_M, measured, progress, strayed } from '@alas/core/guide';
import type { Route, RoutePath } from '@alas/core/guide';
import { api } from './session.tsx';
import type { LiveTruck } from './types.ts';
import type { Fix } from './tracker.ts';

export interface Guide { key: string; line: [number, number][]; leftM: number; leftS: number }

const AGAIN_MS = 12_000, RETRY_MS = 30_000;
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
      if (!strayed(p.off, accuracy)) { s.out = 0; const before = s.m; s.m = p.m; if (p.m !== before) setAt({ now: p.m, shown: Math.min(before, p.m) }); return; }
      if (++s.out < 2) return;
    }
    if (s.busy || s.none || Date.now() - s.asked < (route ? AGAIN_MS : s.asked ? RETRY_MS : 0)) return;
    s.busy = true; s.asked = Date.now();
    void api.get<{ ready: boolean; path: RoutePath | null }>('/geo/route', { from: `${lat},${lon}`, to: `${toLat},${toLon}`, ...(moving && heading !== null ? { heading: Math.round(heading) } : {}) }).then(({ ready: installed, path }) => {
      if (live.current !== s) return;
      if (!path || path.line.length < 2) { s.none = !installed; return; }
      s.m = 0; s.out = 0; s.n++; setAt({ now: 0, shown: 0 }); setFound({ trip, n: s.n, route: measured(path) });
    }, () => { /* sin conexión: queda el trayecto que había y se vuelve a intentar */ }).finally(() => { s.busy = false; });
  }, [trip, ready, lat, lon, route]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => {
    if (!route || !found) return null;
    const total = route.cum.at(-1)!, left = Math.max(0, total - at.now), share = total ? left / total : 0;
    // La línea arranca en la posición anterior: el camión todavía viene andando hasta la última.
    return left < ARRIVED_M ? null : { key: `${found.trip} ${found.n}`, line: ahead(route, at.shown), leftM: route.distanceM * share, leftS: route.durationS * share };
  }, [route, found, at]);
}
