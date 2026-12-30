import type { DistanceInput, DistanceIssue, DistanceValidation, ValidationConfig } from '../types.ts';
import { SettlementError } from './errors.ts';
import { groupThousands } from './money.ts';

/**
 * El odómetro se guarda con un decimal (0,1 km): por debajo de 100 m, una diferencia entre dos lecturas no se puede
 * distinguir del redondeo del propio dato.
 */
export const ODOMETER_RESOLUTION_M = 100;

/**
 * Diferencia máxima aceptada entre odómetro y GPS, en metros, para un viaje de `referenceM`:
 *
 *     máximo( mínimo(maxDiffPct % de la referencia, maxDiffKm), 100 m )
 *
 * Se tienen que cumplir LOS DOS límites, no cualquiera de ellos. Con los valores por defecto (5 % y 10 km):
 *  - viaje corto (8 km): manda el porcentaje, 400 m. Si alcanzara con "menos de 10 km", aceptaría cualquier cosa;
 *  - viaje largo (1.000 km): manda el tope, 10 km. Si alcanzara con el 5 %, dejaría pasar 50 km sin que nadie mire;
 *  - el cambio ocurre en 200 km (maxDiffKm / maxDiffPct);
 *  - viaje mínimo (menos de 2 km): rige el piso de resolución del odómetro.
 */
export function distanceToleranceM(referenceM: number, cfg: ValidationConfig): number {
  return Math.max(Math.min((referenceM * cfg.maxDiffPct) / 100, cfg.maxDiffKm * 1000), ODOMETER_RESOLUTION_M);
}

const isNonNegative = (n: number) => Number.isFinite(n) && n >= 0;
const isCount = (n: number) => Number.isSafeInteger(n) && n >= 0;

function check(i: DistanceInput, cfg: ValidationConfig): void {
  const input = (ok: boolean, what: string, v: unknown) => {
    if (!ok) throw new SettlementError('DISTANCIA_INVALIDA', `${what} inválido: ${String(v)}`);
  };
  input(i.odometerStartKm === null || isNonNegative(i.odometerStartKm), 'Odómetro inicial', i.odometerStartKm);
  input(i.odometerEndKm === null || isNonNegative(i.odometerEndKm), 'Odómetro final', i.odometerEndKm);
  input(isNonNegative(i.gpsM), 'Recorrido GPS', i.gpsM);
  input(isNonNegative(i.coverage) && i.coverage <= 1, 'Porcentaje de cobertura', i.coverage);
  input(isCount(i.validPoints), 'Número de puntos válidos', i.validPoints);
  input(isCount(i.mockedPoints), 'Número de puntos simulados', i.mockedPoints);
  input(i.unmeasuredM === undefined || isNonNegative(i.unmeasuredM), 'Tramo sin medir', i.unmeasuredM);
  input(i.routeM === null || (Number.isFinite(i.routeM) && i.routeM > 0), 'Largo de la ruta', i.routeM);
  for (const [k, v] of Object.entries({ maxDiffPct: cfg.maxDiffPct, maxDiffKm: cfg.maxDiffKm, maxRouteDeviationPct: cfg.maxRouteDeviationPct, maxTripKm: cfg.maxTripKm })) {
    if (!isNonNegative(v)) throw new SettlementError('CONFIGURACION_INVALIDA', `Parámetro ${k} inválido: ${String(v)}`);
  }
  if (!isNonNegative(cfg.minCoverage) || cfg.minCoverage > 1) throw new SettlementError('CONFIGURACION_INVALIDA', `Parámetro minCoverage inválido: ${String(cfg.minCoverage)}`);
}

/** 400 → "400 m"; 50645 → "50,6 km". */
function short(m: number): string {
  if (m < 1000) return `${Math.floor(m)} m`;
  const [whole, dec] = (Math.floor(m / 100) / 10).toFixed(1).split('.');
  return `${groupThousands(whole!)},${dec} km`;
}
/** Valor contra su máximo. Si redondeados se leen igual, van con todos los metros: "10,001 km (máx. 10,000 km)". */
function over(m: number, max: number): string {
  const full = (x: number) => (x < 1000 ? short(x) : `${groupThousands(String(Math.floor(x / 1000)))},${String(Math.floor(x) % 1000).padStart(3, '0')} km`);
  const f = short(m) === short(max) ? full : short;
  return `${f(m)} (máx. ${f(max)})`;
}
/** Trunca: 89,99 % no debe leerse como 90 %. */
const pct = (fraction: number) => `${(Math.floor(fraction * 1000) / 10).toFixed(1).replace('.', ',')} %`;

/**
 * Compara odómetro, GPS y ruta planificada. Nunca promedia ni completa km que nadie midió.
 *
 * Con `useOdometer: false` el GPS es la única medida: `suggestedM` es lo que midió, y sale solo si la señal cubrió
 * `minCoverage` del viaje y no hay puntos simulados. Lo que falte por un corte no se agrega: decide una persona.
 *
 * Con odómetro, `suggestedM` sale SOLO si hay odómetro utilizable, puntos GPS suficientes, cobertura ≥ minCoverage, ningún punto
 * simulado, y ambas mediciones coinciden dentro de `distanceToleranceM`. Cuando sale, es la distancia del ODÓMETRO:
 * el GPS mide de menos por construcción (los huecos sin señal no se suman y entre puntos se corta por la cuerda),
 * así que sirve para confirmar el odómetro y no para reemplazarlo. Si no coinciden, no se elige ninguna: null.
 *
 * Un desvío de ruta o un viaje más largo que maxTripKm no anulan la sugerencia (los km están medidos por dos fuentes),
 * pero sí obligan a revisar: `needsReview` puede ser true con `suggestedM` cargado.
 */
