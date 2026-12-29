import type { Map as MapLibreMap } from 'maplibre-gl';
import { LAYER } from './overlay.ts';

const S = 168, H = 186, R = 66, X = S / 2, Y = 76, TIP = 166, RATIO = 3, IMAGE = 'alas-casa';
const load = (src: string) => new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });

/** La marca de ALAS en blanco, centrada en un botón azul con la punta en el lugar exacto. */
async function draw(night: boolean): Promise<ImageData> {
  const mark = await load('/marca-alas.png'), canvas = document.createElement('canvas');
  canvas.width = S; canvas.height = H;
  const c = canvas.getContext('2d')!, pin = new Path2D();
  pin.arc(X, Y, R, Math.PI * 0.68, Math.PI * 0.32);
  pin.quadraticCurveTo(X + 14, Y + R + 8, X, TIP);
  pin.quadraticCurveTo(X - 14, Y + R + 8, X + R * Math.cos(Math.PI * 0.68), Y + R * Math.sin(Math.PI * 0.68));
  c.save();
  c.shadowColor = night ? 'rgba(0, 0, 0, .55)' : 'rgba(11, 40, 70, .34)'; c.shadowBlur = 14; c.shadowOffsetY = 5;
  c.fillStyle = c.strokeStyle = '#ffffff'; c.lineWidth = 12; c.lineJoin = 'round';
  c.stroke(pin); c.restore();
  const fill = c.createLinearGradient(X - R, Y - R, X + R, Y + R);
  fill.addColorStop(0, night ? '#2F93C7' : '#17729E'); fill.addColorStop(1, night ? '#145C88' : '#0B4A6B');
  c.fillStyle = fill; c.fill(pin);
  const w = 78, h = (w * mark.height) / mark.width;
  c.imageSmoothingQuality = 'high';
  c.drawImage(mark, X - w / 2, Y - h / 2 - 3, w, h);
  return c.getImageData(0, 0, S, H);
}
const made = new Map<boolean, Promise<ImageData>>();
export const homeArt = (night: boolean) => { let art = made.get(night); if (!art) { art = draw(night); art.catch(() => made.delete(night)); made.set(night, art); } return art; };

export function showHome(map: MapLibreMap, art: ImageData): void {
  if (!map.hasImage(IMAGE)) map.addImage(IMAGE, art, { pixelRatio: RATIO });
  map.setLayoutProperty(LAYER.home, 'icon-image', IMAGE);
  map.setLayoutProperty(LAYER.home, 'icon-offset', [0, (H / 2 - TIP) / RATIO]);
  map.setLayoutProperty(LAYER.home, 'icon-size', ['interpolate', ['linear'], ['zoom'], 5, 0.6, 10, 0.8, 15, 1]);
  map.setLayoutProperty(LAYER.home, 'visibility', 'visible');
}
