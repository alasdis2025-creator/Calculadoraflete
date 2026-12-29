import type { LiveTruck, TruckSize } from '../lib/types.ts';
import { TRUCK_STATUS, truckStatus } from '../map/truck-status.ts';
import { cx } from './kit.tsx';

/** Sin viaje: gris, no es un estado del camión. */
export const IDLE = '#A3B1BF';
/** Largo de la carga. El abierto lleva barandas bajas en lugar de caja. */
const BOX: Record<TruckSize, number> = { CHICO: 12, GRANDE: 18, ABIERTO: 17 };
/** Camión de costado en dos tonos: carga suave, cabina y ruedas llenas. La ventana y los ejes son huecos: se ve bien sobre cualquier fondo. */
export function TruckGlyph({ size = 'GRANDE', color = 'currentColor', height = 19, className }: { size?: TruckSize; color?: string; height?: number; className?: string }) {
  const b = BOX[size], w = b + 11, c = b + 1.6, wheel = (x: number) => `M${x - 2.5} 14.300a2.500 2.500 0 1 0 5 0a2.500 2.500 0 1 0-5 0ZM${x - 0.95} 14.300a.95.95 0 1 1 1.900 0a.95.95 0 1 1-1.900 0Z`;
  return (
    <svg aria-hidden viewBox={`0 0 ${w} 17`} height={height} width={(w * height) / 17} className={cx('shrink-0', className)} fill={color} fillRule="evenodd">
      {size === 'ABIERTO' ? <>
        <path opacity=".6" d={`M2 4.200h${b - 2.4}v1.300H2ZM2 6.300h${b - 2.4}v1.300H2Z`} />
        <path opacity=".38" d={`M.6 8.400h${b}v3.400H.6Z`} />
        <path d={[0.6, 0.6 + (b - 1.1) / 3, 0.6 + (2 * (b - 1.1)) / 3, b - 0.5].map((x) => `M${x} 6.500h1.100v5.300h-1.100Z`).join('')} />
      </> : <path opacity=".38" d={`M2.200 1.400h${b - 3.2}a1.600 1.600 0 0 1 1.600 1.600v8.800H.6V3a1.600 1.600 0 0 1 1.600-1.600Z`} />}
      <path d={`M${c} 4.300h3.900a2 2 0 0 1 1.750 1.030l1.850 3.300a2 2 0 0 1 .25.970V12.700a.9.900 0 0 1-.9.900H${c}ZM${c + 1.5} 5.900v2.900h4.700l-1.350-2.420a.95.950 0 0 0-.83-.48Z`} />
      <path d={`M.6 12.300h${w - 2.2}v1.500H.6Z`} />
      <path d={wheel(5.2)} /><path d={wheel(b + 5.6)} />
    </svg>
  );
}
export const truckColor = (t: LiveTruck) => (t.tripId ? TRUCK_STATUS[truckStatus(t)].color : IDLE);

/** Un punto por camión con el color de su estado; hueco, sin viaje. */
export function FleetDots({ trucks, max = 5, className }: { trucks: readonly LiveTruck[]; max?: number; className?: string }) {
  const list = [...trucks].sort((a, b) => Number(!!b.tripId) - Number(!!a.tripId) || a.plate.localeCompare(b.plate));
  return <span aria-hidden className={cx('flex shrink-0 items-center gap-1', className)}>{list.slice(0, max).map((t) => <i key={t.truckId} className="h-[7px] w-[7px] rounded-full" style={t.tripId ? { background: truckColor(t) } : { boxShadow: 'inset 0 0 0 1.25px #A3B1BF' }} />)}{list.length > max && <span className="text-caption tabular-nums text-ink-500">+{list.length - max}</span>}</span>;
}
