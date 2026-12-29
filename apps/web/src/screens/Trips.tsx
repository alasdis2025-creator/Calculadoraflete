import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Building2, FileText, Play, Radio, Route as RouteIcon, Truck as TruckIcon } from 'lucide-react';
import { sizeOf } from '../lib/fleet.ts';
import { ago, dateTime, duration, km, NO_DATA } from '../lib/format.ts';
import { useCatalog, useOptions, usePaged } from '../lib/queries.ts';
import { useTripSheet } from '../lib/report.ts';
import { api, useMe } from '../lib/session.tsx';
import type { LiveTruck, Trip } from '../lib/types.ts';
import { statusText, TRUCK_STATUS, truckStatus } from '../map/truck-status.ts';
import { FilterBar, Pick, PickPeriod, useFilters } from '../ui/FilterBar.tsx';
import { Button, buttonClass, cx, ErrorState, Loading, Page, useNow } from '../ui/kit.tsx';
import { useAppear } from '../ui/motion.tsx';
import { TripCities } from './TripCities.tsx';
import { TruckGlyph } from '../ui/TruckGlyph.tsx';

const DONE = 'FINALIZADO,EN_REVISION,APROBADO,LIQUIDADO';
const DONE_OPTIONS = [{ value: 'FINALIZADO,EN_REVISION', label: 'Por aprobar' }, { value: 'APROBADO', label: 'Aprobados' }, { value: 'LIQUIDADO', label: 'En pago' }, { value: 'ANULADO', label: 'Anulados' }];

/** El color del estado va en la columna; las tarjetas no lo repiten. */
const COLOR = { INACTIVO: '#64748B', EN_CURSO: '#0D5B83', FINALIZADO: '#16893F', ANULADO: '#B91C1C' } as const;
const Live = ({ t, now }: { t: LiveTruck; now: number }) => { const s = truckStatus(t); return <><i aria-hidden className="h-2 w-2 rounded-full" style={{ background: TRUCK_STATUS[s].color }} />{statusText(t, now)}{s === 'EN_MOVIMIENTO' && <span aria-hidden className="alas-dots text-emerald-600"><i /><i /><i /></span>}</>; };

