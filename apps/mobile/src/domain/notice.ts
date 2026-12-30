import { ARRIVED_M, measured, progress, strayed } from '@alas/core/guide';
import type { RoutePath } from '@alas/core/guide';
import { fmtDuration, fmtKm } from './format.ts';

/** La notificación fija del viaje: se ve también con la pantalla bloqueada. */
export interface TripNotice { title: string; body: string; more: string | null; startedMs: number; progress: number | null; size: 'CHICO' | 'GRANDE' | 'ABIERTO' }
export interface NoticeTrip { destination: string | null; startedMs: number; distanceM: number; truck: string; size: TripNotice['size'] }
interface At { lat: number; lon: number; accuracyM: number | null }

/** Lo que falta según el trayecto guardado. Fuera del trayecto no se sabe: no se muestra un número viejo. */
export function leftOn(path: RoutePath | null, at: At | null, from: number): { leftM: number; leftS: number; pct: number } | null {
  if (!path || !at || path.line.length < 2) return null;
  const r = measured(path), total = r.cum.at(-1)!, on = progress(r, at, from);
  if (!total || strayed(on.off, at.accuracyM)) return null;
  const left = Math.max(0, total - on.m), share = left / total;
  return { leftM: r.distanceM * share, leftS: r.durationS * share, pct: Math.round((1 - share) * 100) };
}

export function tripNotice(t: NoticeTrip, left: ReturnType<typeof leftOn>, gpsOff = false): TripNotice {
  const near = left !== null && left.leftM < ARRIVED_M;
  return {
    title: gpsOff ? 'El GPS está apagado' : t.destination ? `En viaje a ${t.destination}` : 'En viaje',
    body: gpsOff ? 'Tocá para encenderlo y seguir registrando' : `${t.truck} · ${fmtKm(t.distanceM)} recorridos`,
    more: gpsOff || !left ? null : near ? 'Llegaste al destino' : `Faltan ${fmtKm(left.leftM)} · ${fmtDuration(left.leftS * 1000)} aprox.`,
    startedMs: t.startedMs, progress: gpsOff || !left ? null : left.pct, size: t.size,
  };
}
