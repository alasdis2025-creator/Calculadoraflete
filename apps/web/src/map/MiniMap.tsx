import { memo } from 'react';
import type { MouseEvent } from 'react';
import { boundsOf, isValidPosition, latFromMercatorY, mercatorY } from './geo.ts';
import { PARAGUAY_RING } from './paraguay.ts';
import { TRUCK_STATUS, truckStatus } from './truck-status.ts';
import type { MiniMapProps } from './types.ts';

/** Unidades del dibujo por grado: con 10, los trazos quedan en números cómodos. */
const K = 10;
const MARGIN = 6;
const [west, south, east, north] = boundsOf(PARAGUAY_RING.map(([lon, lat]) => ({ lat, lon })))!;
const px = (lon: number) => (lon - west) * K + MARGIN;
const py = (lat: number) => (mercatorY(north) - mercatorY(lat)) * K + MARGIN;
const W = px(east) + MARGIN;
const H = py(south) + MARGIN;
const OUTLINE = `M${PARAGUAY_RING.map(([lon, lat]) => `${px(lon).toFixed(1)} ${py(lat).toFixed(1)}`).join('L')}Z`;
const clamp = (v: number, max: number) => Math.max(1, Math.min(max - 1, v));

/** Recuadro de la vista dentro del dibujo. De muy cerca conserva un tamaño que se pueda ver. */
export function viewBox([w, s, e, n]: [number, number, number, number]): { x: number; y: number; width: number; height: number } {
  const span = (a: number, b: number, max: number) => {
    const from = clamp(a, max);
    const size = Math.max(6, clamp(b, max) - from);
    return [Math.min(from, max - 1 - size), size] as const;
  };
  const [x, width] = span(px(w), px(e), W);
  const [y, height] = span(py(n), py(s), H);
  return { x, y, width, height };
}

/** Punto del dibujo que quedó bajo el puntero, contando los márgenes que deja `meet`. */
export function pickAt(x: number, y: number, box: { width: number; height: number }): { lat: number; lon: number } {
  const scale = Math.min(box.width / W, box.height / H);
  const ux = (x - (box.width - W * scale) / 2) / scale;
  const uy = (y - (box.height - H * scale) / 2) / scale;
  return { lon: (ux - MARGIN) / K + west, lat: latFromMercatorY(mercatorY(north) - (uy - MARGIN) / K) };
}

/** Paraguay de un vistazo. El clic es un atajo: con el teclado se llega a lo mismo desde el mapa y sus botones. */
export const MiniMap = memo(function MiniMap({ trucks, selectedTruckId, view, onPick, className }: MiniMapProps) {
  const onClick = (e: MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const { lat, lon } = pickAt(e.clientX - box.left, e.clientY - box.top, box);
    onPick(lat, lon);
  };
  const located = trucks.filter((t) => isValidPosition(t.lat, t.lon));
  // El elegido va último para que quede encima.
  const dots = [...located.filter((t) => t.truckId !== selectedTruckId), ...located.filter((t) => t.truckId === selectedTruckId)];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={className} onClick={onClick} role="img" aria-label={`Minimapa de Paraguay con ${located.length} camiones`} style={{ cursor: 'pointer', display: 'block' }}>
      <path d={OUTLINE} style={{ fill: 'var(--mini-land, #D4E0F2)', stroke: 'var(--accent)' }} strokeOpacity={0.45} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      {view && <rect {...viewBox(view.bounds)} rx={2} style={{ fill: 'var(--accent)', stroke: 'var(--accent)' }} fillOpacity={0.08} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
      {dots.map((t) => {
        const selected = t.truckId === selectedTruckId;
        return <circle key={t.truckId} cx={px(t.lon!)} cy={py(t.lat!)} r={selected ? 3.4 : 2.2} fill={TRUCK_STATUS[truckStatus(t)].color} stroke={selected ? '#0D5B83' : '#fff'} strokeWidth={selected ? 1.4 : 0.8} />;
      })}
    </svg>
  );
});
