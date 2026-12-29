import type { LiveTruck, TruckSize } from '../lib/types.ts';
import { TRUCK_STATUS, truckStatus } from '../map/truck-status.ts';
import { cx } from './kit.tsx';

/** Sin viaje: gris, no es un estado del camión. */
export const IDLE = '#A3B1BF';
/** Largo de la caja. El abierto lleva barandas bajas en lugar de caja. */
const BOX: Record<TruckSize, number> = { CHICO: 11, GRANDE: 16, ABIERTO: 15 };
/** Camión de costado, en línea fina. */
export function TruckGlyph({ size = 'GRANDE', color = 'currentColor', height = 17, className }: { size?: TruckSize; color?: string; height?: number; className?: string }) {
  const b = BOX[size], w = b + 10;
  const load = size === 'ABIERTO' ? `M3.5 14H2.5A1.5 1.5 0 0 1 1 12.5V7.5M1 11.2H${b + 1}M${(b + 2) / 3} 11.2V8M${(2 * b + 3) / 3} 11.2V8M1 8H${b + 1}M${b + 1} 4.5V14` : `M3.5 14H2.5A1.5 1.5 0 0 1 1 12.5V4.5A1.5 1.5 0 0 1 2.5 3H${b - 0.5}A1.5 1.5 0 0 1 ${b + 1} 4.5V14`;
  return (
    <svg aria-hidden viewBox={`0 0 ${w} 17`} height={height} width={(w * height) / 17} className={cx('shrink-0', className)} fill="none" stroke={color} strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
      <path d={`${load}M7.5 14H${b + 3}M${b + 7} 14h.5a1.5 1.5 0 0 0 1.5-1.5V10.4a1.5 1.5 0 0 0-.35-.95L${b + 6.4} 6.55A1.5 1.5 0 0 0 ${b + 5.25} 6H${b + 1}`} />
      <circle cx="5.5" cy="14" r="2" /><circle cx={b + 5} cy="14" r="2" />
    </svg>
  );
}
export const truckColor = (t: LiveTruck) => (t.tripId ? TRUCK_STATUS[truckStatus(t)].color : IDLE);

/** Un punto por camión con el color de su estado; hueco, sin viaje. */
export function FleetDots({ trucks, max = 5, className }: { trucks: readonly LiveTruck[]; max?: number; className?: string }) {
  const list = [...trucks].sort((a, b) => Number(!!b.tripId) - Number(!!a.tripId) || a.plate.localeCompare(b.plate));
  return <span aria-hidden className={cx('flex shrink-0 items-center gap-1', className)}>{list.slice(0, max).map((t) => <i key={t.truckId} className="h-[7px] w-[7px] rounded-full" style={t.tripId ? { background: truckColor(t) } : { boxShadow: 'inset 0 0 0 1.25px #A3B1BF' }} />)}{list.length > max && <span className="text-caption tabular-nums text-ink-500">+{list.length - max}</span>}</span>;
}
