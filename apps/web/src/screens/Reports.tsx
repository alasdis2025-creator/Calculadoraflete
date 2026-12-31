import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Building2, CalendarDays, Check, FileCheck, FileText, Route as RouteIcon, Truck as TruckIcon, X } from 'lucide-react';
import { nameOf, fullName, under, named } from '../lib/fleet.ts';
import { date, dateTime, int, km, money, NO_DATA, time } from '../lib/format.ts';
import { useCatalog, useOptions } from '../lib/queries.ts';
import { amounts, sumOf } from '../lib/report.ts';
import { api, useMe } from '../lib/session.tsx';
import type { LiveTruck, TripReport, TripReportRow } from '../lib/types.ts';
import { Badge, Button, Dot, Empty, ErrorState, Loading, Page, useMedia, Val, Views } from '../ui/kit.tsx';
import { DateRange, FilterBar, Pick, PickPeriod, PickRow, useFilters } from '../ui/FilterBar.tsx';
import { DataTable, type Column } from '../ui/table.tsx';
import { Daily } from './Daily.tsx';
import { MakeReport } from './ReportMake.tsx';
import { ReportsMade } from './ReportsMade.tsx';

const Two = ({ top, under }: { top: string; under: string }) => <span title={`${top} · ${under}`}><b className="block truncate font-semibold">{top}</b><span className="block truncate text-meta text-ink-500">{under}</span></span>;

/** Elegir un viaje, o todos con la de arriba. */
function Box({ label, on, some = false, onChange }: { label: string; on: boolean; some?: boolean; onChange: (v: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = some && !on; }, [some, on]);
  return <label className="-m-2 inline-grid h-10 w-10 cursor-pointer place-items-center rounded-xl transition-colors hover:bg-brand-50"><input ref={ref} type="checkbox" aria-label={label} checked={on} onChange={(e) => onChange(e.target.checked)} className="h-[18px] w-[18px] cursor-pointer accent-brand-600" /></label>;
}
const REPORTED = [{ value: 'no', label: 'Sin reporte', icon: <Dot tone="amber" /> }, { value: 'si', label: 'Con reporte', icon: <Dot tone="green" /> }];
const State = ({ t }: { t: TripReportRow }) => (t.report ? <Badge tone="green"><Check size={12} strokeWidth={3} aria-hidden className="mr-1 inline" />Con reporte</Badge> : <Badge tone="amber" dot>Sin reporte</Badge>);

/** Tres vistas: los viajes para sacar reporte, los reportes ya hechos y el día. */
export function Reports() {
  const [params, setParams] = useSearchParams(), ver = params.get('ver'), view = ver === 'dia' || ver === 'hechos' ? ver : 'viajes', [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <Page title="Reportes" right={<div ref={setSlot} className="contents" />}
      center={<Views label="Mostrar" value={view} onChange={(v) => setParams(v === 'viajes' ? {} : { ver: v }, { replace: true })} options={[{ value: 'viajes', label: 'Viajes', icon: RouteIcon }, { value: 'hechos', label: 'Hechos', icon: FileCheck }, { value: 'dia', label: 'Día', icon: CalendarDays }]} />}>
      {view === 'dia' ? <Daily /> : view === 'hechos' ? <ReportsMade /> : <TripList slot={slot} />}
    </Page>
  );
}

