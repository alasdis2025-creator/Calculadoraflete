import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { sizeOf, nameOf, under } from '../lib/fleet.ts';
import { duration, km, time } from '../lib/format.ts';
import { api } from '../lib/session.tsx';
import type { LiveTruck, Trip } from '../lib/types.ts';
import { TruckLive } from '../map/TruckPreview.tsx';
import { ArrowRight } from 'lucide-react';
import { Dialog } from '../ui/dialog.tsx';
import { cx, ErrorState, Loading, useNow } from '../ui/kit.tsx';
import { gsap, Num, reduced, useGSAP } from '../ui/motion.tsx';

interface Cities { ready: boolean; distanceM: number; items: { name: string; detail: string; atM: number; at: string }[] }
interface Stop { name: string; atM: number | null; at: string | null; kind: 'salida' | 'ciudad' | 'ahora' | 'llegada' | 'falta' }
/** La ciudad de salida o de llegada ya está dicha por la punta: a menos de esto no se repite. */
const EDGE_M = 1_500;

export function stopsOf(t: Pick<Trip, 'status' | 'originName' | 'destinationName' | 'startedAt' | 'finishedAt'>, c: Cities): Stop[] {
  const going = t.status === 'EN_CURSO', end = c.distanceM;
  const cities = c.items.filter((x) => x.atM > EDGE_M && x.atM < end - EDGE_M).map((x): Stop => ({ name: x.name, atM: x.atM, at: x.at, kind: 'ciudad' }));
  const start: Stop = { name: t.originName ?? 'Salida', atM: 0, at: t.startedAt, kind: 'salida' };
  return going ? [start, ...cities, { name: 'Ahora', atM: end, at: null, kind: 'ahora' }, { name: t.destinationName ?? 'Destino', atM: null, at: null, kind: 'falta' }]
    : [start, ...cities, { name: t.destinationName ?? 'Llegada', atM: end, at: t.finishedAt, kind: 'llegada' }];
}

const R = 16;
/**
 * Dónde va cada parada para que entren todas a lo ancho: en una fila o, si no alcanza, en varias que van y vuelven.
 * `path` es la calle entera, `along` lo andado sobre ella hasta cada parada.
 */
export function layout(n: number, width: number, minW: number, rowH: number, top: number) {
  const fit = Math.min(n, Math.max(2, Math.floor(width / minW))), rows = Math.ceil(n / fit), cols = Math.ceil(n / rows);
  // Con varias filas se deja un borde para la curva, así no pisa los nombres. Las filas quedan parejas.
  const side = rows > 1 ? 18 : 0, w = (width - 2 * side) / cols, out = w / 2 + side - 7;
  const at = Array.from({ length: n }, (_, i) => { const row = Math.floor(i / cols), c = i % cols; return { x: side + ((row % 2 ? cols - 1 - c : c) + 0.5) * w, y: top + row * rowH, row }; });
  const along = [0], path = at.map((p, i) => {
    if (!i) return `M${p.x} ${p.y}`;
    const a = at[i - 1]!;
    if (a.row === p.row) { along.push(along[i - 1]! + w); return `H${p.x}`; }
    const d = a.row % 2 ? -1 : 1, edge = a.x + d * out, turn = d > 0 ? 1 : 0;
    along.push(along[i - 1]! + 2 * (out - R) + (rowH - 2 * R) + Math.PI * R);
    return `H${edge - d * R}A${R} ${R} 0 0 ${turn} ${edge} ${a.y + R}V${p.y - R}A${R} ${R} 0 0 ${turn} ${edge - d * R} ${p.y}H${p.x}`;
  });
  return { at, along, w, path, height: top + (rows - 1) * rowH };
}

