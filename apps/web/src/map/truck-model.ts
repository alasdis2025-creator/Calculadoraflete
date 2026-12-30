import {
  BoxGeometry, BufferGeometry, Color, CylinderGeometry, DoubleSide, CustomBlending, ExtrudeGeometry, Float32BufferAttribute, OneFactor, OneMinusSrcAlphaFactor,
  PlaneGeometry, Shape, ShaderMaterial, Vector3,
} from 'three';
import type { Texture } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TRUCK_LENGTH_M } from './truck-scale.ts';
import type { TruckSize } from './types.ts';

/**
 * Los camiones, armados con piezas simples y fusionados en una sola geometría por modelo: cada modelo es un
 * único dibujo, sin importar cuántos camiones haya. Metros; x = derecha, y = adelante, z = arriba, origen en el
 * piso y al centro. Sin marcas: el grande es un europeo de cabina alta, rígido y de dos ejes; el chico, un
 * reparto liviano de cabina chata con caja cerrada; el abierto, un rígido mediano de barandas bajas cargado con chapas y caños.
 */
export const TRUCK_DIMS: Record<TruckSize, { length: number; width: number; height: number; wheelR: number }> = {
  GRANDE: { length: TRUCK_LENGTH_M.GRANDE, width: 2.6, height: 4.05, wheelR: 0.52 },
  CHICO: { length: TRUCK_LENGTH_M.CHICO, width: 2.1, height: 3.25, wheelR: 0.39 },
  ABIERTO: { length: TRUCK_LENGTH_M.ABIERTO, width: 2.5, height: 3.55, wheelR: 0.48 },
};

/** Dónde están los faros y las luces de atrás: a cuánto del eje, a lo largo y de alto. */
export const TRUCK_LAMPS: Record<TruckSize, { front: readonly [number, number, number]; rear: readonly [number, number, number] }> = {
  GRANDE: { front: [0.93, 5, 0.85], rear: [0.975, -4.89, 1.12] },
  CHICO: { front: [0.65, 3.05, 0.98], rear: [0.81, -3.07, 0.9] },
  ABIERTO: { front: [0.93, 4.38, 0.85], rear: [0.9, -4.28, 0.98] },
};

const C = {
  cab: '#1766A6', cabDark: '#0E3F6B', cabLight: '#2F86C9', box: '#FFFFFF', trim: '#D3DDE8', seam: '#C3CEDB', glass: '#1D2F42', dark: '#2A3645', chassis: '#3A4756',
  tire: '#252C36', rim: '#E6EBF1', hub: '#8D9AA9', chrome: '#C9D3DE', lamp: '#FFF6DC', amber: '#FFB020', red: '#F0342C', wood: '#B98A56', woodDark: '#94693B', sheet: '#C4CED8', sheetDark: '#93A1B0', pipe: '#7F8D9C', pipeAlt: '#A9B5C1', hole: '#26303C', strap: '#F08A24',
};
type V3 = [number, number, number];
type Point = [number, number];
interface Part { color: string; glow?: number; /** Eje (y, z) sobre el que gira la rueda. */ axle?: [number, number]; /** A cuánto del medio está una rueda que dobla. */ steer?: number; }

export function paint(source: BufferGeometry, { color, glow = 0, axle, steer = 0 }: Part): BufferGeometry {
  const g = source.index ? source.toNonIndexed() : source;
  const n = g.getAttribute('position').count;
  const c = new Color(color).getRGB({ r: 0, g: 0, b: 0 }, 'srgb');
  const fill = (...v: number[]) => new Float32BufferAttribute(Float32Array.from({ length: n * v.length }, (_, i) => v[i % v.length]!), v.length);
  const out = new BufferGeometry();
  out.setAttribute('position', g.getAttribute('position'));
  out.setAttribute('normal', g.getAttribute('normal'));
  out.setAttribute('aColor', fill(c.r, c.g, c.b, glow));
  out.setAttribute('aAxle', axle ? fill(axle[0], axle[1], 1 + steer) : fill(0, 0, 0));
  return out;
}

export const box = ([x, y, z]: V3, [sx, sy, sz]: V3, part: Part, tilt = 0) => paint(new BoxGeometry(sx, sy, sz).rotateX(tilt).translate(x, y, z), part);
/** Cilindro acostado a lo ancho (eje x). */
export const across = ([x, y, z]: V3, r: number, h: number, seg: number, part: Part) => paint(new CylinderGeometry(r, r, h, seg).rotateZ(Math.PI / 2).translate(x, y, z), part);
/** Cilindro acostado a lo largo (eje y). */
const along = ([x, y, z]: V3, r: number, h: number, seg: number, part: Part) => paint(new CylinderGeometry(r, r, h, seg).translate(x, y, z), part);

