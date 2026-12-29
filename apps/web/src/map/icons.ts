import type { Map as MapLibreMap } from 'maplibre-gl';
import { TRUCK_BADGES, TRUCK_ICONS } from './features.ts';
import { TRUCK_STATUS } from './truck-status.ts';

const SIZE = 48;

/** Un dibujo distinto por estado, para que no dependa solo del color. */
const DRAW: Record<string, (c: CanvasRenderingContext2D) => void> = {
  [TRUCK_ICONS.rumbo]: (c) => { c.moveTo(24, 9); c.lineTo(35, 37); c.lineTo(24, 30); c.lineTo(13, 37); c.closePath(); c.fill(); },
  [TRUCK_ICONS.punto]: (c) => { c.arc(24, 24, 8, 0, Math.PI * 2); c.fill(); },
  [TRUCK_ICONS.detenido]: (c) => { c.rect(15, 13, 6, 22); c.rect(27, 13, 6, 22); c.fill(); },
  [TRUCK_ICONS.sinGps]: (c) => { c.rect(21, 11, 6, 17); c.rect(21, 32, 6, 6); c.fill(); },
  [TRUCK_ICONS.sinConexion]: (c) => { c.moveTo(14, 14); c.lineTo(34, 34); c.moveTo(34, 14); c.lineTo(14, 34); c.lineWidth = 6; c.lineCap = 'round'; c.stroke(); },
};

const BADGE: Record<string, { icon: string; fill: string; ring: string }> = {
  [TRUCK_BADGES.detenido]: { icon: TRUCK_ICONS.detenido, fill: TRUCK_STATUS.DETENIDO.color, ring: '#ffffff' },
  [TRUCK_BADGES.sinGps]: { icon: TRUCK_ICONS.sinGps, fill: TRUCK_STATUS.SIN_SENAL_GPS.color, ring: '#ffffff' },
  [TRUCK_BADGES.sinConexion]: { icon: TRUCK_ICONS.sinConexion, fill: TRUCK_STATUS.SIN_CONEXION.color, ring: '#ffffff' },
  // Faltan las dos cosas: gris con borde rojo.
  [TRUCK_BADGES.sinNada]: { icon: TRUCK_ICONS.sinConexion, fill: TRUCK_STATUS.SIN_CONEXION.color, ring: TRUCK_STATUS.SIN_SENAL_GPS.color },
};

/** `willReadFrequently`: se leen enseguida; dibujados en la placa de video, traerlos de vuelta frena todo. */
export function addTruckIcons(map: MapLibreMap): void {
  for (const [id, draw] of Object.entries(DRAW)) {
    if (map.hasImage(id)) continue;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    const c = canvas.getContext('2d', { willReadFrequently: true });
    if (!c) return;
    c.fillStyle = c.strokeStyle = '#ffffff';
    c.beginPath();
    draw(c);
    map.addImage(id, c.getImageData(0, 0, SIZE, SIZE), { pixelRatio: 2 });
  }
  for (const [id, { icon, fill, ring }] of Object.entries(BADGE)) {
    if (map.hasImage(id)) continue;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 36;
    const c = canvas.getContext('2d', { willReadFrequently: true });
    if (!c) return;
    c.beginPath(); c.arc(18, 18, 15, 0, Math.PI * 2);
    c.fillStyle = fill; c.fill();
    c.lineWidth = 4; c.strokeStyle = ring; c.stroke();
    c.translate(18, 18); c.scale(0.55, 0.55); c.translate(-24, -24);
    c.fillStyle = c.strokeStyle = '#ffffff';
    c.beginPath(); DRAW[icon]!(c);
    map.addImage(id, c.getImageData(0, 0, 36, 36), { pixelRatio: 2 });
  }
}
