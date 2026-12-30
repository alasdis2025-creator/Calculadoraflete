import { byName } from '../lib/fleet.ts';
import type { LiveTruck, TruckSize } from '../lib/types.ts';
import { TRUCK_STATUS, truckStatus } from '../map/truck-status.ts';
import { cx } from './kit.tsx';
import { truckGlyph } from './truck-glyph-paths.ts';

/** Sin viaje: gris, no es un estado del camión. */
export const IDLE = '#A3B1BF';
/** Camión de costado; se ve bien sobre cualquier fondo. */
export function TruckGlyph({ size = 'GRANDE', color = 'currentColor', height = 19, className }: { size?: TruckSize; color?: string; height?: number; className?: string }) {
  const { width: w, paths } = truckGlyph(size);
  return <svg aria-hidden viewBox={`0 0 ${w} 17`} height={height} width={(w * height) / 17} className={cx('shrink-0', className)} fill={color} fillRule="evenodd">{paths.map((p) => <path key={p.d} opacity={p.opacity} d={p.d} />)}</svg>;
}
/** Chapa como distintivo, para que no compita con el nombre. */
export const Plate = ({ children, className }: { children: string | null; className?: string }) => (children ? <span className={cx('inline-block shrink-0 rounded-md bg-brand-50 px-1.5 text-caption font-bold leading-[18px] tracking-wide text-brand-700 ring-1 ring-inset ring-brand-200', className)}>{children}</span> : null);
export const truckColor = (t: LiveTruck) => (t.tripId ? TRUCK_STATUS[truckStatus(t)].color : IDLE);

/** Un punto por camión con el color de su estado; hueco, sin viaje. */
export function FleetDots({ trucks, max = 5, className }: { trucks: readonly LiveTruck[]; max?: number; className?: string }) {
  const list = [...trucks].sort((a, b) => Number(!!b.tripId) - Number(!!a.tripId) || byName(a, b));
  return <span aria-hidden className={cx('flex shrink-0 items-center gap-1', className)}>{list.slice(0, max).map((t) => <i key={t.truckId} className="h-[7px] w-[7px] rounded-full" style={t.tripId ? { background: truckColor(t) } : { boxShadow: 'inset 0 0 0 1.25px #A3B1BF' }} />)}{list.length > max && <span className="text-caption tabular-nums text-ink-500">+{list.length - max}</span>}</span>;
}