/** Perfil (y, z) extruido a lo ancho, con los cantos biselados. */
export function profile(points: [number, number][], width: number, bevel: number, part: Part): BufferGeometry {
  const shape = new Shape();
  points.forEach(([y, z], i) => (i === 0 ? shape.moveTo(y, z) : shape.lineTo(y, z)));
  shape.closePath();
  const g = new ExtrudeGeometry(shape, { depth: width - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, steps: 1 });
  // (perfil, alto, ancho) → (ancho, perfil, alto): es una rotación, las caras no se dan vuelta.
  const p = g.getAttribute('position');
  const v = new Vector3();
  for (const a of [p, g.getAttribute('normal')]) {
    const shift = a === p ? width / 2 - bevel : 0;
    for (let i = 0; i < a.count; i++) { v.fromBufferAttribute(a as Float32BufferAttribute, i); a.setXYZ(i, v.z - shift, v.x, v.y); }
  }
  return paint(g, part);
}

function wheel(x: number, y: number, r: number, w: number, turns: boolean): BufferGeometry[] {
  const axle: [number, number] = [y, r], steer = turns ? Math.abs(x) : 0;
  const side = Math.sign(x);
  const face = x + (side * w) / 2;
  return [
    across([x, y, r], r, w, 16, { color: C.tire, axle, steer }),
    across([face, y, r], r * 0.62, 0.05, 12, { color: C.rim, axle, steer }),
    across([face + side * 0.03, y, r], r * 0.24, 0.06, 8, { color: C.hub, axle, steer }),
    // Tuercas: sin ellas no se nota que la rueda gira.
    ...[0, 1, 2, 3, 4].map((k) => {
      const a = (k * 2 * Math.PI) / 5;
      return box([face + side * 0.03, y + Math.cos(a) * r * 0.43, r + Math.sin(a) * r * 0.43], [0.03, r * 0.13, r * 0.13], { color: C.hub, axle, steer });
    }),
  ];
}
const wheels = (xs: number, y: number, r: number, w: number, turns = false) => [-xs, xs].flatMap((x) => wheel(x, y, r, w, turns));

/** Caja de carga: cuerpo, zócalo, marcos, parantes, puertas y luces. */
function cargo(y0: number, y1: number, z0: number, z1: number, w: number, band: string, posts: number): BufferGeometry[] {
  const y = (y0 + y1) / 2;
  const L = y1 - y0;
  const x = w / 2;
  const at = (i: number) => y0 + (L * i) / posts;
  return [
    box([0, y, (z0 + z1) / 2], [w, L, z1 - z0], { color: C.box }),
    box([0, y, z0 + 0.14], [w + 0.04, L, 0.24], { color: band }),
    ...[-x, x].map((e) => box([e, y, z1], [0.09, L + 0.04, 0.1], { color: C.trim })),
    ...[y0, y1].flatMap((e) => [box([0, e, z1], [w + 0.09, 0.1, 0.1], { color: C.trim }), ...[-x, x].map((sx) => box([sx, e, (z0 + z1) / 2], [0.09, 0.1, z1 - z0], { color: C.trim }))]),
    ...Array.from({ length: posts - 1 }, (_, i) => at(i + 1)).flatMap((py) => [
      box([0, py, z1 + 0.005], [w - 0.1, 0.05, 0.03], { color: C.seam }),
      ...[-x, x].map((sx) => box([sx, py, (z0 + z1) / 2 + 0.1], [0.03, 0.06, z1 - z0 - 0.35], { color: C.seam })),
    ]),
    box([0, y0 - 0.02, (z0 + z1) / 2 + 0.1], [0.05, 0.05, z1 - z0 - 0.4], { color: C.hub }),
    ...[-0.55, 0.55].map((sx) => box([sx * x, y0 - 0.03, (z0 + z1) / 2 + 0.1], [0.05, 0.05, z1 - z0 - 0.4], { color: C.seam })),
    ...[-x * 0.78, x * 0.78].map((sx) => box([sx, y0 - 0.05, z0 - 0.02], [0.42, 0.08, 0.2], { color: C.red, glow: 1 })),
    ...Array.from({ length: posts }, (_, i) => at(i + 0.5)).flatMap((sy) => [-x - 0.03, x + 0.03].map((sx) => box([sx, sy, z0 + 0.14], [0.03, 0.16, 0.08], { color: C.amber, glow: 0.7 }))),
  ];
}

