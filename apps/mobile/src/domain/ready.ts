import type { PhoneState } from './recorder.ts';

export type NeedId = 'GPS' | 'PERMISO' | 'PRECISION' | 'SIEMPRE' | 'AVISOS' | 'BATERIA';
export interface Need { id: NeedId; text: string; action: string; /** bad: así no se registra el viaje. warn: puede cortarse. */ tone: 'bad' | 'warn' }

/** Lo que le falta al teléfono, de a uno y en orden de importancia. Lo que no se pudo leer (null) no se da por mal. */
export function nextNeed(p: PhoneState): Need | null {
  // Primero el GPS: con la localización apagada, iPhone informa el permiso como negado aunque esté dado.
  if (p.servicesOn === false) return { id: 'GPS', text: 'El GPS está apagado', action: 'Encender GPS', tone: 'bad' };
  if (p.permission === 'NEGADO') return { id: 'PERMISO', text: 'Falta permitir la ubicación', action: 'Permitir', tone: 'bad' };
  if (p.precise === false) return { id: 'PRECISION', text: 'Falta la ubicación precisa', action: 'Activar precisa', tone: 'bad' };
  if (p.permission === 'EN_USO') return { id: 'SIEMPRE', text: 'Elegí "Permitir todo el tiempo"', action: 'Permitir siempre', tone: 'warn' };
  if (p.notif === false) return { id: 'AVISOS', text: 'Los avisos están apagados', action: 'Permitir avisos', tone: 'warn' };
  if (p.saver === true) return { id: 'BATERIA', text: 'La batería puede cortar el viaje', action: 'Quitar límite', tone: 'warn' };
  return null;
}
