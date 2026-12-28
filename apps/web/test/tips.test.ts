import { expect, it } from 'vitest';
import { place } from '../src/ui/Tips.tsx';
it('la etiqueta queda centrada, dentro de la pantalla y apuntando al botón', () => {
  expect(place({ left: 100, top: 200, width: 40, height: 40 }, 80, 30, 800)).toEqual({ x: 80, y: 160, below: false, arrow: 40 });
  expect(place({ left: 760, top: 200, width: 36, height: 36 }, 120, 30, 800)).toEqual({ x: 672, y: 160, below: false, arrow: 106 });
  expect(place({ left: 0, top: 10, width: 20, height: 20 }, 100, 30, 800)).toMatchObject({ x: 8, y: 40, below: true, arrow: 12 });
});
