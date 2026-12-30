import { useMemo, useRef } from 'react';
import { Link } from 'react-router';
import { BellRing, Check, CirclePause, Flag, MapPin, MessageCircle, Play, Route, type LucideIcon } from 'lucide-react';
import { nameOf, fullName, under, byName } from '../lib/fleet.ts';
import { REPORT_ICON } from '../chat/Chat.tsx';
import { byDay, mapLink, tell } from '../lib/activity.ts';
import { openChat } from '../lib/chat.ts';
import { dateTime, time } from '../lib/format.ts';
import { useLive } from '../lib/live.ts';
import { usePaged } from '../lib/queries.ts';
import type { ActivityKind, ActivityRow, ReportKind } from '../lib/types.ts';
import { statusText, TRUCK_STATUS, truckStatus } from '../map/truck-status.ts';
import { Button, cx, Empty, ErrorState, Loading, useNow } from '../ui/kit.tsx';
import type { Filters } from '../ui/FilterBar.tsx';
import { Leave, useAppear } from '../ui/motion.tsx';

const ICON: Record<Exclude<ActivityKind, 'REPORTE'>, LucideIcon> = { INICIO: Play, PARADA: CirclePause, LLEGADA: Flag, FIN: Check, ALERTA: BellRing };
const DOT = { slate: 'bg-ink-100 text-ink-600', brand: 'bg-brand-50 text-brand-700', green: 'bg-emerald-50 text-emerald-800', red: 'bg-red-50 text-red-700', amber: 'bg-ink-100 text-ink-600', violet: 'bg-ink-100 text-ink-600' } as const;

/** Quién está en viaje en este momento. */
function Now({ providerId, now }: { providerId: string; now: number }) {
  const trucks = useLive().trucks, box = useRef<HTMLUListElement>(null);
  const on = useMemo(() => (trucks ?? []).filter((t) => t.tripId && (!providerId || t.providerId === providerId)).sort(byName), [trucks, providerId]);
  useAppear(box, { from: { y: 10, scale: 0.96 } });
  if (!on.length) return null;
  return (
    <section aria-label="En curso" className="flex shrink-0 flex-wrap items-center gap-2 max-md:-mx-4 max-md:flex-nowrap max-md:overflow-x-auto max-md:px-4 max-md:pb-1 max-md:[scrollbar-width:none] max-md:[&>*]:shrink-0"><h2 className="mr-1 text-meta font-semibold text-ink-600">En curso</h2>
      <ul ref={box} className="contents">{on.map((t) => { const s = truckStatus(t); return <li key={t.truckId}><Link to={`/?camion=${t.truckId}`} title={under(t, t.driverName, t.providerName)} className="panel flex h-9 items-center gap-2 !rounded-full px-3.5 text-body text-ink-600 transition-colors hover:text-brand-700"><i aria-hidden className={cx('h-2 w-2 rounded-full', s === 'EN_MOVIMIENTO' && 'live-dot')} style={{ background: TRUCK_STATUS[s].color, color: TRUCK_STATUS[s].color }} /><b className="font-semibold text-ink-900">{nameOf(t)}</b>{statusText(t, now)}</Link></li>; })}</ul>
    </section>
  );
}