/** Cabina alta del grande: frente casi vertical, visera, parrilla ancha de lamas, ópticas bajas y spoiler con faros. */
function highCab(spoiler = true): BufferGeometry[] {
  const [back, front, floor, roof, w] = [4.65, 6.95, 0.72, 3.5, 2.5];
  const x = w / 2;
  const [sill, top, slope] = [2.02, 3, 0.2];
  const lean = Math.atan2(slope, top - sill);
  const doorY = 5.98;
  return [
    profile([[back, floor], [front - 0.04, floor], [front, floor + 0.35], [front, sill], [front - slope, top], [front - slope - 0.14, roof - 0.12], [front - slope - 0.45, roof], [back, roof]], w, 0.09, { color: C.cab }),
    // Spoiler del techo y deflectores laterales que cierran el hueco con la caja.
    ...(spoiler ? [
      profile([[back - 0.1, roof - 0.05], [front - 0.75, roof - 0.05], [front - 1.25, roof + 0.3], [back + 0.35, 4.02], [back - 0.1, 4.02]], w * 0.88, 0.07, { color: C.cab }),
      ...[-1, 1].map((s) => box([s * (x - 0.05), back - 0.2, 2.1], [0.07, 0.5, 2.7], { color: C.cabDark })),
    ] : []),
    // Parabrisas grande y visera oscura.
    box([0, front - slope / 2 + 0.015, (sill + top) / 2], [w - 0.26, 0.05, Math.hypot(slope, top - sill) - 0.08], { color: C.glass }, lean),
    box([0, front - 0.02, top + 0.02], [w - 0.12, 0.34, 0.17], { color: C.dark }, -0.22),
    ...[-0.72, -0.26, 0.26, 0.72].map((sx) => box([sx, front - 0.88, roof + 0.16], [0.24, 0.12, 0.15], { color: C.lamp, glow: 1 })),
    // Parrilla: panel negro, marco claro arriba y lamas a todo el ancho.
    box([0, front + 0.02, 1.5], [w * 0.8, 0.07, 0.86], { color: C.dark }),
    box([0, front + 0.06, 1.95], [w * 0.8, 0.06, 0.07], { color: C.chrome }),
    ...[1.2, 1.36, 1.52, 1.68, 1.82].map((z) => box([0, front + 0.065, z], [w * 0.74, 0.04, 0.05], { color: C.hub })),
    // Paragolpes del color de la cabina, con toma de aire y ópticas en los extremos.
    box([0, front - 0.06, 0.74], [w + 0.06, 0.44, 0.56], { color: C.cab }),
    box([0, front + 0.165, 0.68], [w * 0.5, 0.03, 0.26], { color: C.dark }),
    box([0, front - 0.04, 0.44], [w - 0.1, 0.36, 0.1], { color: C.dark }),
    box([0, back - 0.03, 1.9], [w * 0.92, 0.06, 2.1], { color: C.cabDark }),
    ...[-1, 1].flatMap((s) => [
      box([s * 0.97, front + 0.15, 0.86], [0.5, 0.06, 0.24], { color: C.dark }),
      box([s * 0.93, front + 0.18, 0.85], [0.3, 0.04, 0.15], { color: C.lamp, glow: 1 }),
      box([s * 0.97, front + 0.185, 0.96], [0.46, 0.03, 0.035], { color: '#FFFFFF', glow: 1 }),
      box([s * 1.17, front + 0.17, 0.85], [0.09, 0.05, 0.15], { color: C.amber, glow: 0.8 }),
      // Puerta: ventanilla, línea de color, manija y escalones.
      box([s * x, doorY, 2.5], [0.05, 0.98, 0.8], { color: C.glass }),
      box([s * x, 4.98, 2.62], [0.05, 0.5, 0.44], { color: C.glass }),
      box([s * x, 5.8, 1.72], [0.03, 2.1, 0.1], { color: C.cabLight }),
      box([s * x, 5.42, 1.9], [0.03, 0.03, 2], { color: C.cabDark }),
      box([s * (x + 0.02), 5.6, 1.94], [0.04, 0.2, 0.06], { color: C.dark }),
      box([s * (x - 0.02), 6.62, 1.02], [0.1, 0.42, 0.08], { color: C.dark }),
      box([s * (x + 0.13), front - 0.2, 2.96], [0.26, 0.06, 0.06], { color: C.dark }),
      box([s * (x + 0.24), front - 0.2, 2.56], [0.12, 0.2, 0.72], { color: C.dark }),
      // Guardabarros del eje delantero.
      box([s * (x - 0.16), 5.72, 1.13], [0.36, 1.24, 0.12], { color: C.cabDark }),
    ]),
  ];
}

