/** Los sonidos de la web y de la app: las mismas notas en los dos. Cada una: frecuencia, cuándo empieza, cuánto dura y qué tan fuerte. */
export type Note = [hz: number, at: number, len: number, vol: number];
export const SOUNDS = {
  tocar: [[1320, 0, 0.045, 0.1]],
  prender: [[784, 0, 0.07, 0.13], [1175, 0.06, 0.1, 0.13]],
  apagar: [[1175, 0, 0.07, 0.11], [784, 0.06, 0.1, 0.11]],
  guardado: [[784, 0, 0.12, 0.17], [1175, 0.09, 0.26, 0.17]],
  enviado: [[659, 0, 0.12, 0.16], [880, 0.09, 0.14, 0.16], [1319, 0.18, 0.36, 0.17]],
  salir: [[523, 0, 0.14, 0.2], [659, 0.11, 0.14, 0.2], [988, 0.22, 0.42, 0.22]],
  llegar: [[988, 0, 0.14, 0.2], [784, 0.12, 0.14, 0.2], [523, 0.24, 0.5, 0.22]],
  mensaje: [[1047, 0, 0.1, 0.17], [1397, 0.08, 0.24, 0.15]],
  aviso: [[880, 0, 0.32, 0.2]],
  urgente: [[932, 0, 0.16, 0.32], [698, 0.17, 0.2, 0.32], [932, 0.42, 0.16, 0.32], [698, 0.59, 0.3, 0.32]],
  error: [[330, 0, 0.12, 0.2], [262, 0.11, 0.24, 0.2]],
} satisfies Record<string, Note[]>;
export type Sound = keyof typeof SOUNDS;
/** Manejando se calla lo demás. */
export const ON_ROAD: readonly Sound[] = ['salir', 'llegar', 'aviso', 'urgente', 'error', 'mensaje'];
