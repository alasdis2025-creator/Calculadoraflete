/** Asunción. En el resto del país amanece y anochece con pocos minutos de diferencia. */
const LAT = -25.3, LON = -57.6, RAD = Math.PI / 180;

/** Altura del sol sobre el horizonte, en grados. Fórmula de baja precisión del Almanaque Astronómico: error de segundos en la hora. */
export function sunAltitude(ms: number): number {
  const d = ms / 86_400_000 - 10_957.5; // días desde el 1/1/2000 a las 12 UTC
  const g = (357.529 + 0.98560028 * d) * RAD, L = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD, tilt = 23.439 * RAD;
  const dec = Math.asin(Math.sin(tilt) * Math.sin(L)), ra = Math.atan2(Math.cos(tilt) * Math.sin(L), Math.cos(L));
  const hour = ((18.697374558 + 24.06570982441908 * d) * 15 + LON) * RAD - ra;
  return Math.asin(Math.sin(LAT * RAD) * Math.sin(dec) + Math.cos(LAT * RAD) * Math.cos(dec) * Math.cos(hour)) / RAD;
}
/** Desde que el sol se pone hasta que sale en Paraguay. No depende de la zona horaria de la computadora. */
export const isNight = (ms: number) => sunAltitude(ms) < -0.833;