/** Reparto liviano de cabina sobre el motor: frente chato, parabrisas grande, ópticas altas y paragolpes del color de la cabina. */
function smallCab(): BufferGeometry[] {
  const [back, front, floor, w] = [1.36, 2.98, 0.5, 1.92];
  const x = w / 2;
  const base: Point = [front - 0.03, 1.3], top: Point = [2.62, 2.12];
  const lean = Math.atan2(base[0] - top[0], top[1] - base[1]);
  /** Punto del parabrisas a la altura z, apenas por delante del vidrio. */
  const onGlass = (z: number) => base[0] - ((z - base[1]) * (base[0] - top[0])) / (top[1] - base[1]) + 0.05;
  return [
    profile([[back, floor], [front - 0.04, floor], [front, 0.72], base, top, [2.42, 2.26], [back, 2.26]], w, 0.07, { color: C.cab }),
    box([0, (base[0] + top[0]) / 2 + 0.015, (base[1] + top[1]) / 2], [w - 0.16, 0.05, Math.hypot(base[0] - top[0], top[1] - base[1]) - 0.06], { color: C.glass }, lean),
    ...[-0.42, 0.3].map((sx) => box([sx, onGlass(1.42), 1.42], [0.5, 0.03, 0.03], { color: C.tire }, lean)),
    // Parrilla angosta entre las ópticas y paragolpes con puntas negras y reflectivos.
    box([0, front + 0.01, 0.98], [0.84, 0.05, 0.24], { color: C.dark }),
    ...[0.93, 1.03].map((z) => box([0, front + 0.04, z], [0.78, 0.03, 0.03], { color: C.hub })),
    box([0, front, 0.6], [w + 0.04, 0.2, 0.26], { color: C.cab }),
    box([0, front + 0.02, 0.44], [w - 0.1, 0.16, 0.1], { color: C.dark }),
    box([0, front + 0.11, 0.62], [0.4, 0.02, 0.13], { color: C.trim }),
    // Pasarruedas.
    profile([[1.58, 0.46], [1.66, 0.76], [1.84, 0.9], [2.26, 0.9], [2.44, 0.76], [2.52, 0.46]], w + 0.03, 0.01, { color: C.dark }),
    ...[-1, 1].flatMap((s) => [
      box([s * 0.68, front, 0.98], [0.44, 0.08, 0.28], { color: C.hub }),
      box([s * 0.65, front + 0.03, 0.98], [0.32, 0.05, 0.2], { color: C.lamp, glow: 1 }),
      box([s * 0.88, front - 0.03, 0.98], [0.08, 0.14, 0.24], { color: C.amber, glow: 0.7 }),
      box([s * 0.86, front + 0.03, 0.6], [0.24, 0.18, 0.24], { color: C.dark }),
      box([s * 0.62, front + 0.11, 0.66], [0.2, 0.02, 0.09], { color: C.red, glow: 0.4 }),
      // Puerta: ventanilla que acompaña el parabrisas, juntas, manija y estribo.
      profile([[1.62, 1.34], [2.66, 1.34], [2.42, 2.02], [1.62, 2.02]], 0.05, 0.01, { color: C.glass }).translate(s * x, 0, 0),
      ...[1.54, 2.72].map((y) => box([s * x, y, 1.12], [0.03, 0.025, 0.44], { color: C.cabDark })),
      box([s * (x + 0.02), 1.7, 1.2], [0.04, 0.18, 0.06], { color: C.dark }),
      // Espejo alto sobre brazo negro.
      box([s * (x + 0.1), 2.72, 1.9], [0.24, 0.04, 0.04], { color: C.tire }),
      box([s * (x + 0.2), 2.72, 1.7], [0.15, 0.09, 0.42], { color: C.tire }),
    ]),
  ];
}

/** Lo propio de la caja del chico: escalera junto a la cabina, baranda en el techo y reflectivos en las puntas. */
function smallBox(y0: number, y1: number, z0: number, z1: number, w: number): BufferGeometry[] {
  const x = w / 2;
  return [
    box([0, y1 - 0.12, z1 + 0.2], [w - 0.1, 0.05, 0.05], { color: C.hub }),
    ...[-0.9, -0.3, 0.3, 0.9].map((k) => box([k * x, y1 - 0.12, z1 + 0.1], [0.04, 0.04, 0.2], { color: C.hub })),
    ...[-1, 1].flatMap((s) => [
      ...[0.5, 0.84].map((y) => box([s * (x + 0.09), y, (z1 + 0.62) / 2], [0.04, 0.04, z1 - 0.62], { color: C.seam })),
      ...Array.from({ length: 7 }, (_, i) => box([s * (x + 0.09), 0.67, 0.8 + i * 0.33], [0.035, 0.34, 0.035], { color: C.seam })),
      ...[y0 + 0.14, y1 - 0.14].flatMap((y) => [z0 + 0.34, z1 - 0.12].map((z) => box([s * (x + 0.05), y, z], [0.02, 0.24, 0.08], { color: C.red, glow: 0.4 }))),
      // Defensa lateral entre los ejes.
      box([s * (x - 0.06), -0.1, 0.62], [0.05, 2.1, 0.1], { color: C.trim }),
      ...[-0.9, 0.7].map((y) => box([s * (x - 0.08), y, 0.76], [0.05, 0.06, 0.4], { color: C.chassis })),
    ]),
  ];
}

