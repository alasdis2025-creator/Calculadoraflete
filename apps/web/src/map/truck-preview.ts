import { InstancedBufferAttribute, InstancedMesh, Matrix4, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import type { BufferGeometry } from 'three';
import { TRUCK_DIMS, groundGeometry, groundMaterial, truckGeometry, truckMaterial } from './truck-model.ts';
import { TRUCK_SIZES } from './truck-scale.ts';
import type { TruckSize } from './types.ts';

const WIDTH = 480;
const HEIGHT = 240;
/** Cuánto llena la imagen: el grande topa a lo ancho y el chico a lo alto, así el grande se sigue viendo más largo. */
const FILL = 0.93;
const SIDE_LIGHT = new Vector3(0.75, 0.35, 0.56).normalize();

/** Las ruedas tienen cinco tuercas: cada quinto de vuelta se ven igual, y con esos cuadros alcanza para girar sin fin. */
export const LOOP_RAD = (2 * Math.PI) / 5;
export const FRAMES = 14;
export interface TruckArt {
  image: string;
  /** De frente y apenas de costado, en 5:4: el ícono del proveedor. */
  front: string;
  /** Los cuadros de la rueda, uno al lado del otro. */
  strip: HTMLCanvasElement;
  wheelR: number;
  /** Línea de la calle al lado del camión, en píxeles de la imagen, y cuántos píxeles es un metro hacia adelante. */
  road: { from: [number, number]; to: [number, number]; perMeter: [number, number] };
}

/** Dibuja los modelos con un solo contexto WebGL, los guarda como imagen y suelta el contexto. */
export async function renderPreviews(): Promise<Record<TruckSize, TruckArt>> {
  const body = truckMaterial();
  const ground = groundMaterial();
  const renderer = new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  try {
    renderer.setSize(WIDTH, HEIGHT, false);
    renderer.setClearColor(0, 0);
    const camera = new PerspectiveCamera(14, WIDTH / HEIGHT, 1, 200);
    camera.up.set(0, 0, 1);
    camera.position.set(42, 21, 13);
    camera.lookAt(0, 0, 1.8);
    camera.updateMatrixWorld();
    const face = new PerspectiveCamera(14, WIDTH / HEIGHT, 1, 200);
    face.up.set(0, 0, 1);
    face.position.set(13, 30, 9);
    face.lookAt(0, 0, 1.9);
    face.updateMatrixWorld();
    const facing = new Matrix4().multiplyMatrices(face.projectionMatrix, face.matrixWorldInverse);
    const view = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    body.uniforms['uSway']!.value = 0;
    body.uniforms['uLight']!.value = SIDE_LIGHT;
    ground.uniforms['uShadow']!.value = 0.22;
    const out = {} as Record<TruckSize, TruckArt>;
    for (const size of TRUCK_SIZES) {
      const { width, length } = TRUCK_DIMS[size];
      const truck = one(truckGeometry(size).clone(), body, { iState: [0.4, 0] });
      const shadow = one(groundGeometry(), ground, { iBase: [width / 2, length / 2, 0, 0.09], iFill: [0, 0, 0, 0], iRing: [0, 0, 0], iWave: [0, 0] });
      truck.renderOrder = 1;
      const uP = frame(view, truck.geometry);
      body.uniforms['uP']!.value = ground.uniforms['uP']!.value = uP;
      const scene = new Scene().add(shadow, truck);
      const strip = document.createElement('canvas');
      strip.width = WIDTH * FRAMES;
      strip.height = HEIGHT;
      const pen = strip.getContext('2d')!;
      const state = truck.geometry.getAttribute('iState');
      let image = '';
      for (let f = 0; f < FRAMES; f++) {
        state.setX(0, 0.4 - (f * LOOP_RAD) / FRAMES);
        state.needsUpdate = true;
        renderer.render(scene, camera);
        pen.drawImage(renderer.domElement, f * WIDTH, 0);
        if (f === 0) image = renderer.domElement.toDataURL('image/png');
      }
      body.uniforms['uP']!.value = ground.uniforms['uP']!.value = frame(facing, truck.geometry, size === 'ABIERTO' ? 0.78 : 0.94);
      body.uniforms['uLight']!.value = new Vector3(0.35, 0.8, 0.5).normalize();
      renderer.render(scene, face);
      body.uniforms['uLight']!.value = SIDE_LIGHT;
      const crop = document.createElement('canvas');
      crop.width = 300; crop.height = HEIGHT;
      crop.getContext('2d')!.drawImage(renderer.domElement, (WIDTH - 300) / 2, 0, 300, HEIGHT, 0, 0, 300, HEIGHT);
      const front = crop.toDataURL('image/png');
      const px = (y: number): [number, number] => { const v = new Vector3(width / 2 + 0.75, y, 0).applyMatrix4(uP); return [((v.x + 1) / 2) * WIDTH, ((1 - v.y) / 2) * HEIGHT]; };
      const [a, b] = [px(-1), px(1)];
      out[size] = { image, front, strip, wheelR: TRUCK_DIMS[size].wheelR, road: { from: px(-length * 0.62), to: px(length * 0.62), perMeter: [(b[0] - a[0]) / 2, (b[1] - a[1]) / 2] } };
      for (const m of [truck, shadow]) { m.geometry.dispose(); m.dispose(); }
    }
    return out;
  } finally {
    body.dispose();
    ground.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

export function one(geometry: BufferGeometry, material: ReturnType<typeof truckMaterial>, data: Record<string, number[]>): InstancedMesh {
  for (const [name, v] of Object.entries(data)) geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(v), v.length));
  const mesh = new InstancedMesh(geometry, material, 1);
  mesh.setMatrixAt(0, new Matrix4());
  mesh.frustumCulled = false;
  return mesh;
}

/** Centra y agranda lo que se ve hasta llenar la imagen. */
export function frame(view: Matrix4, geometry: BufferGeometry, fill = FILL): Matrix4 {
  const p = geometry.getAttribute('position');
  const v = new Vector3();
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), p.getY(i), p.getZ(i)).applyMatrix4(view);
    x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
  }
  const k = (2 * fill) / Math.max(x1 - x0, y1 - y0);
  return new Matrix4().makeScale(k, k, 1).multiply(new Matrix4().makeTranslation(-(x0 + x1) / 2, -(y0 + y1) / 2, 0)).multiply(view);
}
