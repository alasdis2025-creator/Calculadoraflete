import { useState } from 'react';
import { api, useMe } from './session.tsx';
import { addMonths, dayPy, monthRange } from './format.ts';
import type { Track } from './types.ts';

export type Period = 'todo' | 'hoy' | 'semana' | 'mes' | 'anterior' | 'fechas';
export const PERIODS: { value: Exclude<Period, 'fechas'>; label: string }[] = [{ value: 'todo', label: 'Todas las fechas' }, { value: 'hoy', label: 'Hoy' }, { value: 'semana', label: 'Últimos 7 días' }, { value: 'mes', label: 'Este mes' }, { value: 'anterior', label: 'Mes pasado' }];
/** Primer y último día, en Paraguay. */
export function periodRange(p: Period, nowMs: number): { from: string; to: string } {
  const today = dayPy(nowMs), month = today.slice(0, 7);
  if (p === 'hoy') return { from: today, to: today };
  if (p === 'semana') return { from: dayPy(nowMs - 6 * 86_400_000), to: today };
  if (p === 'mes') return monthRange(month);
  if (p === 'anterior') return monthRange(addMonths(month, -1));
  return { from: '', to: '' };
}

/** Baja la hoja de un viaje, con su recorrido sobre el mapa. Sin permiso para ver recorridos sale sin él. */
export function useTripSheet() {
  const me = useMe(), [busy, setBusy] = useState<string | null>(null), [error, setError] = useState<unknown>(null);
  const run = async (t: { id: string; code: string }) => {
    setBusy(t.id); setError(null);
    try {
      let map: string | null = null;
      if (me.can('live.view')) {
        const track = await api.get<Track>(`/trips/${t.id}/track`);
        if (track.points.length > 1) map = await (await import('../map/route-photo.ts')).routePhoto(track);
      }
      await api.download(`/reports/trips/${t.id}/pdf`, `Reporte-${t.code}.pdf`, { map });
    } catch (e) { setError(e); } finally { setBusy(null); }
  };
  return { run, busy, error, clear: () => setError(null) };
}