/** Carrocería abierta: piso de madera, barandas bajas con parantes, reja detrás de la cabina, y chapas y caños a la vista. */
function openBed(y0: number, y1: number, z0: number, w: number): BufferGeometry[] {
  const y = (y0 + y1) / 2, L = y1 - y0, x = w / 2, top = z0 + 0.72, posts = 5;
  const at = (i: number) => y0 + (L * i) / posts;
  const deck = z0 + 0.1, mid = y - 0.1;
  // A la izquierda, la pila de chapas acanaladas; a la derecha, los caños, acomodados unos en el hueco de los otros.
  const sheets = 7, sx = -0.6, sw = 1.08, sl = L - 0.9, r = 0.125, rows = [4, 3, 4, 3], step = r * 1.74;
  const stackTop = deck + 0.14 + sheets * 0.1, pipesTop = deck + 0.14 + 2 * r + (rows.length - 1) * step;
  return [
    box([0, y, z0], [w, L, 0.16], { color: C.cabDark }),
    box([0, y, z0 + 0.09], [w - 0.12, L - 0.1, 0.03], { color: C.wood }),
    ...Array.from({ length: 7 }, (_, i) => box([-x + 0.12 + ((w - 0.24) * (i + 0.5)) / 7 + 0.15, y, z0 + 0.11], [0.025, L - 0.12, 0.012], { color: C.woodDark })),
    ...[-1, 1].flatMap((s) => [
      // Dos tablas claras con luz entre ellas: se nota que es baranda y no caja.
      box([s * x, y, z0 + 0.27], [0.06, L, 0.26], { color: C.box }),
      box([s * x, y, z0 + 0.6], [0.06, L, 0.24], { color: C.box }),
      ...Array.from({ length: posts + 1 }, (_, i) => box([s * (x + 0.02), at(i), z0 + 0.4], [0.1, 0.1, 0.78], { color: C.cab })),
      ...Array.from({ length: posts }, (_, i) => box([s * (x + 0.03), at(i + 0.5), z0], [0.03, 0.16, 0.08], { color: C.amber, glow: 0.7 })),
    ]),
    // Portón de atrás.
    box([0, y0, z0 + 0.27], [w, 0.06, 0.26], { color: C.box }),
    box([0, y0, z0 + 0.6], [w, 0.06, 0.24], { color: C.box }),
    ...[-0.4, 0.4].map((k) => box([k * w, y0 - 0.03, z0 + 0.4], [0.08, 0.06, 0.7], { color: C.cab })),
    // Reja que protege la cabina.
    ...[-1, 1].map((s) => box([s * (x - 0.05), y1, z0 + 0.95], [0.1, 0.1, 1.9], { color: C.cabDark })),
    box([0, y1, z0 + 1.86], [w, 0.1, 0.1], { color: C.cabDark }),
    ...[0.9, 1.22, 1.54].map((z) => box([0, y1, z0 + z], [w - 0.1, 0.05, 0.06], { color: C.cab })),
    box([0, y1, z0 + 0.4], [w, 0.06, 0.72], { color: C.cab }),
    ...[-0.36, 0, 0.36].map((k) => box([0, mid + k * L, deck + 0.05], [w - 0.24, 0.14, 0.1], { color: C.woodDark })),
    // Ninguna chapa queda justo encima de la otra.
    ...Array.from({ length: sheets }, (_, i) => box([sx + ((i * 37) % 5 - 2) * 0.012, mid + ((i * 53) % 7 - 3) * 0.035, deck + 0.14 + i * 0.1], [sw, sl, 0.06], { color: i % 2 ? C.sheetDark : C.sheet })),
    ...Array.from({ length: 6 }, (_, i) => box([sx - sw / 2 + (sw * (i + 0.5)) / 6, mid, stackTop - 0.05], [0.07, sl, 0.05], { color: i % 2 ? C.sheet : C.trim })),
    ...rows.flatMap((n, row) => Array.from({ length: n }, (_, i) => {
      const px = 0.6 + (i - (n - 1) / 2) * r * 2.05, pz = deck + 0.1 + r + row * step, py = mid + ((row * 3 + i * 5) % 4 - 1.5) * 0.06, long = L - 0.55;
      return [along([px, py, pz], r, long, 8, { color: (row + i) % 2 ? C.pipeAlt : C.pipe }), ...[-1, 1].map((e) => along([px, py + (e * long) / 2, pz], r * 0.72, 0.02, 8, { color: C.hole }))];
    }).flat()),
    // Cintas que atan cada pila.
    ...[-0.27, 0.27].flatMap((k) => [
      box([sx, mid + k * L, stackTop], [sw + 0.05, 0.08, 0.03], { color: C.strap }), box([0.6, mid + k * L, pipesTop], [0.86, 0.08, 0.03], { color: C.strap }),
      ...[-1, 1].map((e) => box([sx + e * (sw / 2 + 0.02), mid + k * L, (deck + stackTop) / 2], [0.03, 0.08, stackTop - deck], { color: C.strap })),
      ...[-1, 1].map((e) => box([0.6 + e * 0.52, mid + k * L, (deck + pipesTop) / 2 - 0.06], [0.03, 0.08, pipesTop - deck - 0.12], { color: C.strap })),
    ]),
    ...[-0.78, 0.78].map((k) => box([k * x, y0 - 0.02, z0 - 0.06], [0.42, 0.08, 0.16], { color: C.red, glow: 1 })),
    ...[-1, 1].map((s) => box([s * (x - 0.02), y, top + 0.02], [0.09, L, 0.05], { color: C.trim })),
  ];
}

