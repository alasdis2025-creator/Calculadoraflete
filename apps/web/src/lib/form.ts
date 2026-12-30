import type { Option } from '../ui/Select.tsx';
import { parseDecimal, toInput } from './format.ts';

export type FieldType = 'text' | 'number' | 'integer' | 'select' | 'bool' | 'textarea' | 'email' | 'tel' | 'password' | 'point' | 'size';
export interface FieldDef {
  key: string; label: string; type: FieldType; required?: boolean; /** Aclaración de una línea, detrás de un ícono. */ tip?: string; wide?: boolean; max?: number;
  options?: Option[]; /** Texto de la opción vacía. */ none?: string;
  /** Solo al crear, o solo al editar. */ only?: 'create' | 'edit';
  /** Valor inicial al crear. */ initial?: string | boolean;
  /** Aparece según lo cargado en los otros. */ when?: (values: FormValues) => boolean;
  check?: (value: string) => string | null;
  /** No hace falta para empezar: queda detrás de "Más datos". */ more?: boolean;
  /** Lo que se guarda si queda vacío. */ empty?: string; /** Un valor guardado que en realidad es "todavía no está": se muestra vacío. */ blank?: (value: string) => boolean;
  /** Se completa solo con lo escrito en los otros, hasta que alguien lo cambia. */ suggest?: (values: FormValues) => string;
}
export type FormValues = Record<string, string | boolean>;
type Row = Record<string, unknown>;

/** "-25,2867" no sirve acá: las coordenadas se copian de un mapa con punto decimal y coma entre las dos. */
export function parsePoint(text: string): { lat: number; lon: number } | null {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text);
  if (!m) return null;
  const lat = Number(m[1]), lon = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}
export const pointText = (lat: number, lon: number) => `${lat.toFixed(6)}, ${lon.toFixed(6)}`;

export const fieldsFor = (fields: FieldDef[], row: Row | null) => fields.filter((f) => !f.only || f.only === (row ? 'edit' : 'create'));

export function toValues(fields: FieldDef[], row: Row | null): FormValues {
  return Object.fromEntries(fieldsFor(fields, row).map((f) => {
    if (!row) return [f.key, f.initial ?? (f.type === 'bool' ? true : '')];
    if (f.type === 'point') return [f.key, typeof row['lat'] === 'number' && typeof row['lon'] === 'number' ? pointText(row['lat'], row['lon']) : ''];
    const v = f.blank?.(String(row[f.key] ?? '')) ? null : row[f.key];
    return [f.key, f.type === 'bool' ? !!v : f.type === 'number' || f.type === 'integer' ? toInput(v as string | number | null) : v === null || v === undefined ? '' : String(v)];
  }));
}

export function validate(fields: FieldDef[], values: FormValues, row: Row | null): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const f of fieldsFor(fields, row)) {
    const v = values[f.key];
    if (typeof v !== 'string' || (f.when && !f.when(values))) continue;
    const s = v.trim();
    if (!s) { if (f.required) errors[f.key] = f.type === 'select' ? 'Elegí una opción.' : 'Completá este dato.'; continue; }
    if (f.type === 'number' && parseDecimal(s) === null) errors[f.key] = 'Número no válido. Ejemplo: 1,5';
    else if (f.type === 'integer' && !/^-?\d+$/.test(parseDecimal(s) ?? '')) errors[f.key] = 'Sin decimales.';
    else if (f.type === 'point' && !parsePoint(s)) errors[f.key] = 'Ejemplo: -25.2867, -57.6470';
    else if (f.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) errors[f.key] = 'Revisá el correo.';
    else { const own = f.check?.(s); if (own) errors[f.key] = own; }
  }
  return errors;
}

function toBody(fields: FieldDef[], values: FormValues): Row {
  const body: Row = {};
  for (const f of fields) {
    const v = values[f.key];
    if (typeof v === 'boolean') { body[f.key] = v; continue; }
    const s = f.type === 'password' ? v ?? '' : (v ?? '').trim();
    if (f.type === 'point') { const p = parsePoint(s); if (p) { body['lat'] = p.lat; body['lon'] = p.lon; } } else if (f.type === 'password') { if (s) body[f.key] = s; } else if (!s) body[f.key] = f.empty ?? null;
    else body[f.key] = f.type === 'number' || f.type === 'integer' ? Number(parseDecimal(s)) : s;
  }
  return body;
}
/** Lo que se manda a la API: al crear, todo; al editar, solo lo que cambió. */
export function buildBody(fields: FieldDef[], values: FormValues, row: Row | null): Row {
  const used = fieldsFor(fields, row).filter((f) => !f.when || f.when(values));
  if (!row) return Object.fromEntries(Object.entries(toBody(used, values)).filter(([, v]) => v !== null));
  const before = toValues(fields, row);
  return toBody(used.filter((f) => values[f.key] !== before[f.key]), values);
}
