import { nameOf } from './fleet.ts';
import { dayPy, date, duration, km } from './format.ts';
import { ALERT_KIND, REPORT_KIND, type Tone } from './labels.ts';
import type { ActivityRow, AlertKind, ReportKind } from './types.ts';

export interface Told { title: string; detail: string; tone: Tone; /** Sigue pasando ahora. */ live: boolean; urgent: boolean }
const has = (...x: (string | null | undefined | false)[]) => x.filter(Boolean).join(' · ');
/** Una línea de la actividad, en palabras. */
export function tell(a: ActivityRow, now: number): Told {
  const running = a.tripStatus === 'EN_CURSO', route = [a.originName, a.destinationName].filter(Boolean).join(' → ');
  const t = (title: string, detail: string, tone: Tone, live = false, urgent = false): Told => ({ title, detail, tone, live, urgent });
  switch (a.kind) {
    case 'INICIO': return t('Inició viaje', route, running ? 'brand' : 'slate', running);
    case 'PARADA': {
      // Sin fin y con el viaje abierto, todavía está parado.
      const still = !a.endedAt && running, s = a.endedAt || still ? (Date.parse(a.endedAt ?? '') || now) - Date.parse(a.at) : null;
      return t(s === null ? 'Se detuvo' : `${still ? 'Detenido' : 'Se detuvo'} ${duration(Math.max(60, s / 1000))}`, a.detail ?? '', 'slate', still);
    }
    case 'LLEGADA': return t('Llegó a destino', a.detail ?? a.destinationName ?? '', 'green');
    case 'FIN': return t('Finalizó viaje', has(a.distanceM !== null && km(a.distanceM), a.startedAt && a.finishedAt && duration((Date.parse(a.finishedAt) - Date.parse(a.startedAt)) / 1000)), 'green');
    case 'REPORTE': return t(REPORT_KIND[a.sub as ReportKind] ?? 'Aviso', a.detail ?? '', a.sub === 'ACCIDENTE' ? 'red' : 'brand', false, a.sub === 'ACCIDENTE');
    case 'INFORME': { const what = a.sub?.replace('OFICINA_', ''); return t(what === 'NUEVO' ? 'Sacó un reporte' : what === 'REPETIDO' ? 'Volvió a sacar un reporte' : 'Volvió a descargar un reporte', a.detail ?? '', what === 'NUEVO' ? 'brand' : 'amber'); }
    case 'ALERTA': return t(ALERT_KIND[a.sub as AlertKind]?.label ?? 'Alerta', a.detail ?? '', a.resolvedAt ? 'slate' : 'red');
  }
}
export function dayLabel(t: string | number, now: number): string {
  const d = dayPy(t);
  return d === dayPy(now) ? 'Hoy' : d === dayPy(now - 86_400_000) ? 'Ayer' : date(d);
}
/** Separa por día una lista ya ordenada. */
export function byDay<T>(rows: readonly T[], at: (r: T) => string, now: number): { day: string; rows: T[] }[] {
  const out: { day: string; rows: T[] }[] = [];
  for (const r of rows) { const day = dayLabel(at(r), now), last = out.at(-1); if (last?.day === day) last.rows.push(r); else out.push({ day, rows: [r] }); }
  return out;
}
/** De lo nuevo, lo que merece interrumpir: salidas, llegadas, cierres, avisos, paradas largas y camiones que dejaron de transmitir. */
export const worthTelling = (a: ActivityRow): boolean => (a.kind === 'INFORME' ? !a.sub?.startsWith('OFICINA_') : a.kind === 'PARADA' ? a.sub !== 'NORMAL' && !a.endedAt : a.kind !== 'ALERTA' || (!a.resolvedAt && (a.sub === 'PERDIDA_GPS' || a.sub === 'SIN_SINCRONIZAR')));
/** Una parada común puede volverse larga: ahí cuenta como otra novedad. */
export const noticeKey = (a: ActivityRow) => (a.kind === 'PARADA' ? `${a.id}:${a.sub}` : a.id);
/** Enlace al mapa: el punto del aviso, o el camión si sigue en viaje. */
export function mapLink(a: Pick<ActivityRow, 'kind' | 'lat' | 'lon' | 'plate' | 'truckName' | 'truckId' | 'tripStatus'>, name: string): string | null {
  if (a.kind === 'INFORME') return '/reportes?ver=hechos';
  if (a.lat !== null && a.lon !== null) return `/?${new URLSearchParams({ punto: `${a.lat},${a.lon},${[name, nameOf(a)].filter(Boolean).join(' ')}` })}`;
  return a.truckId && a.tripStatus === 'EN_CURSO' ? `/?camion=${a.truckId}` : null;
}