function build(size: TruckSize): BufferGeometry[] {
  if (size === 'ABIERTO') {
    return [
      ...highCab(false).map((g) => g.translate(0, -2.77, 0)),
      ...openBed(-4.2, 1.68, 1.12, 2.46),
      box([0, -0.7, 0.86], [0.96, 6.6, 0.26], { color: C.chassis }),
      ...[-1, 1].flatMap((s) => [
        along([s * 0.94, 1, 0.74], 0.28, 1, 12, { color: C.chrome }),
        box([s * 1.14, -0.65, 0.76], [0.06, 1.7, 0.12], { color: C.trim }),
        box([s * 0.98, -2.5, 1.02], [0.5, 1.2, 0.05], { color: C.dark }),
      ]),
      box([0, -4.14, 0.64], [2.2, 0.1, 0.16], { color: C.dark }),
      ...wheels(1.04, 2.95, 0.48, 0.34, true), ...wheels(0.96, -2.5, 0.48, 0.54),
    ];
  }
  if (size === 'CHICO') {
    return [
      ...smallCab(),
      ...cargo(-2.98, 1.26, 0.92, 3.02, 2.08, C.trim, 1),
      ...smallBox(-2.98, 1.26, 0.92, 3.02, 2.08),
      box([0, -0.5, 0.72], [0.86, 4.6, 0.22], { color: C.chassis }),
      box([0.62, 0.15, 0.62], [0.4, 0.8, 0.36], { color: C.dark }),
      box([0, -2.96, 0.54], [1.9, 0.1, 0.14], { color: C.dark }),
      ...wheels(0.87, 2.05, 0.39, 0.24, true), ...wheels(0.8, -1.75, 0.39, 0.4),
    ];
  }
  return [
    ...highCab().map((g) => g.translate(0, -2.15, 0)),
    ...cargo(-4.8, 2.12, 1.14, 3.95, 2.5, C.cabDark, 4),
    box([0, -0.6, 0.88], [1, 7.6, 0.28], { color: C.chassis }),
    ...[-1, 1].flatMap((s) => [
      along([s * 0.96, 1.5, 0.78], 0.32, 1.2, 14, { color: C.chrome }),
      box([s * 1.2, -0.35, 0.82], [0.06, 2.1, 0.5], { color: C.trim }),
      box([s * 1.02, -2.75, 1.1], [0.5, 1.3, 0.05], { color: C.dark }),
    ]),
    box([0, -4.74, 0.7], [2.3, 0.1, 0.16], { color: C.dark }),
    ...wheels(1.06, 3.57, 0.52, 0.36, true), ...wheels(0.98, -2.75, 0.52, 0.56),
  ];
}

const cache = new Map<TruckSize, BufferGeometry>();
/** Compartida entre mapas y miniaturas. three suelta los búferes de cada contexto con `dispose()` del renderer. */
export function truckGeometry(size: TruckSize): BufferGeometry {
  let g = cache.get(size);
  if (!g) cache.set(size, (g = mergeGeometries(build(size))));
  return g;
}