/** Viajes finalizados, con sus km confirmados: el proveedor ve los de su flota; la oficina, los de todas. */
function TripList({ slot }: { /** Lugar del encabezado para su botón. */ slot: HTMLElement | null }) {
  const me = useMe(), navigate = useNavigate(), office = me.can('trips.view'), f = useFilters('mes'), [params, setParams] = useSearchParams(), [picked, setPicked] = useState<ReadonlySet<string>>(new Set()), [making, setMaking] = useState<string[] | null>(null);
  const { q: word, from, to, providerId, truckId, status } = f.values, reported = status === 'si' || status === 'no' ? status : '', filters = { q: word, from, to, providerId, truckId, reported };
  const q = useQuery({ queryKey: ['/trips', 'reporte', filters], placeholderData: keepPreviousData, queryFn: ({ signal }) => api.get<TripReport>('/reports/trips', filters, signal) }), r = q.data;
  const providers = useOptions(useCatalog('providers', office).data, (p) => p.legalName), catalog = useCatalog('trucks', office).data;
  // El proveedor no entra a los maestros: sus camiones salen del mapa.
  const own = useQuery({ queryKey: ['live', 'flota'], enabled: !office, queryFn: ({ signal }) => api.get<{ items: LiveTruck[] }>('/live', undefined, signal).then((x) => x.items) }).data;
  const trucks = useMemo(() => (office ? (catalog ?? []).filter((t) => !providerId || t.providerId === providerId).map((t) => ({ value: t.id, label: fullName(named(t)) })) : (own ?? []).map((t) => ({ value: t.truckId, label: fullName(t) }))), [office, catalog, own, providerId]);
  // Se elige de lo que está a la vista: lo que un filtro saca de la lista no va al reporte.
  const items = r?.items ?? [], chosen = items.filter((t) => picked.has(t.id)), every = items.length > 0 && chosen.length === items.length, make = items.filter((t) => making?.includes(t.id));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n; }), pickAll = (v: boolean) => setPicked(new Set(v ? items.map((t) => t.id) : []));
  const see = (id: string) => setParams({ ver: 'hechos', reporte: id });
  /** Sin reporte, sacarlo; con reporte, verlo. */
  const act = (t: TripReportRow) => (t.report
    ? <Button small kind="soft" className="w-[108px] tabular-nums" aria-label={`Ver ${t.report.code}`} title={`${dateTime(t.report.at)} · ${t.report.byName}`} onClick={(e) => { e.stopPropagation(); see(t.report!.id); }}>{t.report.code}</Button>
    : <Button small kind="primary" className="w-[108px]" aria-label={`Sacar reporte del viaje ${t.code}`} icon={<FileText size={14} aria-hidden />} onClick={(e) => { e.stopPropagation(); setMaking([t.id]); }}>Reporte</Button>);
  // Si todos son estimados lo dice el título, y no cada fila.
  const guess = items.some((t) => t.price) && items.every((t) => !t.price?.final);
  const columns = useMemo((): Column<TripReportRow>[] => [
    { key: 'pick', head: <Box label="Elegir todos" on={every} some={chosen.length > 0} onChange={pickAll} />, w: '24px', cell: (t) => <Box label={`Elegir ${t.code}`} on={picked.has(t.id)} onChange={() => toggle(t.id)} /> },
    { key: 'plate', head: 'Camión', w: 'minmax(150px,1.3fr)', cell: (t) => <Two top={nameOf(t)} under={under(t, t.driverName)} /> },
    ...(office ? [{ key: 'provider', head: 'Proveedor', w: 'minmax(130px,1.1fr)', cell: (t: TripReportRow) => <span className="block truncate">{t.providerName}</span> }] : []),
    { key: 'path', head: 'Destino', w: 'minmax(150px,1.6fr)', cell: (t) => <span title={t.destinationName ?? undefined}><Val>{t.destinationName}</Val></span> },
    { key: 'start', head: 'Salida', w: '92px', cell: (t) => (t.startedAt ? <Two top={date(t.startedAt)} under={time(t.startedAt)} /> : <Val>{null}</Val>) },
    { key: 'km', head: 'Km', w: '90px', right: true, cell: (t) => (t.recognizedM === null ? <span title="GPS, sin confirmar" className="text-ink-500">{km(t.gpsM)}</span> : <Val strong>{km(t.recognizedM)}</Val>) },
    ...(r?.prices === false ? [] : [
      { key: 'total', head: guess ? 'Total estimado' : 'Total', w: '118px', right: true, cell: (t: TripReportRow) => (t.price ? <span title={t.price.final ? undefined : 'Estimado'}><b className="block font-semibold tabular-nums">{money(t.price.totalMinor, t.price.currency)}</b>{!t.price.final && !guess && <span className="block text-caption text-ink-500">Estimado</span>}</span> : <span className="text-meta text-ink-500">{t.note ?? NO_DATA}</span>) },
    ]),
    { key: 'state', head: <span className="pl-5">Estado</span>, w: '140px', cell: (t) => <span className="block pl-5"><State t={t} /></span> },
    { key: 'pdf', head: '', w: '108px', right: true, cell: act },
  ], [office, r, picked]); // eslint-disable-line react-hooks/exhaustive-deps
  const phone = useMedia('(max-width: 767px)'), none = <Empty icon={<FileText size={20} />} title={r?.review ? `${int(r.review)} a revisar` : 'Sin viajes finalizados'}>{f.count > 0 && <Button small onClick={f.clear}>Limpiar filtros</Button>}</Empty>;
  const sum = sumOf(chosen), n = chosen.length || items.length;
  const foot = r && (chosen.length ? { trips: chosen.length, distanceM: sum.distanceM, amount: amounts(sum.amountMinor) } : { trips: r.totals.trips, distanceM: r.totals.distanceM, amount: amounts(r.totals.amountMinor) }), noun = foot && (chosen.length ? (foot.trips === 1 ? 'elegido' : 'elegidos') : foot.trips === 1 ? 'viaje' : 'viajes');
  const unpick = chosen.length > 0 && <Button small kind="ghost" icon={<X size={14} aria-hidden />} onClick={() => pickAll(false)}>Quitar</Button>;
  return <>
      {slot && createPortal(<Button kind="primary" icon={<FileText size={16} aria-hidden />} disabled={!items.length} onClick={() => setMaking((chosen.length ? chosen : items).map((t) => t.id))}>{items.length ? `Sacar reporte · ${int(n)}` : 'Sacar reporte'}</Button>, slot)}
      <FilterBar f={f} placeholder={office ? 'Viaje, chapa, conductor o proveedor' : 'Viaje, chapa o conductor'} below={<><PickRow label="Reporte" all="Todos" value={reported} options={REPORTED} onChange={(v) => f.set({ estado: v })} /><DateRange f={f} /></>}>
        {office && <Pick label="Proveedor" all="Toda la flota" icon={Building2} value={providerId} options={providers} onChange={(v) => f.set({ proveedor: v, camion: '' })} />}
        <Pick label="Camión" all="Todos los camiones" icon={TruckIcon} value={truckId} options={trucks} onChange={(v) => f.set({ camion: v })} />
        <PickPeriod f={f} initial="mes" />
      </FilterBar>
      {phone ? <>
        <ul aria-label="Viajes finalizados" className="-mx-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-1 pb-1">
          {q.error && !r ? <li><ErrorState error={q.error} retry={q.refetch} /></li> : !r ? <li><Loading /></li> : !r.items.length ? <li>{none}</li> : r.items.map((t) => (
            <li key={t.id} className="rounded-2xl bg-white p-4 shadow-e1 transition-shadow has-checked:ring-2 has-checked:ring-inset has-checked:ring-brand-500">
              <div className="flex items-center gap-3"><Box label={`Elegir ${t.code}`} on={picked.has(t.id)} onChange={() => toggle(t.id)} /><b className="min-w-0 flex-1 truncate text-sm font-semibold text-ink-900">{nameOf(t)}</b><State t={t} /></div>
              <p className="truncate text-meta text-ink-500">{under(t, t.driverName, office && t.providerName)}</p>
              <p className="mt-1 flex justify-between gap-3 text-body text-ink-800"><span className="truncate">{t.destinationName ?? NO_DATA}</span><span className="shrink-0 text-meta tabular-nums text-ink-500">{dateTime(t.startedAt)}</span></p>
              <div className="mt-3 flex items-end justify-between gap-3"><span className="flex min-w-0 flex-wrap items-baseline gap-x-4"><b className="text-[17px] font-medium tabular-nums text-ink-900">{km(t.recognizedM ?? t.gpsM)}</b>{r.prices && <span className="text-body tabular-nums text-ink-700">{t.price ? `${money(t.price.totalMinor, t.price.currency)}${t.price.final ? '' : ' est.'}` : t.note}</span>}</span>
                {act(t)}</div>
            </li>))}
        </ul>
        {r && foot && items.length > 0 && <div className="flex min-h-10 shrink-0 items-center justify-between gap-3 text-body font-semibold tabular-nums text-ink-900"><span>{int(foot.trips)} {noun} · {km(foot.distanceM)}{r.review > 0 && !chosen.length && <span className="font-normal text-ink-500"> · {int(r.review)} a revisar</span>}{r.prices && foot.amount && <span className="block">{foot.amount}</span>}</span>{unpick || <Button small kind="ghost" onClick={() => pickAll(true)}>Elegir todos</Button>}</div>}
      </> : <DataTable label="Viajes finalizados" rows={r?.items} columns={columns} rowKey={(t) => t.id} on={(t) => picked.has(t.id)} rowHeight={62} minHeight={240} error={q.error} retry={q.refetch} onRow={(t) => { if (office) void navigate(`/viajes/${t.id}`); else toggle(t.id); }}
        empty={none}
        foot={r && r.items.length > 0 && <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-1 text-body text-ink-600">{(r.more || r.review > 0) && <span className="mr-auto">{r.more ? <span className="text-amber-900">Hay más viajes: acortá las fechas</span> : <span title="Terminaron, pero falta confirmar sus km" className="text-ink-500">{int(r.review)} a revisar</span>}</span>}{unpick}<span><b className="font-semibold tabular-nums text-ink-900">{int(foot!.trips)}</b> {noun}</span><b className="font-semibold tabular-nums text-ink-900">{km(foot!.distanceM)}</b>{r.prices && foot!.amount && <b className="text-[15px] font-semibold tabular-nums text-ink-900">{foot!.amount}</b>}</div>} />}
      {making && make.length > 0 && r && <MakeReport rows={make} from={making.length > 1 ? from : ''} to={making.length > 1 ? to : ''} prices={r.prices} onClose={() => setMaking(null)} onDone={() => setPicked(new Set())} />}
  </>;
}
