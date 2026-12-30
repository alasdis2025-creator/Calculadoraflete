import type { PhoneState } from './recorder.ts';

export type NeedId = 'GPS' | 'PERMISO' | 'PRECISION' | 'SIEMPRE' | 'AVISOS' | 'BATERIA' | 'INICIO';
export interface Need { id: NeedId; text: string; action: string; /** bad: así no se registra el viaje. warn: puede cortarse. */ tone: 'bad' | 'warn' }

/** Lo que le falta al teléfono, en orden de importancia. Lo que no se pudo leer (null) no se da por mal. */
export function needs(p: PhoneState): Need[] {
  const out: Need[] = [];
  // Primero el GPS: con la localización apagada, iPhone informa el permiso como negado aunque esté dado.
  if (p.servicesOn === false) out.push({ id: 'GPS', text: 'El GPS está apagado', action: 'Encender GPS', tone: 'bad' });
  if (p.permission === 'NEGADO') out.push({ id: 'PERMISO', text: 'Falta permitir la ubicación', action: 'Permitir', tone: 'bad' });
  if (p.precise === false) out.push({ id: 'PRECISION', text: 'Falta la ubicación precisa', action: 'Activar precisa', tone: 'bad' });
  if (p.permission === 'EN_USO') out.push({ id: 'SIEMPRE', text: 'Elegí "Permitir todo el tiempo"', action: 'Permitir siempre', tone: 'warn' });
  if (p.notif === false) out.push({ id: 'AVISOS', text: 'Las notificaciones están apagadas', action: 'Permitir notificaciones', tone: 'warn' });
  if (p.saver === true) out.push({ id: 'BATERIA', text: 'La batería puede cortar el viaje', action: 'Quitar límite', tone: 'warn' });
  if (p.autostart === false) out.push({ id: 'INICIO', text: 'Falta el inicio automático', action: 'Abrir inicio automático', tone: 'warn' });
  return out;
}
/** De a uno. `later`: lo que se dejó para después; lo que impide registrar no se puede dejar. */
export const nextNeed = (p: PhoneState, later: readonly NeedId[] = []): Need | null => needs(p).find((n) => n.tone === 'bad' || !later.includes(n.id)) ?? null;
