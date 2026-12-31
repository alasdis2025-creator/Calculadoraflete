import type { Fix } from './tracker.ts';

/** Por qué el teléfono todavía no puede salir. Solo sin señal se deja salir igual: el GPS está prendido y aparece en el camino. */
export type GpsNeed = 'PERMISO' | 'APAGADO' | 'PRECISA' | 'SENAL';
export type GpsAnswer = { fix: Fix; need: null } | { fix: null; need: GpsNeed; /** Lo que dio, aunque no alcance para medir. */ rough?: Fix };

/** Código de error del navegador: 1 sin permiso, 2 no disponible (apagado), 3 no llegó a tiempo. */
export const fromError = (code: number): GpsAnswer => ({ fix: null, need: code === 1 ? 'PERMISO' : code === 2 ? 'APAGADO' : 'SENAL' });
/** Con la ubicación aproximada el teléfono da un círculo de más de un kilómetro: no sirve para medir. */
export const fromFix = (fix: Fix): GpsAnswer => ((fix.accuracyM ?? 0) > 1000 ? { fix: null, need: 'PRECISA', rough: fix } : (fix.accuracyM ?? 0) > 200 ? { fix: null, need: 'SENAL', rough: fix } : { fix, need: null });

/** Una computadora: ubica por la red, no por GPS. */
export const isDesk = (ua: string) => /Windows NT|Macintosh|X11; Linux/.test(ua) && !/Mobile/.test(ua);
const iphone = (ua: string) => /iPhone|iPad|iPod/.test(ua);
export function gpsHelp(need: GpsNeed, ua: string, inApp = false): { title: string; how: string; action: string } {
  // En la app el botón abre el cartel que lo resuelve.
  if (inApp && need !== 'SENAL') return { PERMISO: { title: 'Permití la ubicación', how: 'Hace falta para medir el viaje', action: 'Permitir' }, APAGADO: { title: 'Encendé el GPS', how: 'Hace falta para medir el viaje', action: 'Encender' }, PRECISA: { title: 'Activá la ubicación precisa', how: 'Permisos → Ubicación → Precisa', action: 'Abrir ajustes' } }[need];
  const ios = iphone(ua);
  if (isDesk(ua) && need === 'APAGADO') return { title: 'Activá la ubicación', how: 'Windows → Configuración → Privacidad → Ubicación', action: 'Ya la activé' };
  if (isDesk(ua) && (need === 'PRECISA' || need === 'SENAL')) return { title: 'Este equipo no tiene GPS', how: 'Iniciá el viaje desde el celular', action: 'Reintentar' };
  switch (need) {
    case 'PERMISO': return { title: 'Permití la ubicación', how: ios ? 'Ajustes → Privacidad → Localización → Safari' : 'Candado de la dirección → Permisos → Ubicación', action: 'Ya la permití' };
    case 'APAGADO': return { title: 'Encendé el GPS', how: ios ? 'Ajustes → Privacidad → Localización' : 'Deslizá desde arriba y tocá Ubicación', action: 'Ya lo encendí' };
    case 'PRECISA': return { title: 'Activá la ubicación precisa', how: ios ? 'Ajustes → Privacidad → Localización → Safari' : 'Ajustes → Aplicaciones → tu navegador → Ubicación', action: 'Ya la activé' };
    case 'SENAL': return { title: 'Buscando señal GPS', how: 'Salí a cielo abierto y probá de nuevo', action: 'Reintentar' };
  }
}
