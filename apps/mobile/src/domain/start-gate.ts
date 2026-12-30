import { nextNeed } from './ready.ts';
import type { PhoneState } from './recorder.ts';

/** Lo que frena la salida. Solo sin señal se deja salir igual: el GPS está prendido y aparece en el camino. */
export type Gate = 'GPS' | 'PERMISO' | 'PRECISION' | 'SENAL';
const WEAK_M = 200;

/** Falta algo del teléfono que impide registrar. Lo que es solo advertencia no frena. */
export function phoneGate(p: PhoneState): Gate | null {
  const n = nextNeed(p);
  return n?.tone === 'bad' && (n.id === 'GPS' || n.id === 'PERMISO' || n.id === 'PRECISION') ? n.id : null;
}
/** La posición alcanza para marcar la salida. */
export const goodFix = (accuracyM: number | null | undefined): boolean => (accuracyM ?? 0) <= WEAK_M;

export function gateText(g: Gate, ios: boolean): { title: string; how: string | null; action: string } {
  switch (g) {
    case 'GPS': return { title: 'Encendé el GPS', how: ios ? 'Ajustes → Privacidad → Localización' : null, action: ios ? 'Abrir ajustes' : 'Encender GPS' };
    case 'PERMISO': return { title: 'Permití la ubicación', how: ios ? 'Ajustes → Privacidad → Localización → ALAS FLEET' : null, action: 'Permitir' };
    case 'PRECISION': return { title: 'Activá la ubicación precisa', how: ios ? 'Localización → Ubicación exacta' : 'Permisos → Ubicación → Usar ubicación precisa', action: 'Abrir ajustes' };
    case 'SENAL': return { title: 'Buscando señal GPS', how: 'Salí a cielo abierto', action: 'Reintentar' };
  }
}
