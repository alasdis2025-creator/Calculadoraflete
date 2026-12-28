import { expect, it } from 'vitest';
import { layout, stopsOf } from '../src/screens/TripCities.tsx';

const c = { ready: true, distanceM: 100_000, items: [{ name: 'San Lorenzo', detail: '', atM: 300, at: 'x' }, { name: 'Caacupé', detail: '', atM: 40_000, at: 'x' }, { name: 'Coronel Oviedo', detail: '', atM: 99_500, at: 'x' }] };
const t = { originName: 'Depósito', destinationName: 'Cliente', startedAt: 'a', finishedAt: 'b' };
it('terminado: salida, ciudades y llegada, sin repetir la ciudad de las puntas', () => {
  expect(stopsOf({ ...t, status: 'APROBADO' }, c).map((s) => [s.name, s.atM])).toEqual([['Depósito', 0], ['Caacupé', 40_000], ['Cliente', 100_000]]);
});
it('en curso: llega hasta ahora y el destino queda pendiente', () => {
  expect(stopsOf({ ...t, finishedAt: null, status: 'EN_CURSO' }, c).map((s) => s.kind)).toEqual(['salida', 'ciudad', 'ahora', 'falta']);
});
it('entran todas sin deslizar: en filas que van y vuelven, siempre dentro del ancho', () => {
  for (const [n, width] of [[10, 1170], [10, 330], [24, 1170], [2, 330]] as const) {
    const l = layout(n, width, 98, 170, 50);
    expect(l.at).toHaveLength(n); expect(l.along).toHaveLength(n);
    for (const p of l.at) { expect(p.x - l.w / 2).toBeGreaterThanOrEqual(-0.01); expect(p.x + l.w / 2).toBeLessThanOrEqual(width + 0.01); }
    l.along.forEach((m, i) => { if (i) expect(m).toBeGreaterThan(l.along[i - 1]!); });
  }
  const l = layout(4, 200, 98, 170, 50);
  expect(l.at.map((p) => [p.x, p.row])).toEqual([[59, 0], [141, 0], [141, 1], [59, 1]]);
});
