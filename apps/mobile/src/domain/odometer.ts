export const ODO_MAX = 9_999_999;

/**
 * "123.456" y "123456" son lo mismo; el decimal va con coma o con un solo dígito después del punto.
 * Lo ambiguo devuelve null en lugar de adivinar: de este número sale un pago.
 */
export function parseOdometer(raw: string): number | null {
  const s = raw.trim().replace(/\s/g, '');
  const m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d))?$/.exec(s) ?? /^(\d+)\.(\d)$/.exec(s);
  if (!m) return null;
  const n = Number(`${m[1]!.replace(/\./g, '')}.${m[2] ?? 0}`);
  return n <= ODO_MAX ? n : null;
}

export interface OdometerCheck { ok: boolean; /** Motivo para pedir confirmación; no impide continuar. */ warnings: string[] }
const km = (n: number): string => `${n.toLocaleString('es-PY', { maximumFractionDigits: 1 })} km`;

export function checkStart(value: number, referenceKm: number | null): OdometerCheck {
  if (referenceKm === null) return { ok: true, warnings: [] };
  if (value < referenceKm) return { ok: false, warnings: [`Menor al último (${km(referenceKm)}).`] };
  if (value - referenceKm > 5000) return { ok: false, warnings: [`${km(value - referenceKm)} más que el último.`] };
  return { ok: true, warnings: [] };
}

export function checkEnd(value: number, startKm: number, gpsM: number): OdometerCheck {
  if (value < startKm) return { ok: false, warnings: [`Menor al de salida (${km(startKm)}).`] };
  const odo = value - startKm, gps = gpsM / 1000, diff = Math.abs(odo - gps);
  if (diff > 10 && diff > 0.25 * Math.max(odo, gps)) return { ok: false, warnings: [`Recorrido: odómetro ${km(odo)}, GPS ${km(gps)}.`] };
  return { ok: true, warnings: [] };
}
