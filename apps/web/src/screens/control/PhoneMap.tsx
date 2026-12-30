// Piezas del mapa que solo se ven en el teléfono.
import { useState } from 'react';
import { ChevronLeft, ChevronUp, House, Layers, Truck as TruckIcon } from 'lucide-react';
import { sizeOf, nameOf, under } from '../../lib/fleet.ts';
import { int, km, money } from '../../lib/format.ts';
import { useDashboard } from '../../lib/queries.ts';
import type { LiveTruck } from '../../lib/types.ts';
import { statusText, TRUCK_STATUS, truckStatus } from '../../map/truck-status.ts';
import { cx, Loading, useNow } from '../../ui/kit.tsx';
import { Dialog } from '../../ui/dialog.tsx';
import { MapOptions } from '../../ui/MapOptions.tsx';
import { Appear, Num } from '../../ui/motion.tsx';
import { tap } from '../../ui/phone.ts';
import { IDLE, TruckGlyph, truckColor } from '../../ui/TruckGlyph.tsx';
import { FollowButton } from './Drive.tsx';
import { PoiList } from './Explorer.tsx';

const ROUND = 'panel grid h-12 w-12 touch-manipulation place-items-center !rounded-full text-brand-700 transition-transform duration-150 active:scale-90';
/** Columna a la derecha, a mano del pulgar: seguir, capas y ver todo. */
export function MapButtons({ hidden, follow, onFollow, onHome }: { hidden: boolean; follow: boolean | null; onFollow: () => void; onHome: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div data-in="right" inert={hidden} className={cx('sobre-hoja absolute right-4 z-10 flex flex-col gap-2.5 transition-[opacity,translate] duration-300', hidden && 'translate-x-16 opacity-0')}>
        {follow !== null && <Appear from={{ y: 20, scale: 0.4 }}><FollowButton on={follow} onClick={() => { tap(); onFollow(); }} /></Appear>}
        <button type="button" aria-label="Mapa y capas" className={ROUND} onClick={() => { tap(); setOpen(true); }}><Layers size={20} aria-hidden /></button>
        <button type="button" aria-label="Ver todo el mapa" className={ROUND} onClick={() => { tap(); onHome(); }}><House size={20} aria-hidden /></button>
      </div>
      {open && <Dialog title="Mapa" icon={<Layers size={19} />} onClose={() => setOpen(false)}><div className="min-h-0 overflow-y-auto px-5 pb-[max(20px,env(safe-area-inset-bottom))] pt-2"><MapOptions /><PoiList /></div></Dialog>}
    </>
  );
}

/** Lo que asoma de la hoja: el camión elegido, o cómo está la flota. */
export function Peek({ trucks, truck, open, onToggle, onBack }: { trucks: LiveTruck[] | undefined; truck: LiveTruck | null; open: boolean; onToggle: () => void; onBack: () => void }) {
  const now = useNow(15_000), d = useDashboard().data, active = trucks?.filter((t) => t.tripId).length ?? 0, amount = d && (d.estimatedMinor.PYG ?? '0');
  return (
    <div className="flex h-[76px] items-start gap-1 px-2 pt-[18px]">
      {truck && <button type="button" aria-label="Volver a la flota" onClick={() => { tap(); onBack(); }} className="grid h-11 w-9 shrink-0 place-items-center rounded-xl text-ink-600 transition-transform active:scale-90"><ChevronLeft size={21} aria-hidden /></button>}
      <button type="button" aria-expanded={open} aria-label={open ? 'Plegar' : 'Desplegar'} onClick={() => { tap(); onToggle(); }} className="flex h-11 min-w-0 flex-1 touch-manipulation items-center gap-3 rounded-xl px-2 text-left">
        {truck ? <Appear quiet key={truck.truckId} from={{ x: 16 }} className="flex min-w-0 flex-1 items-center gap-3">
          <TruckGlyph size={sizeOf(truck)} color={truckColor(truck)} height={20} className="shrink-0" />
          <span className="min-w-0 flex-1"><b className="block truncate text-[16px] font-semibold leading-5 text-ink-900">{nameOf(truck)}</b><span className="flex items-center gap-1.5 text-meta leading-4 text-ink-500"><i aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: truck.tripId ? TRUCK_STATUS[truckStatus(truck)].color : IDLE }} /><span className="truncate">{under(truck, truck.tripId ? statusText(truck, now) : 'Sin viaje')}</span></span></span>
          {truck.tripId && <b className="shrink-0 text-[19px] font-semibold tabular-nums tracking-[-.01em] text-brand-700"><Num value={truck.gpsTime ? truck.distanceM : null} format={km} /></b>}
        </Appear> : !trucks ? <span className="flex-1"><Loading rows={1} flush /></span> : <>
          <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700"><TruckIcon size={20} /></span>
          <span className="min-w-0 flex-1"><b className="block text-[16px] font-semibold leading-5 text-ink-900"><Num value={active} format={int} /> en viaje</b><span className="block text-meta leading-4 text-ink-500">{int(trucks.length)} {trucks.length === 1 ? 'camión' : 'camiones'}</span></span>
          {amount && !open && <Appear quiet from={{ x: 10 }} as="span" className="shrink-0 text-right"><span className="block text-caption leading-4 text-ink-500">Estimado a pagar</span><b className="block text-sm font-semibold leading-5 tabular-nums text-ink-900">{money(amount, 'PYG')}</b></Appear>}
        </>}
        <ChevronUp size={18} aria-hidden className={cx('shrink-0 text-ink-500 transition-transform duration-300', open && 'rotate-180')} />
      </button>
    </div>
  );
}