export function validateDistance(input: DistanceInput, cfg: ValidationConfig): DistanceValidation {
  check(input, cfg);
  const gpsM = Math.round(input.gpsM);
  const routeM = input.routeM === null ? null : Math.round(input.routeM);
  const issues: DistanceValidation['issues'] = [];
  const review = (code: DistanceIssue, detail: string) => { issues.push({ code, severity: 'REVISION', detail }); };

  let odometerM: number | null = null;
  if (!cfg.useOdometer) {
    if (gpsM > cfg.maxTripKm * 1000) review('GPS_EXCESIVO', `Viaje muy largo por GPS: ${over(gpsM, cfg.maxTripKm * 1000)}`);
  } else if (input.odometerStartKm === null || input.odometerEndKm === null) {
    const missing = input.odometerStartKm === null && input.odometerEndKm === null ? 'Faltan las dos lecturas' : input.odometerStartKm === null ? 'Falta la lectura inicial' : 'Falta la lectura final';
    review('ODOMETRO_FALTANTE', `${missing} del odómetro`);
  } else {
    // Cada lectura pasa a metros enteros antes de restar: 0.3 - 0.1 en coma flotante no da 0.2.
    const d = Math.round(input.odometerEndKm * 1000) - Math.round(input.odometerStartKm * 1000);
    if (d < 0) review('ODOMETRO_RETROCEDE', `Odómetro final menor que el inicial: ${short(-d)}`);
    else odometerM = d;
  }
  if (odometerM !== null && odometerM > cfg.maxTripKm * 1000) {
    review('ODOMETRO_EXCESIVO', `Viaje muy largo por odómetro: ${over(odometerM, cfg.maxTripKm * 1000)}`);
  }

  const gpsMeasured = input.validPoints >= 2 && (cfg.useOdometer || gpsM > 0);
  const gpsCovered = gpsMeasured && input.coverage >= cfg.minCoverage;
  if (!gpsMeasured) {
    review('GPS_INSUFICIENTE', 'Sin recorrido GPS');
  } else if (!gpsCovered) {
    review('COBERTURA_BAJA', `Señal GPS en ${pct(input.coverage)} del viaje (mín. ${pct(cfg.minCoverage)})`);
  }
  // La señal se mide en tiempo: un salto de un punto al otro casi no la baja y puede esconder muchos km. Con odómetro ya lo muestra la diferencia.
  const unmeasuredM = Math.round(input.unmeasuredM ?? 0), jumped = !cfg.useOdometer && gpsCovered && unmeasuredM > Math.max(distanceToleranceM(gpsM + unmeasuredM, cfg), 1000);
  if (jumped) review('SALTO_GPS', `Faltan ${short(unmeasuredM)} o más sin GPS`);
  if (input.mockedPoints > 0) {
    review('UBICACION_SIMULADA', `Ubicación simulada: ${input.mockedPoints} ${input.mockedPoints === 1 ? 'punto' : 'puntos'}`);
  }

  let diffPct: number | null = null;
  let agree = false;
  if (odometerM !== null && gpsMeasured) {
    // Referencia = la mayor de las dos: resultado simétrico, entre 0 y 100, y sin división por cero.
    const reference = Math.max(odometerM, gpsM);
    const diff = Math.abs(odometerM - gpsM);
    const tolerance = distanceToleranceM(reference, cfg);
    diffPct = reference === 0 ? 0 : Math.round((diff / reference) * 10_000) / 100;
    agree = diff <= tolerance;
    if (!agree) {
      review('DIFERENCIA_GPS_ODOMETRO', `GPS y odómetro difieren ${over(diff, tolerance)}`);
    }
  }

  if (routeM === null) {
    issues.push({ code: 'RUTA_NO_DISPONIBLE', severity: 'INFO', detail: 'Sin ruta prevista' });
  } else {
    const allowed = Math.max((routeM * cfg.maxRouteDeviationPct) / 100, ODOMETER_RESOLUTION_M);
    // Un GPS con huecos mide de menos: solo se compara con la ruta si la cobertura alcanza.
    const sources: [string, number | null][] = [['odómetro', odometerM], ['GPS', gpsCovered ? gpsM : null]];
    const off = sources.flatMap(([name, m]) => (m !== null && Math.abs(m - routeM) > allowed ? [`${name} ${short(m)}`] : []));
    if (off.length > 0) review('DESVIO_DE_RUTA', `Ruta prevista ${short(routeM)}, ${off.join(', ')} (máx. ±${short(allowed)})`);
  }

  const suggestedM = !gpsCovered || jumped || input.mockedPoints > 0 ? null : !cfg.useOdometer ? gpsM : agree ? odometerM : null;
  return { odometerM, gpsM, routeM, diffPct, issues, suggestedM, needsReview: issues.some((x) => x.severity === 'REVISION') };
}
