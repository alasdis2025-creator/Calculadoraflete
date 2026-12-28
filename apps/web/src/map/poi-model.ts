import { BufferGeometry, CatmullRomCurve3, CylinderGeometry, SphereGeometry, TubeGeometry, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { across, box, paint, profile } from './truck-model.ts';
import type { PoiKind } from './types.ts';

/** Los lugares del mapa como piezas 3D, con las mismas herramientas que los camiones: y = derecha del ícono, z = arriba, x = hacia quien mira. */
type P = [number, number];
const both = [-1, 1] as const;
const disc = (z: number, r: number, h: number, color: string) => paint(new CylinderGeometry(r, r, h, 28).rotateX(Math.PI / 2).translate(0, 0, z), { color });
const ball = (z: number, r: number, squash: number, color: string) => paint(new SphereGeometry(r, 26, 18).rotateX(Math.PI / 2).scale(1, 1, squash).translate(0, 0, z), { color });
const arc = (cy: number, cz: number, r: number, from: number, to: number, n: number): P[] => Array.from({ length: n + 1 }, (_, i) => { const a = ((from + ((to - from) * i) / n) * Math.PI) / 180; return [cy + r * Math.cos(a), cz + r * Math.sin(a)]; });
const cross = (r: number, a: number, cz: number): P[] => ([[-a, -r], [a, -r], [a, -a], [r, -a], [r, a], [a, a], [a, r], [-a, r], [-a, a], [-r, a], [-r, -a], [-a, -a]] as P[]).map(([y, z]) => [y, z + cz]);
const shield = (k: number): P[] => ([[0, -1.12], [0.5, -0.78], [0.82, -0.3], [0.9, 0.3], [0.9, 0.72], [0.45, 0.8], [0, 1.02], [-0.45, 0.8], [-0.9, 0.72], [-0.9, 0.3], [-0.82, -0.3], [-0.5, -0.78]] as P[]).map(([y, z]) => [y * k, z * k + 1.12]);
const star = (r: number, cz: number): P[] => Array.from({ length: 10 }, (_, i) => { const a = Math.PI / 2 + (i * Math.PI) / 5, d = i % 2 ? r * 0.45 : r; return [Math.cos(a) * d, cz + Math.sin(a) * d]; });

const MODELS: Record<PoiKind, () => BufferGeometry[]> = {
  COMBUSTIBLE: () => [
    box([0, -0.2, 0.08], [1.05, 1.5, 0.16], { color: '#2A3645' }),
    profile([[-0.8, 0.14], [0.4, 0.14], [0.4, 2.05], [0.28, 2.2], [-0.68, 2.2], [-0.8, 2.05]], 0.86, 0.09, { color: '#F2701D' }),
    ...both.flatMap((s) => [box([s * 0.43, -0.2, 1.62], [0.05, 0.84, 0.56], { color: '#1D2F42' }), box([s * 0.45, -0.2, 1.7], [0.04, 0.6, 0.1], { color: '#BFE6FF', glow: 0.8 }), box([s * 0.43, -0.2, 0.86], [0.04, 0.84, 0.16], { color: '#FFFFFF' })]),
    paint(new TubeGeometry(new CatmullRomCurve3([[0.4, 1.0], [0.72, 0.62], [0.98, 0.9], [0.98, 1.5], [0.8, 1.86]].map(([y, z]) => new Vector3(0, y, z))), 26, 0.075, 8), { color: '#2A3645' }),
    box([0, 0.72, 1.9], [0.2, 0.42, 0.18], { color: '#8D9AA9' }, 0.7),
  ],
  TALLER: () => [
    box([0, 0, 1.0], [0.34, 0.42, 1.5], { color: '#6D5BD0' }), box([0, 0, 1.0], [0.38, 0.14, 1.2], { color: '#9385E6' }),
    // Boca abierta arriba y ojo abajo.
    profile([...arc(0, 1.98, 0.58, 118, 422, 22), [0.2, 1.95], [-0.2, 1.95]], 0.36, 0.05, { color: '#C3CEDB' }),
    across([0, 0, 0.18], 0.44, 0.36, 28, { color: '#C3CEDB' }), across([0, 0, 0.18], 0.2, 0.39, 18, { color: '#3A4756' }),
  ].map((g) => g.translate(0, 0, -1.1).rotateX(-0.62).translate(0, 0, 1.15)),
  SALUD: () => [profile(cross(1.05, 0.4, 1.1), 0.62, 0.1, { color: '#E11D62' }), ...both.map((s) => profile(cross(0.74, 0.17, 1.1), 0.06, 0.01, { color: '#FFFFFF' }).translate(s * 0.31, 0, 0))],
  POLICIA: () => [profile(shield(1), 0.46, 0.09, { color: '#1D4ED8' }), ...both.flatMap((s) => [profile(shield(0.78), 0.08, 0.02, { color: '#5B8DF5' }).translate(s * 0.23, 0, 0.24), profile(star(0.46, 1.2), 0.1, 0.02, { color: '#FFC83D' }).translate(s * 0.28, 0, 0)])],
  COMIDA: () => [disc(0.22, 0.95, 0.34, '#D98A2B'), disc(0.5, 1.02, 0.22, '#6B3F23'), box([0, 0, 0.65], [1.5, 1.5, 0.07], { color: '#FFC83D' }), disc(0.76, 1.06, 0.13, '#58B65B'), disc(0.88, 0.96, 0.12, '#E2483D'), ball(0.93, 0.99, 0.82, '#E9A03F'),
    ...([[0.35, 0.3], [0.45, -0.3], [-0.2, 0.45], [-0.3, -0.35], [0.05, 0], [0.7, 0.05]] as P[]).map(([x, y]) => paint(new SphereGeometry(0.06, 8, 6).translate(x, y, 0.95 + 0.82 * Math.sqrt(Math.max(0, 0.98 - x * x - y * y))), { color: '#FFF3D6' }))],
};
export const poiGeometry = (kind: PoiKind): BufferGeometry => mergeGeometries(MODELS[kind]());
