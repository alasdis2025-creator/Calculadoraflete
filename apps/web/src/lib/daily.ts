// Fechas del resumen del día. Son días de calendario ("2026-12-30"), sin hora ni huso.
const DAY = 86_400_000, NAME = new Intl.DateTimeFormat('es-PY', { weekday: 'long', timeZone: 'UTC' });
export const shiftDay = (day: string, n: number): string => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);
export const weekday = (day: string): string => NAME.format(Date.parse(day)).slice(0, 3);
export function dayLabel(day: string, today: string): string {
  if (day === today) return 'Hoy';
  if (day === shiftDay(today, -1)) return 'Ayer';
  const s = NAME.format(Date.parse(day)); return s.charAt(0).toUpperCase() + s.slice(1);
}
