import type { Map as MapLibreMap } from 'maplibre-gl';
import { drawPin, PIN } from './home-pin.ts';
import { LAYER } from './overlay.ts';

const { width: S, height: H, tip: TIP, ratio: RATIO } = PIN, IMAGE = 'alas-casa';
const draw = async (night: boolean) => (await drawPin(night, true)).getContext('2d')!.getImageData(0, 0, S, H);
const made = new Map<boolean, Promise<ImageData>>();
export const homeArt = (night: boolean) => { let art = made.get(night); if (!art) { art = draw(night); art.catch(() => made.delete(night)); made.set(night, art); } return art; };

export function showHome(map: MapLibreMap, art: ImageData): void {
  if (!map.hasImage(IMAGE)) map.addImage(IMAGE, art, { pixelRatio: RATIO });
  map.setLayoutProperty(LAYER.home, 'icon-image', IMAGE);
  map.setLayoutProperty(LAYER.home, 'icon-offset', [0, (H / 2 - TIP) / RATIO]);
  map.setLayoutProperty(LAYER.home, 'icon-size', ['interpolate', ['linear'], ['zoom'], 5, 0.6, 10, 0.8, 15, 1]);
  map.setLayoutProperty(LAYER.home, 'visibility', 'visible');
}
