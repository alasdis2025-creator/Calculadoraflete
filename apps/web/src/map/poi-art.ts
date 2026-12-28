import { Matrix4, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { poiGeometry } from './poi-model.ts';
import { POI, POI_ART, POI_KINDS } from './pois.ts';
import { truckMaterial } from './truck-model.ts';
import { frame, one } from './truck-preview.ts';
import type { PoiKind } from './types.ts';

const { w: W, h: H } = POI_ART, OBJECT = 112;
export type PoiArt = Record<PoiKind, ImageData>;

/** Base redonda vista en perspectiva, con canto de color: el objeto queda parado sobre el punto exacto del mapa. */
function stand(c: CanvasRenderingContext2D, color: string, night: boolean) {
  const x = W / 2, y = POI_ART.foot, rx = 46, ry = 18;
  const disc = (dy: number, k: number, fill: string) => { c.beginPath(); c.ellipse(x, y + dy, rx * k, ry * k, 0, 0, Math.PI * 2); c.fillStyle = fill; c.fill(); };
  c.save(); c.shadowColor = night ? 'rgba(0, 0, 0, .6)' : 'rgba(11, 40, 70, .42)'; c.shadowBlur = 12; c.shadowOffsetY = 5; disc(7, 1, color); c.restore();
  c.fillStyle = color; c.fillRect(x - rx, y, rx * 2, 7);
  disc(0, 1, night ? '#DCE7F4' : '#ffffff');
  // Sombra del objeto sobre la base.
  c.save(); c.filter = 'blur(3px)'; disc(1, 0.6, 'rgba(19, 36, 55, .32)'); c.restore();
}

/** Dibuja una vez los cinco lugares con un contexto WebGL propio, y lo suelta. En el mapa son imágenes: cientos no pesan. */
function render(night: boolean): PoiArt {
  const body = truckMaterial(), renderer = new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  try {
    renderer.setSize(OBJECT * 2, OBJECT * 2, false);
    renderer.setClearColor(0, 0);
    const camera = new PerspectiveCamera(14, 1, 1, 100);
    camera.up.set(0, 0, 1);
    camera.position.set(28, 12, 11);
    camera.lookAt(0, 0, 1);
    camera.updateMatrixWorld();
    const view = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), out = {} as PoiArt;
    body.uniforms['uSway']!.value = 0;
    body.uniforms['uLight']!.value = new Vector3(0.72, -0.1, 0.68).normalize();
    for (const kind of POI_KINDS) {
      const mesh = one(poiGeometry(kind), body, { iState: [0, 0] }), canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      const c = canvas.getContext('2d', { willReadFrequently: true })!;
      body.uniforms['uP']!.value = frame(view, mesh.geometry, 0.94);
      renderer.render(new Scene().add(mesh), camera);
      stand(c, POI[kind].color, night);
      c.imageSmoothingQuality = 'high';
      // Lo de abajo del dibujo apoya en el centro de la base.
      const box = bounds(renderer.domElement);
      c.drawImage(renderer.domElement, (W - OBJECT) / 2, POI_ART.foot + 8 - (box * OBJECT) / (OBJECT * 2), OBJECT, OBJECT);
      out[kind] = c.getImageData(0, 0, W, H);
      mesh.geometry.dispose();
      mesh.dispose();
    }
    return out;
  } finally {
    body.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
/** Última fila con algo dibujado. */
function bounds(source: HTMLCanvasElement): number {
  const { width, height } = source, copy = document.createElement('canvas');
  copy.width = width; copy.height = height;
  const c = copy.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(source, 0, 0);
  const { data } = c.getImageData(0, 0, width, height);
  for (let i = data.length - 1; i > 0; i -= 4) if (data[i]! > 40) return Math.floor(i / 4 / width) + 1;
  return height;
}
const made = new Map<boolean, PoiArt>();
export function poiArt(night: boolean): PoiArt {
  let art = made.get(night);
  if (!art) made.set(night, (art = render(night)));
  return art;
}
