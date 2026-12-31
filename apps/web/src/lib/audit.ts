// La auditoría en palabras: quién, qué y sobre cuál.
import { actionLabel, fieldLabel, readableChanges, showValue } from './diff.ts';
import { NO_DATA } from './format.ts';
import { readable } from './labels.ts';
import { paramShow } from './params.ts';
import type { AuditRow } from './types.ts';

export type Names = Record<string, string>;
export const ENTITY: Record<string, string> = {
  trips: 'Viaje', stops: 'Parada', settlements: 'Pago', alerts: 'Alerta', settings: 'Parámetros', users: 'Usuario', providers: 'Proveedor', trucks: 'Camión', drivers: 'Conductor', places: 'Lugar', routes: 'Ruta', tariffs: 'Tarifa', devices: 'Rastreador', app_releases: 'App', trip_reports: 'Reporte',
};
const PARAMS: Record<string, string> = { tracking: 'Seguimiento GPS', validation: 'Validación de km', alerts: 'Alertas', map: 'Mapa', retention: 'Conservación' };
const NAMES = ['code', 'plate', 'legalName', 'fullName', 'name', 'username', 'imei', 'versionName'];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const text = (v: unknown, k: string) => { const x = v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : null; return typeof x === 'string' && x ? x : null; };

/** El nombre de lo que se tocó. */
export function targetName(r: AuditRow, names: Names): string | null {
  if (r.entity === 'settings') return PARAMS[r.entityId ?? ''] ?? readable(r.entityId ?? '');
  for (const v of [r.after, r.before]) for (const k of NAMES) { const x = text(v, k); if (x) return x; }
  return names[r.entityId ?? ''] ?? null;
}
/** Con "editó" o "agregó" falta decir qué; "aprobó el viaje" ya lo dice. */
const BARE = new Set(['CREAR', 'EDITAR', 'BORRAR', 'ASIGNAR']);
export function sentence(r: AuditRow): string {
  if (r.action === 'EXPORTAR') return r.entity === 'trip_reports' ? 'Sacó un reporte' : r.entity === 'trips' ? 'Descargó el reporte' : actionLabel(r.action);
  return BARE.has(r.action) ? `${actionLabel(r.action)} ${(ENTITY[r.entity] ?? readable(r.entity)).toLowerCase()}` : actionLabel(r.action);
}
export interface Changed { key: string; label: string; from?: string; to: string }
const GONE = 'Ya no existe';
export function changesOf(r: AuditRow, names: Names): Changed[] {
  const value = (key: string, v: unknown): string => {
    if (typeof v === 'string' && UUID.test(v)) return names[v] ?? GONE;
    return r.entity === 'settings' ? paramShow(r.entityId, key, v).value : showValue(v, key, r.after);
  };
  return readableChanges(r.before, r.after).map((c) => ({ key: c.key, label: r.entity === 'settings' ? paramShow(r.entityId, c.key, null).label : fieldLabel(c.key), ...(c.had ? { from: value(c.key, c.from) } : {}), to: value(c.key, c.to) }));
}
/** Lo que cambió, en una línea. En un alta alcanza con el nombre: el resto está en el detalle. */
export function summary(r: AuditRow, list: Changed[]): string {
  const real = list.filter((c) => c.from !== undefined), use = real.length ? real : BARE.has(r.action) && r.action !== 'ASIGNAR' ? [] : list;
  return use.slice(0, 2).map((c) => `${c.label}: ${c.from !== undefined && c.from !== NO_DATA ? `${c.from} → ` : ''}${c.to}`).join(' · ') + (use.length > 2 ? ` · ${use.length - 2} más` : '');
}
export type Mood = 'add' | 'edit' | 'ok' | 'bad' | 'file' | 'go' | 'key';
export function mood(action: string): Mood {
  if (/ANULAR|BORRAR|RETIRAR|CERRAR_TARIFA|NO_APLICADO/.test(action)) return 'bad';
  if (/CLAVE|PRIVACIDAD/.test(action)) return 'key';
  if (action === 'EXPORTAR') return 'file';
  if (/INICIAR|FINALIZAR|CERRAR_VIAJE|CIERRE/.test(action)) return 'go';
  if (/APROBAR|RESOLVER|REGISTRAR_PAGO/.test(action)) return 'ok';
  return /CREAR|PUBLICAR|REPONER|PROGRAMAR|AGREGAR/.test(action) ? 'add' : 'edit';
}

/** "Chrome · Windows" a partir de lo que declara el navegador. */
export function device(ua: string | null): { name: string; mobile: boolean } {
  if (!ua) return { name: 'Equipo sin identificar', mobile: false };
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/i.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : null;
  if (/okhttp|Expo|CFNetwork/i.test(ua)) return { name: ['App', os ?? (/CFNetwork/.test(ua) ? 'iPhone' : 'Android')].join(' · '), mobile: true };
  // El orden importa: Edge y Opera también dicen Chrome, y Chrome también dice Safari.
  const app = /Edg/.test(ua) ? 'Edge' : /OPR|Opera/.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : null;
  return { name: [app, os].filter(Boolean).join(' · ') || 'Equipo sin identificar', mobile: os === 'iPhone' || os === 'iPad' || os === 'Android' };
}
