import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canTransition } from '../src/settlement/index.ts';
import type { TripStatus } from '../src/types.ts';

test('matriz completa de transiciones (7 × 7)', () => {
  const states: TripStatus[] = ['PROGRAMADO', 'EN_CURSO', 'FINALIZADO', 'EN_REVISION', 'APROBADO', 'LIQUIDADO', 'ANULADO'];
  // Fila = desde, columna = hacia, en el orden de `states`.
  const expected = [
    /* PROGRAMADO  */ '.X....X',
    /* EN_CURSO    */ '..X...X',
    /* FINALIZADO  */ '...XX.X',
    /* EN_REVISION */ '..X.X.X',
    /* APROBADO    */ '.....XX',
    /* LIQUIDADO   */ '....X..',
    /* ANULADO     */ '.......',
  ];
  assert.deepEqual(states.map((from) => states.map((to) => (canTransition(from, to) ? 'X' : '.')).join('')), expected);
});

test('un estado desconocido nunca transiciona', () => {
  assert.equal(canTransition('OTRO' as TripStatus, 'APROBADO'), false);
  assert.equal(canTransition('APROBADO', 'OTRO' as TripStatus), false);
});
