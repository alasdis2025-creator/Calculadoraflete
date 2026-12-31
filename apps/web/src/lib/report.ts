import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from './api.ts';
import { api, useMe } from './session.tsx';
import { addMonths, date, dayPy, money, monthRange } from './format.ts';
import type { Currency } from '@alas/core/types';
import type { ReportFormat, Track, TripReportRow } from './types.ts';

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

/** Con el mapa de cada viaje entran hasta acá, igual que en la API. */
export const MAX_SHEETS = 30;
/** Todas las fotos juntas: pasado esto, los viajes que faltan salen con el trazo solo. */
const MAX_MAPS = 20_000_000;
export const FORMAT: Record<ReportFormat, string> = { LISTA: 'Planilla', HOJAS: 'Con mapas', COMPLETO: 'Las dos' };
export const span = (from: string, to: string) => (from === to ? date(from) : `${date(from)} al ${date(to)}`);
export const amounts = (a: Record<Currency, string>) => (['PYG', 'USD'] as const).filter((c) => a[c] !== '0').map((c) => money(a[c], c)).join(' + ');
/** Lo que suma un grupo de viajes, con los mismos importes de la lista. */
export function sumOf(rows: readonly TripReportRow[]): { distanceM: number; amountMinor: Record<Currency, string>; unpriced: number } {
  const sum = { PYG: 0n, USD: 0n };
  let distanceM = 0, unpriced = 0;
  for (const t of rows) { distanceM += t.recognizedM ?? t.gpsM; if (t.price) sum[t.price.currency] += BigInt(t.price.totalMinor); else unpriced++; }
  return { distanceM, unpriced, amountMinor: { PYG: String(sum.PYG), USD: String(sum.USD) } };
}

/** Saca un reporte: arma las fotos de los mapas si hacen falta, lo guarda y lo baja. */
export function useMakeReport() {
  const me = useMe(), qc = useQueryClient(), [step, setStep] = useState<{ n: number; of: number } | null>(null);
  const refresh = () => { for (const k of ['/trips', '/reports/made', '/activity', 'activity-now']) void qc.invalidateQueries({ queryKey: [k] }); };
  const run = async (o: { ids: string[]; format: ReportFormat; from: string; to: string; again: boolean }) => {
    const maps: Record<string, string> = {};
    try {
      // Sin permiso para ver recorridos sale sin él.
      if (o.format !== 'LISTA' && me.can('live.view')) {
        let size = 0;
        for (const [i, id] of o.ids.entries()) {
          setStep({ n: i + 1, of: o.ids.length });
          const track = await api.get<Track>(`/trips/${id}/track`);
          if (track.points.length < 2 || size > MAX_MAPS) continue;
          const map = await (await import('../map/route-photo.ts')).routePhoto(track);
          if (map && size + map.length <= MAX_MAPS) { maps[id] = map; size += map.length; }
        }
      }
      await api.download('/reports/made', 'Reporte.pdf', { tripIds: o.ids, format: o.format, again: o.again, maps, ...(o.from ? { from: o.from } : {}), ...(o.to ? { to: o.to } : {}) });
      refresh();
    } catch (e) {
      // Otra persona lo sacó mientras tanto: la lista se pone al día y vuelve a preguntar.
      if (e instanceof ApiError && e.code === 'YA_REPORTADO') refresh();
      throw e;
    } finally { setStep(null); }
  };
  return { run, step };
}
/** Vuelve a bajar uno ya hecho: es el mismo archivo, y queda anotado. */
export function useOpenMade() {
  const qc = useQueryClient();
  return async (r: { id: string; code: string }) => { await api.download(`/reports/made/${r.id}/pdf`, `Reporte-${r.code}.pdf`, {}); for (const k of ['/reports/made', '/activity', 'activity-now']) void qc.invalidateQueries({ queryKey: [k] }); };
}