/** El recorrido completo, sin deslizar: el camión avanza por la calle y cada ciudad aparece cuando pasa, con sus km. */
function Road({ stops, truck, moving }: { stops: Stop[]; truck: LiveTruck | null; moving: boolean }) {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0), [rolling, setRolling] = useState(!reduced());
  useLayoutEffect(() => {
    const el = box.current!, ro = new ResizeObserver(() => setWidth(Math.round(el.clientWidth)));
    setWidth(Math.round(el.clientWidth)); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const small = width < 640, last = stops.findLastIndex((s) => s.kind !== 'falta'), truckW = small ? 84 : 124;
  const l = useMemo(() => layout(stops.length, width || 1, small ? 98 : 100, small ? 148 : 180, small ? 50 : 74), [stops.length, width, small]);
  // Se anima al abrir y cuando aparece una ciudad nueva, no con cada metro.
  useGSAP(() => {
    const el = box.current, road = el?.querySelector<SVGPathElement>('[data-road]'), lorry = el?.querySelector<HTMLElement>('[data-truck]');
    if (!el || !road || !lorry || !width) return;
    const total = l.along[last]!, dots = [...el.querySelectorAll('[data-stop]')];
    let face = 1, x = l.at[0]!.x;
    const put = (m: number) => {
      const p = road.getPointAtLength(m);
      if (Math.abs(p.x - x) > 0.3) face = p.x > x ? 1 : -1;
      x = p.x;
      gsap.set(lorry, { x: Math.min(Math.max(p.x - truckW / 2, 0), Math.max(0, width - truckW)), y: p.y - truckW * 0.46, scaleX: face });
      road.style.strokeDasharray = `${m} 99999`;
    };
    if (reduced() || !total) { put(Math.max(0, total - 1)); put(total); setRolling(false); return; }
    const secs = Math.min(5, 1.2 + last * 0.32), o = { m: 0 }, start = 0.35;
    setRolling(true);
    put(0);
    const tl = gsap.timeline({ onComplete: () => setRolling(false) });
    tl.to(o, { m: total, duration: secs, ease: 'none', onUpdate: () => put(o.m) }, start);
    dots.forEach((s, i) => {
      const when = start + (Math.min(l.along[i]!, total) / total) * secs + (i > last ? 0.2 : 0);
      tl.from(s.querySelector('[data-dot]'), { scale: 0, duration: 0.45, ease: 'back.out(2.4)', clearProps: 'transform' }, when)
        .from(s.querySelectorAll('[data-text]'), { y: 10, autoAlpha: 0, duration: 0.4, stagger: 0.05, ease: 'power3.out', clearProps: 'transform,opacity,visibility' }, when + 0.03);
    });
  }, { dependencies: [l, last], revertOnUpdate: true, scope: box });
  return (
    <div ref={box} className="relative" style={{ height: l.height + 112 }}>
      {width > 0 && <>
        <svg aria-hidden className="absolute inset-0 h-full w-full overflow-visible" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d={l.path.join('')} className="stroke-ink-200" strokeWidth={small ? 8 : 10} />
          <path data-road d={l.path.slice(0, last + 1).join('')} className="stroke-brand-600" strokeWidth={small ? 8 : 10} />
          <path d={l.path.join('')} stroke="#fff" strokeWidth={1.5} strokeDasharray="7 9" opacity={0.75} />
        </svg>
        <ol>
          {stops.map((s, i) => { const p = l.at[i]!, before = i ? stops[i - 1]!.atM : null, leg = s.atM !== null && before !== null ? s.atM - before : null; return (
            <li key={`${i}-${s.name}`} data-stop className="absolute flex flex-col items-center px-1 text-center" style={{ left: p.x - l.w / 2, top: p.y - 9, width: l.w }}>
              <i data-dot aria-hidden className={cx('block h-[18px] w-[18px] rounded-full border-4 shadow-e1', s.kind === 'falta' ? 'border-ink-300 bg-white' : s.kind === 'ciudad' ? 'border-brand-600 bg-white' : 'border-white bg-brand-600 ring-[3px] ring-brand-600')} />
              <b data-text title={s.name} className={cx('mt-2.5 line-clamp-2 text-body font-semibold leading-[1.2]', s.kind === 'falta' ? 'text-ink-500' : 'text-ink-900')}>{s.name}</b>
              <span data-text className={cx('mt-0.5 text-body font-semibold tabular-nums', s.atM === null ? 'text-ink-500' : 'text-brand-600')}>{s.atM === null ? 'Destino' : km(s.atM)}</span>
              <span data-text className="text-caption tabular-nums text-ink-500">{[s.at && time(s.at), leg !== null && `+${small ? km(leg).replace(' km', '') : km(leg)}`].filter(Boolean).join(' · ')}</span>
            </li>); })}
        </ol>
        <div data-truck aria-hidden className="pointer-events-none absolute left-0 top-0 z-[2]" style={{ width: truckW }}><TruckLive size={truck ? sizeOf(truck) : 'GRANDE'} speedMps={rolling ? 18 : moving ? 10 : 0} className="w-full" /></div>
      </>}
    </div>
  );
}

/** Ver recorrido: ciudades recorridas con sus km y el total. */
export function TripCities({ trip: t, truck, onClose }: { trip: Trip; truck: LiveTruck | null; onClose: () => void }) {
  const going = t.status === 'EN_CURSO', now = useNow(30_000);
  const c = useQuery({ queryKey: ['trip', t.id, 'cities'], refetchInterval: going ? 20_000 : false, queryFn: ({ signal }) => api.get<Cities>(`/trips/${t.id}/cities`, undefined, signal) });
  const live = truck?.tripId === t.id ? truck : null, total = going ? c.data?.distanceM ?? live?.distanceM ?? t.gpsM : t.recognizedM ?? t.gpsM;
  const stops = c.data && stopsOf(t, c.data), cities = stops?.filter((s) => s.kind === 'ciudad').length ?? 0, secs = t.startedAt ? ((t.finishedAt ? Date.parse(t.finishedAt) : now) - Date.parse(t.startedAt)) / 1000 : null;
  return (
    <Dialog title={nameOf(t)} size="xl" onClose={onClose} banner={
      <div className="mt-3 flex flex-wrap items-end justify-between gap-x-10 gap-y-3">
        <div className="min-w-0 text-body"><p className="flex flex-wrap items-center gap-x-2 font-semibold">{t.originName ?? 'Salida'}<ArrowRight size={14} aria-hidden className="opacity-70" />{t.destinationName ?? 'Destino'}</p><p className="mt-0.5 text-white/75">{under(t, t.driverName, t.providerName)}</p></div>
        <dl className="flex gap-8 [&_dd]:whitespace-nowrap [&_dd]:text-[22px] max-md:gap-6 max-md:[&_dd]:text-[19px] [&_dd]:font-light [&_dd]:leading-tight [&_dd]:tabular-nums [&_dt]:text-caption [&_dt]:text-white/70">
          {cities > 0 && <div><dt>Ciudades</dt><dd>{cities}</dd></div>}
          {secs !== null && <div><dt>Tiempo</dt><dd>{duration(secs)}</dd></div>}
          <div><dt>{going ? 'Va recorriendo' : 'Total'}</dt><dd className="!font-semibold"><Num intro value={total} format={km} /></dd></div>
        </dl>
      </div>}>
      <div className="min-h-[230px] overflow-y-auto overflow-x-hidden px-5 pb-3 pt-6 max-md:px-2 max-md:pt-4">
        {c.error && !c.data ? <ErrorState error={c.error} retry={c.refetch} /> : !stops ? <Loading rows={3} flush /> : <Road stops={stops} truck={truck} moving={!!live && !live.stopped && live.linkState !== 'SIN_CONEXION'} />}
        {!going && c.data && t.recognizedM !== null && Math.abs(t.recognizedM - c.data.distanceM) > 100 && <p className="px-3 pb-2 text-meta text-ink-500">Los km de cada ciudad son por GPS: {km(c.data.distanceM)} en total.</p>}
      </div>
    </Dialog>
  );
}
