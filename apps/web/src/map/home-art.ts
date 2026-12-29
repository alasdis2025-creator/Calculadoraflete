import type { Map as MapLibreMap } from 'maplibre-gl';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LAYER } from './overlay.ts';
import { stand, studio } from './poi-art.ts';
import { box } from './truck-model.ts';

const W = 288, H = 330, RATIO = 3, FOOT = 282, OBJECT = 186, IMAGE = 'alas-casa-3d';

/** Oficina con el galpón al lado, en los azules de ALAS. */
const building = () => mergeGeometries([
  box([0, 0, 0.05], [1.8, 2.7, 0.1], { color: '#C9D5E3' }),
  box([0, -0.4, 0.85], [1.3, 1.5, 1.5], { color: '#F4F8FC' }), box([0, -0.4, 1.67], [1.44, 1.64, 0.15], { color: '#0D5B83' }),
  box([0, 0.78, 0.55], [1.3, 0.86, 0.9], { color: '#DCE7F2' }), box([0, 0.8, 1.05], [1.42, 0.94, 0.12], { color: '#17729E' }),
  box([0.66, 0.78, 0.4], [0.04, 0.58, 0.62], { color: '#0D5B83' }), ...[0.24, 0.4, 0.56].map((z) => box([0.685, 0.78, z], [0.02, 0.58, 0.03], { color: '#3A8DB5' })),
  ...[0.72, 1.2].flatMap((z) => [-0.88, -0.4, 0.08].filter((y) => z > 1 || y !== -0.4).map((y) => box([0.66, y, z], [0.04, 0.32, 0.27], { color: '#A8DBFF', glow: 0.75 }))),
  box([0.67, -0.4, 0.42], [0.05, 0.36, 0.64], { color: '#0B4A6B' }), box([0.78, -0.4, 0.8], [0.3, 0.56, 0.06], { color: '#17729E' }),
]);
const load = (src: string) => new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });

const made = new Map<boolean, Promise<ImageData>>();
const draw = async (night: boolean) => {
  const logo = await load('/logo-alas.png');
  return studio((shoot) => {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const c = canvas.getContext('2d', { willReadFrequently: true })!;
    stand(c, '#0D5B83', night, { x: W / 2, y: FOOT, rx: 96, ry: 32 });
    const { image, bottom } = shoot(building());
    c.imageSmoothingQuality = 'high';
    c.drawImage(image, (W - OBJECT) / 2, FOOT + 14 - bottom * OBJECT, OBJECT, OBJECT);
    // Cartel con la marca.
    c.save();
    c.shadowColor = night ? 'rgba(0, 0, 0, .55)' : 'rgba(11, 40, 70, .3)'; c.shadowBlur = 12; c.shadowOffsetY = 4;
    c.fillStyle = '#ffffff';
    c.beginPath(); c.roundRect(28, 10, W - 56, 84, 26); c.moveTo(W / 2 - 14, 93); c.lineTo(W / 2, 108); c.lineTo(W / 2 + 14, 93); c.fill();
    c.restore();
    const w = 178, h = (w * logo.height) / logo.width;
    c.drawImage(logo, (W - w) / 2, 52 - h / 2, w, h);
    return c.getImageData(0, 0, W, H);
  }, OBJECT);
};
export const homeArt = (night: boolean) => { let art = made.get(night); if (!art) { art = draw(night); art.catch(() => made.delete(night)); made.set(night, art); } return art; };

export function showHome(map: MapLibreMap, art: ImageData): void {
  if (!map.hasImage(IMAGE)) map.addImage(IMAGE, art, { pixelRatio: RATIO });
  map.setLayoutProperty(LAYER.home, 'icon-image', IMAGE);
  map.setLayoutProperty(LAYER.home, 'icon-offset', [0, (H / 2 - FOOT) / RATIO]);
  map.setLayoutProperty(LAYER.home, 'icon-size', ['interpolate', ['linear'], ['zoom'], 5, 0.42, 9, 0.62, 13, 0.9, 17, 1.2]);
  map.setLayoutProperty(LAYER.home, 'visibility', 'visible');
}
