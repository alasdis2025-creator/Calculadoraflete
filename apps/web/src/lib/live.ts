import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './session.tsx';
import { ApiError } from './api.ts';
import { keepStream } from './sse.ts';
import { useTracker, type Fix, type TrackerState } from './tracker.ts';
import type { LiveTruck } from './types.ts';

/** Último dato de cualquier camión: el contacto más reciente con el servidor. */
export const lastContactOf = (trucks: LiveTruck[]): string | null => trucks.reduce<string | null>((max, t) => (t.lastContact && (!max || Date.parse(t.lastContact) > Date.parse(max)) ? t.lastContact : max), null);

const contact = (t: LiveTruck) => (t.lastContact ? Date.parse(t.lastContact) : 0);
/** Aplica novedades sobre la lista. No retrocede: un dato con contacto más viejo que el que ya se tiene se descarta. */
export function mergeLive(items: LiveTruck[], updates: ReadonlyMap<string, LiveTruck>): LiveTruck[] {
  if (!updates.size) return items;
  const seen = new Set<string>();
  const out = items.map((t) => {
    seen.add(t.truckId);
    const u = updates.get(t.truckId);
    return u && contact(u) >= contact(t) ? u : t;
  });
  for (const u of updates.values()) if (!seen.has(u.truckId)) out.push(u);
  return out;
}

/** El viaje de este mismo teléfono, cuando el servidor todavía no lo sabe o no contesta: su camión sigue en viaje y donde está ahora. */
export function withOwn(items: LiveTruck[], trip: TrackerState['trip'], fix: Fix | null, down: boolean): LiveTruck[] {
  const own = trip && items.find((t) => t.truckId === trip.truckId);
  if (!trip || !own || (own.tripId === trip.id && !down)) return items;
  const { info } = trip, known = own.tripId === trip.id, at = fix && (!own.gpsTime || fix.at > Date.parse(own.gpsTime)) ? fix : null;
  if (!known && !info) return items;
  return items.map((t) => (t !== own ? t : {
    ...t, distanceM: known ? Math.max(t.distanceM ?? 0, trip.m) : trip.m,
    ...(at ? { lat: at.lat, lon: at.lon, headingDeg: at.headingDeg, speedMps: at.speedMps, accuracyM: at.accuracyM, road: undefined, stopped: false, stoppedAt: null, gpsTime: new Date(at.at).toISOString(), gpsState: 'OK' as const } : {}),
    ...(known ? {} : { tripId: trip.id, tripCode: null, startedAt: info!.startedAt, driverName: info!.driverName, originName: null, destinationName: info!.destinationName, destinationLat: info!.destinationLat, destinationLon: info!.destinationLon, linkState: 'EN_LINEA' as const, lastContact: info!.startedAt }),
  }));
}

const KEY = ['live'];
/** Camiones en vivo: canal abierto y, además, consulta periódica (cada 60 s con canal, cada 15 s sin él). */
export function useLive() {
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);
  const pending = useRef(new Map<string, LiveTruck>());
  const q = useQuery({
    queryKey: KEY,
    queryFn: async ({ signal }) => {
      const { items } = await api.get<{ items: LiveTruck[] }>('/live', undefined, signal);
      // Si mientras respondía llegó una novedad más nueva por el canal, vale esa.
      const have = new Map(qc.getQueryData<LiveTruck[]>(KEY)?.map((t) => [t.truckId, t]));
      return items.map((t) => { const h = have.get(t.truckId); return h && contact(h) > contact(t) ? h : t; });
    },
    refetchInterval: connected ? 60_000 : 15_000,
  });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      const batch = pending.current;
      pending.current = new Map();
      qc.setQueryData<LiveTruck[]>(KEY, (old) => old && mergeLive(old, batch));
    };
    const close = keepStream({
      open: (signal) => api.stream('/live/stream', signal),
      onEvent: (e) => {
        if (e.event !== 'truck') return;
        try { const t = JSON.parse(e.data) as LiveTruck; pending.current.set(t.truckId, t); } catch { return; }
        // Las novedades se juntan: muchos camiones a la vez son un solo repintado.
        timer ??= setTimeout(flush, 300);
      },
      onState: (on) => { setConnected(on); if (on) void qc.invalidateQueries({ queryKey: KEY }); },
      isFatal: (e) => e instanceof ApiError && (e.status === 401 || e.status === 403),
    });
    return () => { close(); if (timer) clearTimeout(timer); };
  }, [qc]);
  const { trip, fix } = useTracker(), down = !!q.error, trucks = useMemo(() => q.data && withOwn(q.data, trip, fix, down), [q.data, trip, fix, down]);
  return useMemo(() => ({ trucks, connected, error: q.error, loading: q.isPending, updatedAt: q.dataUpdatedAt || null, lastData: trucks ? lastContactOf(trucks) : null, refetch: q.refetch }),
    [trucks, connected, q.error, q.isPending, q.dataUpdatedAt, q.refetch]);
}
