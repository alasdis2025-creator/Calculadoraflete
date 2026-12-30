import { fieldLabel } from './diff.ts';
import { NO_DATA, parseDecimal, toInput } from './format.ts';
import type { Settings } from './types.ts';

export interface Param {
  key: string; label: string; unit?: string; /** Aclaración de una línea, detrás de un ícono. */ tip?: string;
  /** Valor guardado = valor escrito × factor. */ factor?: number;
  integer?: boolean; min?: number; max?: number; /** Texto libre en vez de número. */ text?: boolean;
  /** Clave: guardada no se vuelve a mostrar. */ secret?: boolean; /** Sí o no. */ toggle?: boolean;
  /** Se puede dejar vacío (null) y esto dice qué significa. */ empty?: string;
}
export interface Group { key: string; title: string; /** Al confirmar: lo que no se puede deshacer. */ warn?: string; fields: Param[] }

const GROUPS: Group[] = [
  { key: 'tracking', title: 'Seguimiento GPS', fields: [
    { key: 'movingIntervalS', label: 'Intervalo en marcha', unit: 'segundos' }, { key: 'stoppedIntervalS', label: 'Intervalo detenido', unit: 'segundos' },
    { key: 'maxAccuracyM', label: 'Precisión mínima', unit: 'metros' }, { key: 'maxSpeedKmh', label: 'Velocidad máxima', unit: 'km/h', tip: 'Más rápido se toma como error del GPS' },
    { key: 'stopSpeedKmh', label: 'Velocidad de parada', unit: 'km/h' }, { key: 'stopRadiusM', label: 'Radio de parada', unit: 'metros' },
    { key: 'minStopS', label: 'Parada desde', unit: 'minutos', factor: 60 }, { key: 'longStopS', label: 'Parada larga desde', unit: 'minutos', factor: 60 }, { key: 'alertStopS', label: 'Alertar parada desde', unit: 'minutos', factor: 60 }, { key: 'gapS', label: 'Sin señal desde', unit: 'segundos' },
    { key: 'lowBatteryPct', label: 'Batería baja', unit: '%', max: 100 }, { key: 'lowBatteryFactor', label: 'Ahorro de batería', unit: 'veces', tip: 'Con batería baja, el intervalo se multiplica por este número' }, { key: 'syncRetryBaseS', label: 'Primer reintento', unit: 'segundos' }, { key: 'syncRetryMaxS', label: 'Reintento máximo', unit: 'segundos' },
  ] },
  { key: 'validation', title: 'Validación de km', fields: [
    { key: 'useOdometer', label: 'Usar odómetro', toggle: true, tip: 'Apagado, los km salen solo del GPS' },
    { key: 'maxDiffPct', label: 'Diferencia GPS–odómetro', unit: '%' }, { key: 'maxDiffKm', label: 'Diferencia máxima', unit: 'km' }, { key: 'minCoverage', label: 'Señal GPS mínima', unit: '%', factor: 0.01, min: 0, max: 100 },
    { key: 'maxRouteDeviationPct', label: 'Diferencia con ruta', unit: '%' }, { key: 'maxTripKm', label: 'Viaje máximo', unit: 'km' },
  ] },
  { key: 'alerts', title: 'Alertas', fields: [
    { key: 'offlineMin', label: 'Sin conexión desde', unit: 'minutos' }, { key: 'syncLateMin', label: 'Sin datos desde', unit: 'minutos' }, { key: 'gpsLostMin', label: 'Sin GPS desde', unit: 'minutos' }, { key: 'maxTripHours', label: 'Viaje largo desde', unit: 'horas' },
    { key: 'noMovementHours', label: 'Sin movimiento desde', unit: 'horas' }, { key: 'finishPendingHours', label: 'Viaje sin cerrar', unit: 'horas', tip: 'Desde que llegó a destino' }, { key: 'routeDeviationM', label: 'Fuera de ruta', unit: 'metros' },
    { key: 'dailyHour', label: 'Resumen del día', unit: 'h', integer: true, min: 0, max: 23, empty: 'Apagado', tip: 'A qué hora llega la notificación' },
  ] },
  { key: 'map', title: 'Mapa', fields: [{ key: 'satelliteToken', label: 'Clave del satélite', text: true, secret: true, empty: 'Sin satélite', tip: 'De ArcGIS Location Platform' }] },
  { key: 'retention', title: 'Conservación', warn: 'Los puntos GPS más viejos se borran para siempre.', fields: [{ key: 'gpsDays', label: 'Conservar puntos GPS', unit: 'días', integer: true, min: 30, max: 36_500, empty: 'Siempre' }] },
];
/** Comparan contra el odómetro: sin él no hacen nada. */
const ONLY_ODOMETER = new Set(['maxDiffPct', 'maxDiffKm']);
/** Los grupos conocidos, en orden, más cualquier parámetro numérico que el servidor agregue y acá todavía no tenga nombre. */
export function groups(s: Settings): Group[] {
  return GROUPS.filter((g) => s[g.key]).map((g) => {
    const known = new Set(g.fields.map((f) => f.key));
    return { ...g, fields: [...g.fields.filter((f) => f.key in s[g.key]! && !(s[g.key]!.useOdometer === false && ONLY_ODOMETER.has(f.key))), ...Object.entries(s[g.key]!).filter(([k, v]) => !known.has(k) && typeof v === 'number').map(([key]) => ({ key, label: fieldLabel(key) }))] };
  });
}
/** Nombre y valor de un parámetro para el historial. */
export function paramShow(group: string | null, key: string, v: unknown): { label: string; value: string } {
  const f = GROUPS.find((g) => g.key === group)?.fields.find((x) => x.key === key), text = f ? paramText(f, v) : String(v ?? '');
  return { label: f?.label ?? fieldLabel(key), value: text ? `${text}${f?.unit ? ` ${f.unit}` : ''}` : f?.empty ?? NO_DATA };
}
const round = (n: number) => Number(n.toFixed(6));
export const YES = 'Sí';
const HIDDEN = '••••••••';
export const paramText = (f: Param, v: unknown): string => (f.toggle ? (v ? YES : 'No') : typeof v === 'number' ? toInput(round(v / (f.factor ?? 1))) : typeof v === 'string' ? (f.secret && v ? HIDDEN : v) : '');
export function parseParam(f: Param, text: string): { value: number | string | boolean | null } | { error: string } {
  const s = text.trim();
  if (f.toggle) return { value: s === YES };
  if (!s) return f.empty !== undefined ? { value: null } : { error: 'Completá este dato.' };
  if (f.secret) return /^[\w.~-]{20,2000}$/.test(s) ? { value: s } : { error: 'Pegá la clave completa.' };
  if (f.text) return /^https?:\/\/\S+$/.test(s) ? { value: s } : { error: 'Empieza con https://' };
  const d = parseDecimal(s), n = d === null ? NaN : Number(d);
  if (Number.isNaN(n)) return { error: 'Número no válido. Ejemplo: 1,5' };
  if (f.integer && !Number.isInteger(n)) return { error: 'Sin decimales.' };
  if (f.min !== undefined ? n < f.min : n <= 0) return { error: f.min !== undefined ? `Mínimo ${f.min}.` : 'Mayor que cero.' };
  if (f.max !== undefined && n > f.max) return { error: `Máximo ${f.max}.` };
  return { value: round(n * (f.factor ?? 1)) };
}
