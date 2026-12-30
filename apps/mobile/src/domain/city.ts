/** Cada cuánto se vuelve a preguntar en qué ciudad está: solo si se movió y no más de una vez por minuto. */
const MOVED_M = 1_000, EVERY_MS = 60_000;
export interface Asked { lat: number; lon: number; at: number }
export function shouldAsk(last: Asked | null, lat: number, lon: number, now: number): boolean {
  if (!last) return true;
  if (now - last.at < EVERY_MS) return false;
  return Math.hypot(lat - last.lat, (lon - last.lon) * Math.cos((lat * Math.PI) / 180)) * 111_195 >= MOVED_M;
}
