import type { Currency } from '@alas/core/types';
import { formatMinor } from '@alas/core/settlement';

export const TZ = 'America/Asuncion';
/** Un dato que falta. En pantalla va con <NoData />, que se lee "Sin dato". */
export const NO_DATA = '—';
export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0)).join('').toUpperCase() || '?';

// useGrouping 'always': en español Intl no separa los miles de cuatro cifras.
const nf = (d: number, min = 0) => new Intl.NumberFormat('es-PY', { maximumFractionDigits: d, minimumFractionDigits: min, useGrouping: 'always' });
const N0 = nf(0), N1 = nf(1), N2 = nf(2);
type Maybe<T> = T | null | undefined;
const has = (v: Maybe<number>): v is number => v !== null && v !== undefined && Number.isFinite(v);

export const int = (v: Maybe<number>) => (has(v) ? N0.format(v) : NO_DATA);
export const dec = (v: Maybe<number>, d: 1 | 2 = 1) => (has(v) ? (d === 1 ? N1 : N2).format(v) : NO_DATA);
/** Metros a kilómetros con un decimal. */
export const km = (m: Maybe<number>) => (has(m) ? `${N1.format(m / 1000)} km` : NO_DATA);
export const kmFromKm = (v: Maybe<number | string>) => (v === null || v === undefined || v === '' ? NO_DATA : `${N1.format(Number(v))} km`);
export const pct = (ratio: Maybe<number>) => (has(ratio) ? `${N0.format(ratio * 100)} %` : NO_DATA);
export const speed = (mps: Maybe<number>) => (has(mps) ? `${N0.format(mps * 3.6)} km/h` : NO_DATA);
export const meters = (v: Maybe<number>) => (has(v) ? `${N0.format(v)} m` : NO_DATA);

export function money(minor: Maybe<string | number | bigint>, c: Currency): string {
  if (minor === null || minor === undefined || minor === '') return NO_DATA;
  return formatMinor(BigInt(minor), c);
}

/** Precio por km: decimal exacto como texto ("3500.0000"), sin pasar por número. */
export function price(v: Maybe<string>, c: Currency): string {
  if (!v) return NO_DATA;
  const [i = '0', f = ''] = v.split('.');
  let frac = f.replace(/0+$/, '');
  if (c === 'USD') frac = frac.padEnd(2, '0');
  return `${c === 'PYG' ? 'Gs.' : 'US$'} ${i.replace(/\B(?=(\d{3})+$)/g, '.')}${frac ? `,${frac}` : ''}`;
}

/** "3.500,25" → "3500.25". El punto separa miles y la coma decimales; "3.5" es ambiguo y se rechaza. */
export function parseDecimal(text: string): string | null {
  const s = text.trim().replace(/\s/g, '');
  const m = /^(-?)(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?$/.exec(s);
  if (!m) return null;
  const i = (m[2] ?? '').replace(/\./g, '').replace(/^0+(?=\d)/, '');
  return `${m[1] ?? ''}${i}${m[3] ? `.${m[3]}` : ''}`;
}
/** Número o decimal de la API → texto para un campo ("3500.25" → "3500,25"). */
export const toInput = (v: Maybe<string | number>) => (v === null || v === undefined ? '' : String(v).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '').replace('.', ','));

/** Importe escrito por una persona → unidad mínima como texto. null = no se entiende. */
export function parseMinor(text: string, c: Currency): string | null {
  const v = parseDecimal(text);
  if (v === null) return null;
  const [i = '0', f = ''] = v.split('.');
  const digits = c === 'PYG' ? 0 : 2;
  if (f.length > digits) return null;
  return BigInt(i.replace('-', '') + f.padEnd(digits, '0')).toString().replace(/^(?=[1-9])/, v.startsWith('-') ? '-' : '');
}

