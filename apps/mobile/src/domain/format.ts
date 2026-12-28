export const NO_DATA = '—';
/** Paraguay usa UTC-3 todo el año desde octubre de 2024. Muchos teléfonos no actualizaron su tabla horaria y restarían una hora en invierno. */
const ASUNCION_MS = -3 * 3600_000;
const num = (n: number, d: number): string => n.toLocaleString('es-PY', { minimumFractionDigits: d, maximumFractionDigits: d });

export const fmtKm = (m: number | null): string => (m === null ? NO_DATA : `${num(m / 1000, 1)} km`);
export const fmtOdo = (km: number | null): string => (km === null ? NO_DATA : `${num(km, Number.isInteger(km) ? 0 : 1)} km`);
export const fmtSpeed = (mps: number | null): string => (mps === null ? NO_DATA : `${num(mps * 3.6, 0)} km/h`);
export const fmtAccuracy = (m: number | null): string => (m === null ? NO_DATA : `± ${num(m, 0)} m`);
export function fmtDateTime(ms: number | null): string {
  if (ms === null) return NO_DATA;
  const s = new Date(ms + ASUNCION_MS).toISOString();
  return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}`;
}
export function fmtDuration(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}
export function fmtAgo(ms: number | null, now: number): string {
  if (ms === null) return NO_DATA;
  const s = Math.max(0, Math.round((now - ms) / 1000));
  return s < 60 ? `hace ${s} s` : `hace ${fmtDuration(s * 1000)}`;
}