function Column({ title, color, count, error, retry, loading, empty, children }: { title: string; color: string; count: string; error?: unknown; retry?: () => unknown; loading: boolean; empty: string; children: ReactNode[] }) {
  const box = useRef<HTMLUListElement>(null);
  useAppear(box, { from: { y: 16, scale: 0.98 }, each: 0.04 });
  return (
    <section aria-label={title} className="flex min-h-0 min-w-[288px] max-md:min-w-[86vw] flex-1 flex-col rounded-[20px] bg-white/45">
      <header className="flex shrink-0 items-center gap-2.5 px-4 pb-2 pt-3.5"><h2 className="inline-flex h-8 items-center gap-2 rounded-full pl-3.5 pr-1.5 text-body font-semibold text-white" style={{ background: color }}>{title}<span className="min-w-5 rounded-full bg-white/25 px-1.5 text-center text-meta leading-5 tabular-nums">{count}</span></h2></header>
      <ul ref={box} className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-2.5 pb-2.5">
        {error ? <li><ErrorState compact error={error} retry={retry} /></li> : loading ? <li><Loading rows={4} flush /></li> : children.length ? children : <li className="py-10 text-center text-meta text-ink-500">{empty}</li>}
      </ul>
    </section>
  );
}
/** Tarjeta del tablero, igual en las tres columnas: quién, por dónde y, abajo, la medida con su acción. Toda la tarjeta abre el viaje; los botones van encima. */
function Tile({ to, label, glyph, tint, plate, state, who, path, main, sub, action }: { to?: string; label: string; glyph: ReactNode; tint: string; plate: string; state?: ReactNode; who: string; path?: ReactNode; main: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return (
    <li className={cx('relative rounded-2xl bg-white p-4 shadow-e1 transition-[box-shadow,translate] duration-200', to && 'hover:-translate-y-px hover:shadow-e2')}>
      {to && <Link to={to} aria-label={label} className="absolute inset-0 rounded-2xl" />}
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-11 shrink-0 place-items-center rounded-xl" style={{ background: `color-mix(in srgb, ${tint} 11%, white)` }}>{glyph}</span>
        <div className="min-w-0 flex-1"><b className="block truncate text-[15px] font-semibold leading-5 text-ink-900">{plate}</b><p className="line-clamp-2 text-meta text-ink-500" title={who}>{who}</p></div>
        {state && <span className="flex shrink-0 items-center gap-1.5 self-start pt-0.5 text-meta font-medium text-ink-700">{state}</span>}
      </div>
      {path}
      <div className="mt-3 flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-2.5 border-t border-ink-100 pt-3 [&_a]:relative [&_button]:relative">
        <div className="min-w-0"><div className="truncate text-[17px] font-semibold leading-5 tabular-nums tracking-[-.01em] text-ink-900">{main}</div>{sub && <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-meta tabular-nums text-ink-500">{sub}</div>}</div>
        {action && <div className="flex grow justify-end gap-1.5 max-md:[&>*]:flex-1">{action}</div>}
      </div>
    </li>
  );
}
/** Origen y destino, uno debajo del otro. */
const Path = ({ t }: { t: { originName: string | null; destinationName: string | null } }) => (
  <div className="relative mt-3 pl-5 [&>p+i+p]:mt-1.5 text-body">
    <i aria-hidden className="absolute bottom-[10px] left-[4.5px] top-[10px] w-px bg-ink-200" />
    <i aria-hidden className="absolute left-0 top-[5px] h-2.5 w-2.5 rounded-full border-2 border-brand-400 bg-white" />
    <p className="truncate leading-5 text-ink-500">{t.originName ?? NO_DATA}</p>
    <i aria-hidden className="absolute bottom-[5px] left-0 h-2.5 w-2.5 rounded-full bg-brand-600" />
    <p className="truncate font-medium leading-5 text-ink-900">{t.destinationName ?? NO_DATA}</p>
  </div>
);
const has = (word: string, ...texts: (string | null | undefined)[]) => !word || texts.some((x) => x?.toLowerCase().includes(word.toLowerCase()));

/** Tablero: quién está parado, quién anda y qué terminó. */
export function Trips() {
  const me = useMe(), now = useNow(15_000), sheet = useTripSheet(), [detail, setDetail] = useState<Trip | null>(null), f = useFilters('todo'), { q, providerId, truckId, from, to, status } = f.values, seesLive = me.can('live.view'), starts = me.can('trips.start');
  const providers = useOptions(useCatalog('providers').data, (p) => p.legalName), catalog = useCatalog('trucks').data;
  const trucks = useMemo(() => (catalog ?? []).filter((t) => !providerId || t.providerId === providerId).map((t) => ({ value: t.id, label: t.plate })), [catalog, providerId]);
  const live = useQuery({ queryKey: ['live', 'tablero'], enabled: seesLive, refetchInterval: 15_000, queryFn: ({ signal }) => api.get<{ items: LiveTruck[] }>('/live', undefined, signal).then((r) => r.items) }), by = useMemo(() => new Map(live.data?.map((t) => [t.truckId, t])), [live.data]);
  const scope = { q, providerId, truckId };
  const going = usePaged<Trip>('/trips', { ...scope, status: 'EN_CURSO' }, { refetchMs: 15_000 }), planned = usePaged<Trip>('/trips', { status: 'PROGRAMADO', providerId, truckId }, { refetchMs: 60_000 });
  const done = usePaged<Trip>('/trips', { ...scope, from, to, status: status || DONE }, { refetchMs: 60_000 });
  // El próximo viaje programado de cada camión.
  const next = useMemo(() => { const m = new Map<string, Trip>(); for (const t of planned.rows ?? []) { const x = m.get(t.truckId); if (!x || (t.scheduledFor ?? '') < (x.scheduledFor ?? '')) m.set(t.truckId, t); } return m; }, [planned.rows]);
  const idle = useMemo(() => live.data?.filter((t) => !t.tripId && (!providerId || t.providerId === providerId) && (!truckId || t.truckId === truckId) && has(q, t.plate, t.driverName, t.providerName)).sort((a, b) => Number(next.has(b.truckId)) - Number(next.has(a.truckId)) || a.plate.localeCompare(b.plate)), [live.data, providerId, truckId, q, next]);
  const n = (rows: unknown[] | undefined, more = false) => (rows ? `${rows.length}${more ? '+' : ''}` : '');
  return (
    <Page title="Viajes" right={starts && <Link to="/?iniciar=1" className={buttonClass('primary')}><Play size={15} fill="currentColor" aria-hidden />Iniciar viaje</Link>}>
      <FilterBar f={f} placeholder="Viaje, chapa, conductor o proveedor">
        <Pick label="Proveedor" all="Todos los proveedores" icon={Building2} value={providerId} options={providers} onChange={(v) => f.set({ proveedor: v, camion: '' })} />
        <Pick label="Camión" all="Todos los camiones" icon={TruckIcon} value={truckId} options={trucks} onChange={(v) => f.set({ camion: v })} />
        <Pick label="Finalizados" all="Todos los finalizados" icon={FileText} value={status} options={DONE_OPTIONS} onChange={(v) => f.set({ estado: v })} />
        <PickPeriod f={f} initial="todo" />
      </FilterBar>
      {!!sheet.error && <ErrorState compact error={sheet.error} />}
      <div className="-mx-1 flex min-h-0 flex-1 gap-3 overflow-x-auto px-1 pb-1">
        {seesLive && <Column title="Inactivos" color={COLOR.INACTIVO} count={n(idle)} error={live.data ? null : live.error} retry={live.refetch} loading={!idle} empty="Ninguno">
          {(idle ?? []).map((t) => { const plan = next.get(t.truckId); return <Tile key={t.truckId} {...(plan ? { to: `/viajes/${plan.id}` } : {})} label={plan ? `Viaje programado ${plan.code}` : t.plate} plate={t.plate} tint={COLOR.INACTIVO} glyph={<TruckGlyph size={sizeOf(t)} color={COLOR.INACTIVO} />} who={[t.driverName, t.providerName].filter(Boolean).join(' · ')} path={plan && (plan.originName || plan.destinationName) && <Path t={plan} />}
            main={plan ? `${dateTime(plan.scheduledFor).slice(0, 5)} · ${dateTime(plan.scheduledFor).slice(11)}` : <span className="text-body font-medium text-ink-600">Disponible</span>} sub={plan?.scheduledFor && (Date.parse(plan.scheduledFor) > now ? `Sale en ${duration(Math.ceil((Date.parse(plan.scheduledFor) - now) / 60_000) * 60)}` : 'Sin iniciar')} action={starts && <Link to={`/?camion=${t.truckId}&iniciar=1`} aria-label={`Iniciar viaje con ${t.plate}`} className={buttonClass('primary', true)}><Play size={12} fill="currentColor" aria-hidden />Iniciar</Link>} />; })}
        </Column>}
        <Column title="En curso" color={COLOR.EN_CURSO} count={n(going.rows, going.hasMore)} error={going.rows ? null : going.error} retry={going.retry} loading={!going.rows} empty="Ninguno">
          {(going.rows ?? []).map((t) => { const l = by.get(t.truckId), s = l?.tripId === t.id ? truckStatus(l) : null, tint = s ? TRUCK_STATUS[s].color : COLOR.EN_CURSO; return <Tile key={t.id} to={`/viajes/${t.id}`} label={`Viaje ${t.code}`} plate={t.plate} tint={tint} glyph={<TruckGlyph {...(l ? { size: sizeOf(l) } : {})} color={tint} />} state={s && l && <Live t={l} now={now} />} who={`${t.driverName} · ${t.providerName}`} path={<Path t={t} />}
            main={km(l?.tripId === t.id ? l.distanceM : t.gpsM)} sub={<>{t.startedAt && duration((now - Date.parse(t.startedAt)) / 1000)}</>} action={seesLive && <>{seesLive && <Button small icon={<RouteIcon size={14} aria-hidden />} onClick={() => setDetail(t)}>Ver detalles</Button>}<Link to={`/?camion=${t.truckId}`} aria-label={`Ver ${t.plate} en vivo`} className={buttonClass('danger', true)}><Radio size={14} aria-hidden className="motion-safe:animate-pulse" />En vivo</Link></>} />; })}
        </Column>
        <Column title={status === 'ANULADO' ? 'Anulados' : 'Finalizados'} color={status === 'ANULADO' ? COLOR.ANULADO : COLOR.FINALIZADO} count={n(done.rows, done.hasMore)} error={done.rows ? null : done.error} retry={done.retry} loading={!done.rows} empty="Ninguno">
          {[...(done.rows ?? []).map((t) => { const state = t.status === 'ANULADO' ? 'ANULADO' as const : 'FINALIZADO' as const; return <Tile key={t.id} to={`/viajes/${t.id}`} label={`Viaje ${t.code}`} plate={t.plate} tint={COLOR[state]} glyph={<TruckGlyph color={COLOR[state]} />} state={t.status === 'EN_REVISION' && 'A revisar'} who={`${t.driverName} · ${t.providerName}`} path={<Path t={t} />}
            main={km(t.recognizedM ?? t.gpsM)} sub={<>{t.finishedAt && <span title={dateTime(t.finishedAt)}>{ago(t.finishedAt, now)}</span>}</>} action={state === 'FINALIZADO' && <>{seesLive && <Button small icon={<RouteIcon size={14} aria-hidden />} onClick={() => setDetail(t)}>Ver detalles</Button>}<Button small kind="primary" aria-label={`Reporte PDF del viaje ${t.code}`} icon={<FileText size={14} aria-hidden />} busy={sheet.busy === t.id} disabled={!!sheet.busy} onClick={() => { void sheet.run(t); }}>Reporte PDF</Button></>} />; }),
            ...(done.hasMore ? [<li key="mas" className="py-1 text-center"><Button small busy={done.loadingMore} onClick={() => { void done.loadMore(); }}>Ver más</Button></li>] : [])]}
        </Column>
      </div>
      {detail && <TripCities trip={detail} truck={by.get(detail.truckId) ?? null} onClose={() => setDetail(null)} />}
    </Page>
  );
}
