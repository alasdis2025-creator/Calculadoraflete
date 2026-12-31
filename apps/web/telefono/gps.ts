// El GPS y los permisos del teléfono simulado. Sin viaje está quieto en ALAS; con viaje, avanza por las calles.
export type LonLat = [number, number];
export const phone = { gps: true, fg: true, bg: true, notif: true, saver: false };
const RAD = Math.PI / 180, far = (a: LonLat, b: LonLat) => Math.hypot((b[0] - a[0]) * RAD * Math.cos(a[1] * RAD), (b[1] - a[1]) * RAD) * 6371008;
let line: LonLat[] = [[-57.5281, -25.2849]], cum = [0], at = 0;

export function follow(path: LonLat[]) { if (path.length < 2) return; line = path; cum = [0]; for (let i = 1; i < path.length; i++) cum.push(cum[i - 1]! + far(path[i - 1]!, path[i]!)); at = 0; }
/** Avanza y dice cuánto pudo: al llegar, nada. */
export function advance(m: number): number { const was = at; at = Math.min(cum.at(-1)!, at + m); return at - was; }
export function here(): { lon: number; lat: number; headingDeg: number | null } {
  if (line.length < 2) return { lon: line[0]![0], lat: line[0]![1], headingDeg: null };
  let i = 1; while (i < line.length - 1 && cum[i]! < at) i++;
  const a = line[i - 1]!, b = line[i]!, t = Math.max(0, Math.min(1, (at - cum[i - 1]!) / (cum[i]! - cum[i - 1]! || 1)));
  return { lon: a[0] + (b[0] - a[0]) * t, lat: a[1] + (b[1] - a[1]) * t, headingDeg: (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * RAD), b[1] - a[1]) / RAD + 360) % 360 };
}
export function stop() { const p = here(); line = [[p.lon, p.lat]]; cum = [0]; at = 0; }
