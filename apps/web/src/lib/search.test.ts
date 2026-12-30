import { describe, expect, it } from 'vitest';
import { closeness, finds } from './search.ts';

const truck = ['SL SCANIA 114 ROJO', 'AAJK690', 'SL', 'José Núñez'];
describe('buscador', () => {
  it('sin texto entra todo', () => { expect(finds('', 'x')).toBe(true); expect(finds('   ', null)).toBe(true); });
  it('palabras sueltas en cualquier orden, entre todos los datos', () => { expect(finds('rojo scania', ...truck)).toBe(true); expect(finds('nunez sl', ...truck)).toBe(true); expect(finds('scania azul', ...truck)).toBe(false); });
  it('la chapa con guion o partida', () => { expect(finds('AAJK-690', ...truck)).toBe(true); expect(finds('aajk 690', ...truck)).toBe(true); });
  it('un signo suelto no encuentra nada', () => expect(finds('-', ...truck)).toBe(false));
  it('primero lo que empieza así', () => expect(['TRANS BG', 'ABGA', 'BG', 'X'].sort((a, b) => closeness('bg', a) - closeness('bg', b))).toEqual(['BG', 'TRANS BG', 'ABGA', 'X']));
});
