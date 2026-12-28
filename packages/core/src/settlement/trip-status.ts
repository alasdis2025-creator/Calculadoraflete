import type { TripStatus } from '../types.ts';

/** Única fuente de las transiciones. Lo que no figura, no se permite; quedarse en el mismo estado no es una transición. */
const NEXT: Record<TripStatus, readonly TripStatus[]> = {
  PROGRAMADO: ['EN_CURSO', 'ANULADO'],
  EN_CURSO: ['FINALIZADO', 'ANULADO'],
  // La validación posterior al cierre decide si queda listo para aprobar o necesita una persona.
  FINALIZADO: ['EN_REVISION', 'APROBADO', 'ANULADO'],
  // Vuelve a FINALIZADO si, al llegar puntos que faltaban sincronizar, desaparecen los motivos de revisión.
  EN_REVISION: ['FINALIZADO', 'APROBADO', 'ANULADO'],
  // Sin vuelta a revisión: la base no admite cambiar los km después de aprobar.
  APROBADO: ['LIQUIDADO', 'ANULADO'],
  // Solo al anular la liquidación (settlement_items.voided). Quien llama debe hacer ambas cosas en la misma transacción;
  // la base impide anular líneas de una liquidación PAGADA.
  LIQUIDADO: ['APROBADO'],
  ANULADO: [],
};

export function canTransition(from: TripStatus, to: TripStatus): boolean {
  return NEXT[from]?.includes(to) ?? false;
}