/** Colores ya en sRGB y luz simple: así no hace falta el sistema de luces de three ni su conversión de color. */
export function truckMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    // Es opaco, pero three dibuja lo opaco antes que lo transparente y la base va debajo del camión.
    side: DoubleSide, transparent: true,
    uniforms: { uP: { value: null }, uLight: { value: new Vector3(-0.4, -0.5, 0.77) }, uNight: { value: 0 } },
    vertexShader: /* glsl */ `
      uniform mat4 uP;
      attribute vec4 aColor;
      attribute vec3 aAxle;
      /** giro de rueda, apagado (0 a 1) */
      attribute vec2 iState;
      /** trompa arriba, inclinado a la derecha, metros que sube, ruedas a la derecha */
      attribute vec4 iPose;
      varying vec4 vColor; varying vec3 vN; varying float vOff;
      void main() {
        vec3 p = position, n = normal;
        if (aAxle.z > .5) {
          float c = cos(iState.x), s = sin(iState.x);
          mat2 r = mat2(c, -s, s, c);
          p.yz = r * (p.yz - aAxle.xy) + aAxle.xy;
          n.yz = r * n.yz;
          if (aAxle.z > 1.2) {
            float a = cos(iPose.w), b = sin(iPose.w);
            mat2 t = mat2(a, -b, b, a);
            vec2 o = vec2(sign(p.x) * (aAxle.z - 1.), aAxle.x);
            p.xy = t * (p.xy - o) + o;
            n.xy = t * n.xy;
          }
        } else {
          // La suspensión mueve la carrocería; las ruedas quedan en el piso.
          float k = smoothstep(.2, 1., p.z), rise = p.z - .7;
          p += k * vec3(iPose.y * rise, -iPose.x * rise, iPose.x * p.y - iPose.y * p.x + iPose.z);
          n += vec3(iPose.y * n.z, -iPose.x * n.z, iPose.x * n.y - iPose.y * n.x);
        }
        mat3 m = mat3(instanceMatrix);
        vec3 k = vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2]));
        vN = normalize(m * (n / k));
        vColor = aColor; vOff = iState.y;
        gl_Position = uP * instanceMatrix * vec4(p, 1.);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uLight; uniform float uNight;
      varying vec4 vColor; varying vec3 vN; varying float vOff;
      void main() {
        vec3 base = vColor.rgb;
        vec3 n = normalize(vN);
        float light = .7 + .14 * n.z + .3 * max(dot(n, uLight), 0.);
        vec3 lit = base * min(light, 1.08) * mix(vec3(1.), vec3(.82, .88, 1.), uNight);
        lit = mix(lit, base, vColor.a);
        // Sin datos: sin color y lavado, sin luces.
        vec3 off = mix(vec3(dot(base, vec3(.3, .59, .11))) * light, vec3(.72, .77, .84), .5);
        gl_FragColor = vec4(mix(lit, off, vOff), 1.);
      }`,
  });
}

const overMap = { transparent: true, depthTest: false, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor } as const;