// ───────── Fechas ─────────
const dtf = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('es-PY', { timeZone: TZ, hourCycle: 'h23', ...o });
const PARTS = dtf({ year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
interface Parts { y: string; mo: string; d: string; h: string; mi: string; s: string }
function parts(t: string | number | Date): Parts | null {
  const date = new Date(t);
  if (Number.isNaN(date.getTime())) return null;
  const p = Object.fromEntries(PARTS.formatToParts(date).map((x) => [x.type, x.value]));
  return { y: p['year'] ?? '', mo: p['month'] ?? '', d: p['day'] ?? '', h: p['hour'] ?? '', mi: p['minute'] ?? '', s: p['second'] ?? '' };
}
const fmt = (t: Maybe<string | number>, f: (p: Parts) => string) => { const p = t === null || t === undefined ? null : parts(t); return p ? f(p) : NO_DATA; };

export const dateTime = (t: Maybe<string | number>) => fmt(t, (p) => `${p.d}/${p.mo}/${p.y} ${p.h}:${p.mi}`);
export const date = (t: Maybe<string>) => (t && /^\d{4}-\d{2}-\d{2}$/.test(t) ? t.split('-').reverse().join('/') : fmt(t, (p) => `${p.d}/${p.mo}/${p.y}`));
export const time = (t: Maybe<string | number>) => fmt(t, (p) => `${p.h}:${p.mi}`);
export const timeS = (t: Maybe<string | number>) => fmt(t, (p) => `${p.h}:${p.mi}:${p.s}`);

/** Día calendario en Paraguay, YYYY-MM-DD. */
export const dayPy = (t: string | number | Date) => { const p = parts(t); return p ? `${p.y}-${p.mo}-${p.d}` : ''; };
/** Primer y último día de un mes YYYY-MM. */
export function monthRange(month: string): { from: string; to: string } {
  const [y = 1970, m = 1] = month.split('-').map(Number);
  return { from: `${month}-01`, to: `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}` };
}
export function addMonths(month: string, n: number): string {
  const [y = 1970, m = 1] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}
export function monthName(month: string): string {
  const s = new Intl.DateTimeFormat('es-PY', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${month}-01T00:00:00Z`));
  return s.charAt(0).toUpperCase() + s.slice(1);
}
/** "2026-12-28T14:30" escrito en hora de Paraguay → ISO en UTC. */
export function localToIso(local: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(local)) return null;
  const asUtc = Date.parse(`${local.slice(0, 16)}:00Z`);
  if (Number.isNaN(asUtc)) return null;
  const offset = (t: number) => { const p = parts(t); return p ? Date.parse(`${p.y}-${p.mo}-${p.d}T${p.h}:${p.mi}:${p.s}Z`) - t : 0; };
  const first = asUtc - offset(asUtc);
  return new Date(asUtc - offset(first)).toISOString();
}

export function duration(s: Maybe<number>): string {
  if (!has(s)) return NO_DATA;
  const min = Math.floor(s / 60);
  if (min < 1) return `${Math.round(s)} s`;
  const h = Math.floor(min / 60);
  return h ? `${h} h ${String(min % 60).padStart(2, '0')} min` : `${min} min`;
}
/** Lo que falta para una hora: en la última hora, minuto y segundo. Pasada la hora, cuánto hace. */
export function countdown(ms: number): string {
  const s = Math.floor(Math.abs(ms) / 1000), two = (n: number) => String(n).padStart(2, '0');
  if (ms <= 0) return s < 60 ? 'Ahora' : `${duration(s)} tarde`;
  if (s >= 86400) return `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h`;
  return s >= 3600 ? duration(s) : `${two(Math.floor(s / 60))}:${two(s % 60)}`;
}
export function ago(t: Maybe<string | number>, now: number): string {
  if (t === null || t === undefined) return NO_DATA;
  const s = Math.max(0, Math.round((now - new Date(t).getTime()) / 1000));
  if (s < 60) return `hace ${s} s`;
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  return `hace ${Math.floor(s / 86400)} días`.replace('hace 1 días', 'hace 1 día');
}
