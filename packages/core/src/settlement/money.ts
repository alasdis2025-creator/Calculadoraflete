import type { Currency, SettlementLine } from '../types.ts';
import { SettlementError } from './errors.ts';

/** Unidades mínimas por unidad de moneda: el guaraní no tiene decimales, el dólar tiene centavos. */
const MINOR_PER_UNIT: Record<Currency, bigint> = { PYG: 1n, USD: 100n };
const EXTRA_KINDS: readonly string[] = ['VIATICO', 'PEAJE', 'AJUSTE'];
/** Metros por km × los 4 decimales del precio. */
const SCALE = 1000n * 10_000n;

function minorPerUnit(currency: Currency): bigint {
  if (currency !== 'PYG' && currency !== 'USD') throw new SettlementError('MONEDA_INVALIDA', `Moneda no admitida: ${String(currency)}`);
  return MINOR_PER_UNIT[currency];
}

/** "1234.5" → 12345000n (diezmilésimas). Mismo rango que numeric(14,4) y, como en la base, mayor que cero. */
function parsePrice(price: string): bigint {
  const m = typeof price === 'string' ? /^(\d{1,10})(?:\.(\d{1,4}))?$/.exec(price) : null;
  if (!m) throw new SettlementError('PRECIO_INVALIDO', `Precio por km inválido: "${String(price)}". Se espera un decimal con punto y hasta 4 decimales, por ejemplo "4500.50"`);
  const value = BigInt(m[1]! + (m[2] ?? '').padEnd(4, '0'));
  if (value === 0n) throw new SettlementError('PRECIO_INVALIDO', 'El precio por km debe ser mayor que cero');
  return value;
}

/** Precio fijo en unidad mínima: entero mayor que cero, hasta 15 cifras. */
function parseFixed(v: bigint | string): bigint {
  const n = typeof v === 'bigint' ? v : /^\d{1,15}$/.test(v) ? BigInt(v) : 0n;
  if (n <= 0n) throw new SettlementError('PRECIO_INVALIDO', `Precio fijo inválido: "${String(v)}"`);
  return n;
}

/**
 * Por km: base = metros reconocidos × precio por km / 1000, redondeada UNA vez, mitad hacia arriba, a la unidad mínima.
 * Precio fijo: base = el precio del viaje, sin depender de los km.
 * Los adicionales ya vienen en unidad mínima y se suman exactos.
 *
 * VIATICO y PEAJE deben ser positivos; solo AJUSTE puede restar. Si los ajustes superan lo que se paga, NO se recorta
 * a cero ni se devuelve un importe negativo: se lanza TOTAL_NEGATIVO para que una persona decida (corregir el ajuste o
 * tratar la deuda del proveedor aparte). Un total de exactamente cero es válido.
 *
 * `extras` no lleva moneda: quien llama debe pasar solo adicionales en la moneda de la tarifa.
 */
export function computeLine(i: { recognizedM: number | null; pricePerKm: string | null; fixedMinor: bigint | string | null; currency: Currency; extras: SettlementLine['extras'] }): SettlementLine {
  if ((i.pricePerKm == null) === (i.fixedMinor == null)) throw new SettlementError('PRECIO_INVALIDO', 'La tarifa lleva precio por km o precio fijo, uno de los dos');
  if (i.recognizedM === null ? i.pricePerKm !== null : !Number.isSafeInteger(i.recognizedM) || i.recognizedM < 0) {
    throw new SettlementError('KM_INVALIDO', `Los metros reconocidos deben ser un entero mayor o igual a cero: ${String(i.recognizedM)}`);
  }
  const factor = minorPerUnit(i.currency);
  const fixedMinor = i.fixedMinor == null ? null : parseFixed(i.fixedMinor);
  // Todo es ≥ 0, así que sumar medio divisor y truncar es mitad hacia arriba.
  const baseMinor = fixedMinor ?? (BigInt(i.recognizedM!) * parsePrice(i.pricePerKm!) * factor + SCALE / 2n) / SCALE;

  let totalMinor = baseMinor;
  const extras = i.extras.map((e) => {
    if (!EXTRA_KINDS.includes(e.kind)) throw new SettlementError('ADICIONAL_INVALIDO', `Tipo de adicional no admitido: ${String(e.kind)}`);
    if (typeof e.amountMinor !== 'bigint') throw new SettlementError('ADICIONAL_INVALIDO', `El importe de ${e.kind} debe ser bigint en unidad mínima`);
    if (e.kind !== 'AJUSTE' && e.amountMinor <= 0n) throw new SettlementError('ADICIONAL_INVALIDO', `${e.kind} debe ser mayor que cero; para descontar usá AJUSTE`);
    if (typeof e.reason !== 'string' || e.reason.trim().length < 5) throw new SettlementError('ADICIONAL_INVALIDO', `${e.kind} necesita un motivo de al menos 5 caracteres`);
    totalMinor += e.amountMinor;
    return { kind: e.kind, amountMinor: e.amountMinor, reason: e.reason };
  });
  if (totalMinor < 0n) {
    throw new SettlementError('TOTAL_NEGATIVO', `Los ajustes superan el importe del viaje: total ${formatMinor(totalMinor, i.currency)}`);
  }
  return { recognizedM: i.recognizedM, pricePerKm: i.pricePerKm, fixedMinor, currency: i.currency, baseMinor, extras, totalMinor };
}

/** "Gs. 1.234.567" / "US$ 1.234,56"; el signo va junto al número: "Gs. -500". Sin Intl, para dar lo mismo en todas las plataformas. */
export function formatMinor(v: bigint, c: Currency): string {
  const factor = minorPerUnit(c);
  const abs = v < 0n ? -v : v;
  const whole = groupThousands((abs / factor).toString());
  const cents = factor === 1n ? '' : `,${(abs % factor).toString().padStart(2, '0')}`;
  return `${c === 'PYG' ? 'Gs.' : 'US$'} ${v < 0n ? '-' : ''}${whole}${cents}`;
}

export function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+$)/g, '.');
}