export function Activity({ f }: { f: Filters }) {
  const now = useNow(20_000), box = useRef<HTMLDivElement>(null), { q, providerId, truckId, status, from, to } = f.values;
  const { rows, error, retry, hasMore, loadMore, loadingMore } = usePaged<ActivityRow>('/activity', { q, providerId, truckId, kind: status, from, to }, { refetchMs: 15_000 });
  useAppear(box, { select: 'li', from: { x: -14 }, each: 0.03 });
  return <>
    <Now providerId={providerId} now={now} />
    <Leave className="panel min-h-0 flex-1 overflow-y-auto px-6 py-4 angosto:px-3">
      {!rows ? (error ? <ErrorState error={error} retry={retry} /> : <Loading flush />) : !rows.length ? <Empty icon={<Route size={20} />} title={f.count ? 'Nada coincide' : 'Sin actividad'} /> : (
        <div ref={box}>
          {byDay(rows, (a) => a.at, now).map((g) => (
            <section key={g.day} className="pb-3"><h2 className="sticky -top-4 z-10 -mx-1 bg-white px-1 py-2 text-meta font-semibold text-ink-600">{g.day}</h2>
              <ol className="relative before:absolute before:bottom-6 before:left-[72px] before:top-6 before:w-px before:bg-ink-200 angosto:before:left-[60px]">{g.rows.map((a) => <Row key={a.id} a={a} now={now} />)}</ol></section>
          ))}
          {hasMore && <Button className="mx-auto !flex" busy={loadingMore} onClick={() => { void loadMore(); }}>Ver más</Button>}
          {error && <ErrorState compact error={error} retry={retry} />}
        </div>
      )}
    </Leave>
  </>;
}
/** Botón redondo que se llena de azul al pasar. El ícono crece un poco. */
export const action = 'group/a grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-brand-700 shadow-e1 ring-1 ring-inset ring-ink-200/70 transition duration-200 hover:-translate-y-0.5 hover:bg-brand-600 hover:text-white hover:shadow-pill hover:ring-brand-600 focus-visible:bg-brand-600 focus-visible:text-white active:translate-y-0 active:scale-90 motion-reduce:transition-none motion-reduce:hover:translate-y-0 [&>svg]:transition-transform [&>svg]:duration-200 hover:[&>svg]:scale-110';
function Row({ a, now }: { a: ActivityRow; now: number }) {
  const s = tell(a, now), Icon = a.kind === 'REPORTE' ? REPORT_ICON[a.sub as ReportKind] : ICON[a.kind], link = mapLink(a, s.title);
  return (
    <li className="flex items-center gap-3 rounded-xl py-1.5 pr-1 transition-colors hover:bg-tint">
      <time dateTime={a.at} title={dateTime(a.at)} className="w-11 shrink-0 text-right text-meta tabular-nums text-ink-500 angosto:w-9">{time(a.at)}</time>
      <span aria-hidden className={cx('relative z-[1] grid h-9 w-9 shrink-0 place-items-center rounded-full ring-4 ring-white', s.urgent && !a.resolvedAt ? 'bg-red-600 text-white' : DOT[s.tone])}><Icon size={16} />{s.live && <span className="absolute -right-0.5 -top-0.5 grid rounded-full ring-2 ring-white"><i className="live-dot block h-2.5 w-2.5 rounded-full bg-brand-500 text-brand-500" /></span>}</span>
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(210px,1.2fr)_minmax(0,1.4fr)_minmax(0,1fr)] items-center gap-x-4 angosto:block">
        <p className="truncate text-sm text-ink-700" title={fullName(a)}>{a.plate && <b className="mr-1.5 font-semibold text-ink-900">{nameOf(a)}</b>}<span className={cx(s.tone === 'red' && 'font-semibold text-red-700')}>{s.title}</span></p>
        <p title={s.detail} className="truncate text-body text-ink-700 angosto:text-meta">{s.detail}</p>
        <p className="truncate text-meta text-ink-500">{[a.driverName, a.providerName].filter(Boolean).join(' · ')}</p>
      </div>
      {a.kind === 'REPORTE' && a.resolvedAt && <Check size={16} role="img" aria-label="Resuelto" className="shrink-0 text-emerald-600" />}
      {/* Cada botón tiene su lugar fijo: quedan en columna aunque falte alguno. */}
      <div className="flex shrink-0 gap-2 md:grid md:grid-cols-[36px_36px_36px]">
        {link && <Link to={link} aria-label="Ver en el mapa" data-tip={a.lat !== null ? 'Ver dónde fue' : 'Ver en el mapa'} className={cx(action, 'md:col-start-1')}><MapPin size={17} aria-hidden /></Link>}
        {a.providerId && <button type="button" aria-label="Escribir al proveedor" data-tip={`Escribir a ${a.providerName ?? 'el proveedor'}`} onClick={() => openChat(a.providerId)} className={cx(action, 'md:col-start-2', a.kind !== 'REPORTE' && 'max-md:hidden')}><MessageCircle size={17} aria-hidden /></button>}
        {a.tripId && <Link to={`/viajes/${a.tripId}`} aria-label="Ver viaje" data-tip="Ver el viaje" className={cx(action, 'max-md:hidden md:col-start-3')}><Route size={17} aria-hidden /></Link>}
      </div>
    </li>
  );
}