/** Copia los camiones ya dibujados sobre el mapa. */
export function copyMaterial(texture: Texture): ShaderMaterial {
  return new ShaderMaterial({
    ...overMap, uniforms: { uTexture: { value: texture } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: 'uniform sampler2D uTexture; varying vec2 vUv; void main() { gl_FragColor = texture2D(uTexture, vUv); }',
  });
}

/** Lo que va en el piso: sombra suave, base con el color del estado y el aro del elegido. Todo en un cuadrado por camión. */
export const groundGeometry = () => new PlaneGeometry(2, 2);
export function groundMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    ...overMap, side: DoubleSide, uniforms: { uP: { value: null }, uShadow: { value: 0.34 }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      uniform mat4 uP;
      /** medio ancho y medio largo de la base en px, elegido (0 o 1), escala de los trazos */
      attribute vec4 iBase;
      attribute vec4 iFill; attribute vec3 iRing;
      /** onda del que está en marcha: fuerza (0 = sin onda) y desfase */
      attribute vec2 iWave;
      varying vec2 vP; varying vec4 vBase; varying vec4 vFill; varying vec3 vRing; varying vec2 vWave;
      void main() {
        vWave = iWave; vP = position.xy * (iBase.xy + (16. + 16. * iWave.x) * iBase.w); vBase = iBase; vFill = iFill; vRing = iRing;
        gl_Position = uP * instanceMatrix * vec4(vP, 0., 1.);
        gl_Position.z = 0.;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uShadow, uTime;
      varying vec2 vP; varying vec4 vBase; varying vec4 vFill; varying vec3 vRing; varying vec2 vWave;
      float slab(vec2 p, vec2 h, float r) { vec2 q = abs(p) - h + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
      vec4 over(vec4 a, vec4 b) { return a + b * (1. - a.a); }
      void main() {
        float k = vBase.w, d = slab(vP, vBase.xy, min(vBase.x, 9. * k)) / k, aa = fwidth(d);
        #define BAND(c, w) (1. - smoothstep(w - aa, w + aa, abs(d - (c))))
        vec4 shadow = vec4(.04, .14, .22, 1.) * uShadow * (1. - smoothstep(-9., 8., d));
        vec4 fill = vec4(vFill.rgb, 1.) * vFill.a * (1. - smoothstep(-aa, aa, d));
        vec4 halo = vec4(1.) * .9 * step(.01, vFill.a) * BAND(0., 2.4);
        vec4 ring = vec4(vRing, 1.) * step(.01, vFill.a) * BAND(0., 1.3);
        vec4 picked = vec4(.051, .357, .514, 1.) * vBase.z * BAND(6., 1.2);
        float t = fract(uTime + vWave.y), reach = 8. + 18. * vWave.x;
        vec4 wave = vec4(mix(vRing, vec3(.09, .45, .62), vBase.z), 1.) * vWave.x * .75 * (1. - t) * (1. - t) * BAND(3. + reach * t, 1.6 + 1.6 * t);
        gl_FragColor = over(picked, over(ring, over(halo, over(fill, over(wave, shadow)))));
      }`,
  });
}

/**
 * Luz y aire alrededor de cada camión, en el piso: el haz de los faros adelante, el reflejo rojo y el polvo atrás.
 * La luz suma color casi sin tapar: el mapa se sigue viendo debajo.
 */
export function beamMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    ...overMap, side: DoubleSide, uniforms: { uP: { value: null }, uNight: { value: 0 } },
    vertexShader: /* glsl */ `
      uniform mat4 uP;
      /** medio ancho y medio largo del camión, alcance del haz (px) y fuerza de los faros */
      attribute vec4 iBeam;
      /** faros a cuánto del eje (px), fuerza de las luces de atrás, polvo (0 a 1) y lo andado (px) */
      attribute vec4 iRear;
      varying vec2 vP; varying vec4 vBeam; varying vec4 vRear;
      void main() {
        vec2 q = position.xy * .5 + .5;
        vP = vec2(position.x * (iBeam.x + iBeam.z * .6), mix(-iBeam.y * 2.3, iBeam.y + iBeam.z, q.y));
        vBeam = iBeam; vRear = iRear;
        gl_Position = uP * instanceMatrix * vec4(vP, 0., 1.);
        // Inclinado, lo de adelante queda bajo el piso y el mapa lo recortaría.
        gl_Position.z = 0.;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uNight;
      varying vec2 vP; varying vec4 vBeam; varying vec4 vRear;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 4375.5); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float cone(vec2 p) {
        float y = p.y / vBeam.z, w = .055 + .27 * max(y, 0.), x = p.x / vBeam.z / w;
        return exp(-x * x * 1.7) * smoothstep(-.03, .05, y) * pow(clamp(1. - y, 0., 1.), 1.6);
      }
      void main() {
        vec2 lamp = vec2(vRear.x, vBeam.y);
        float beam = (cone(vP - lamp * vec2(-1., 1.)) + cone(vP - lamp)) * vBeam.w;
        vec2 back = (vec2(abs(vP.x), vP.y) - vec2(lamp.x, -lamp.y)) / (vBeam.x * 1.5);
        float red = exp(-dot(back, back) * 1.8) * vRear.y;
        float t = (-vBeam.y - vP.y) / (vBeam.y * 1.3), wide = vBeam.x * (.75 + .8 * max(t, 0.));
        float puff = smoothstep(.38, .85, noise(vec2(vP.x, vP.y + vRear.w) / (vBeam.x * .75)));
        float dust = step(0., t) * smoothstep(0., .1, t) * pow(clamp(1. - t, 0., 1.), 1.5) * exp(-pow(abs(vP.x) / wide, 4.)) * puff * vRear.z * mix(.75, .3, uNight);
        vec3 air = mix(vec3(.6, .67, .78), vec3(.5, .58, .72), uNight);
        gl_FragColor = vec4(vec3(1., .9, .68) * beam + vec3(1., .16, .1) * red + air * dust, min(1., beam * .3 + red * .25 + dust));
      }`,
  });
}

/** Destello de una lámpara prendida que mira hacia la cámara. */
export function flareMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    ...overMap, side: DoubleSide, uniforms: { uP: { value: null } },
    vertexShader: /* glsl */ `
      uniform mat4 uP; attribute vec4 iGlow; varying vec4 vGlow; varying vec2 vP;
      void main() { vGlow = iGlow; vP = position.xy; gl_Position = uP * instanceMatrix * vec4(position, 1.); gl_Position.z = 0.; }`,
    fragmentShader: /* glsl */ `
      varying vec4 vGlow; varying vec2 vP;
      void main() {
        float d = length(vP), edge = 1. - smoothstep(.7, 1., d), core = exp(-d * d * 60.), i = (core + .5 * exp(-d * 4.5)) * edge * vGlow.a;
        gl_FragColor = vec4(mix(vGlow.rgb, vec3(1.), core * .7) * i, i * .35);
      }`,
  });
}

/** Cola: el pedazo de recorrido entre lo ya dibujado y el camión. Va acá para moverse en el mismo cuadro que él. */
export const tailGeometry = () => new PlaneGeometry(1, 1).translate(0, 0.5, 0);
export function tailMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    ...overMap, side: DoubleSide, uniforms: { uP: { value: null } },
    vertexShader: /* glsl */ `
      uniform mat4 uP; attribute vec4 iTint; varying vec4 vTint;
      void main() { vTint = iTint; gl_Position = uP * instanceMatrix * vec4(position, 1.); }`,
    fragmentShader: /* glsl */ `
      varying vec4 vTint;
      void main() { gl_FragColor = vec4(vTint.rgb * vTint.a, vTint.a); }`,
  });
}
