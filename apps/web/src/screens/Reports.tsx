import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Building2, CalendarDays, Check, FileCheck, FileText, MapPin, Minus, Route as RouteIcon, Truck as TruckIcon, X } from 'lucide-react';
import { nameOf, fullName, named, sizeOf, under } from '../lib/fleet.ts';
import { date, dateTime, int, km, money, NO_DATA, time } from '../lib/format.ts';
import { useCatalog, useOptions } from '../lib/queries.ts';
import { amounts, sumOf } from '../lib/report.ts';
import { api, useMe } from '../lib/session.tsx';
import type { LiveTruck, TripReport, TripReportRow } from '../lib/types.ts';
import { Button, Chip, Dot, Empty, ErrorState, Loading, Page, useMedia, Val, Views } from '../ui/kit.tsx';
import { DateRange, FilterBar, Pick, PickPeriod, PickRow, useFilters } from '../ui/FilterBar.tsx';
import { Appear } from '../ui/motion.tsx';
import { DataTable, type Column } from '../ui/table.tsx';
import { TruckGlyph } from '../ui/TruckGlyph.tsx';
import type { TruckSize } from '../map/types.ts';
import { Daily } from './Daily.tsx';
import { MakeReport } from './ReportMake.tsx';
import { ReportsMade } from './ReportsMade.tsx';

const Two = ({ top, under }: { top: string; under: string }) => <span title={`${top} · ${under}`}><b className="block truncate font-semibold">{top}</b><span className="block truncate text-meta text-ink-500">{under}</span></span>;

/** Elegir un viaje, o todos con la de arriba. */
function Box({ label, on, some = false, onChange }: { label: string; on: boolean; some?: boolean; onChange: (v: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = some && !on; }, [some, on]);
  return <label className="-m-2 inline-grid h-10 w-10 cursor-pointer place-items-center rounded-xl transition-colors hover:bg-brand-50"><input ref={ref} type="checkbox" aria-label={label} checked={on} onChange={(e) => onChange(e.target.checked)} className="casilla" /></label>;
}
const REPORTED = [{ value: 'no', label: 'Sin reporte', icon: <Dot tone="amber" /> }, { value: 'si', label: 'Con reporte', icon: <Dot tone="green" /> }];
const State = ({ t }: { t: TripReportRow }) => (t.report ? <Chip tone="green" icon={Check}>Con reporte</Chip> : <Chip tone="amber" icon={Minus}>Sin reporte</Chip>);

/** Tres vistas: los viajes para sacar reporte, los reportes ya hechos y el día. */
export function Reports() {
  const [params, setParams] = useSearchParams(), ver = params.get('ver'), view = ver === 'dia' || ver === 'hechos' ? ver : 'viajes';
  return (
    <Page title="Reportes"
      center={<Views label="Mostrar" value={view} onChange={(v) => setParams(v === 'viajes' ? {} : { ver: v }, { replace: true })} options={[{ value: 'viajes', label: 'Viajes', icon: RouteIcon }, { value: 'hechos', label: 'Hechos', icon: FileCheck }, { value: 'dia', label: 'Día', icon: CalendarDays }]} />}>
      {view === 'dia' ? <Daily /> : view === 'hechos' ? <ReportsMade /> : <TripList />}
    </Page>
  );
}

/** Viajes finalizados, con sus km confirmados: el proveedor ve los de su flota; la oficina, los de todas. */
function TripList() {
  const me = useMe(), navigate = useNavigate(), office = me.can('trips.view'), f = useFilters('mes'), [params, setParams] = useSearchParams(), [picked, setPicked] = useState<ReadonlySet<string>>(new Set()), [making, setMaking] = useState<string[] | null>(null);
  const { q: word, from, to, providerId, truckId, status } = f.values, reported = status === 'si' || status === 'no' ? status : '', filters = { q: word, from, to, providerId, truckId, reported };
  const q = useQuery({ queryKey: ['/trips', 'reporte', filters], placeholderData: keepPreviousData, queryFn: ({ signal }) => api.get<TripReport>('/reports/trips', filters, signal) }), r = q.data;
  const providers = useOptions(useCatalog('providers', office).data, (p) => p.legalName), catalog = useCatalog('trucks', office).data;
  // El proveedor no entra a los maestros: sus camiones salen del mapa.
  const own = useQuery({ queryKey: ['live', 'flota'], enabled: !office, queryFn: ({ signal }) => api.get<{ items: LiveTruck[] }>('/live', undefined, signal).then((x) => x.items) }).data;
  const trucks = useMemo(() => (office ? (catalog ?? []).filter((t) => !providerId || t.providerId === providerId).map((t) => ({ value: t.id, label: fullName(named(t)) })) : (own ?? []).map((t) => ({ value: t.truckId, label: fullName(t) }))), [office, catalog, own, providerId]);
  const sizes = useMemo(() => new Map<string, TruckSize>(office ? (catalog ?? []).map((t) => [t.id, sizeOf(t)]) : (own ?? []).map((t) => [t.truckId, sizeOf(t)])), [office, catalog, own]);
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
    { key: 'plate', head: 'Camión', w: 'minmax(206px,1.5fr)', cell: (t) => <span className="flex items-center gap-3"><span aria-hidden className="grid h-10 w-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><TruckGlyph size={sizes.get(t.truckId) ?? 'GRANDE'} color="currentColor" height={17} /></span><span className="min-w-0"><Two top={nameOf(t)} under={under(t, t.driverName)} /></span></span> },
    ...(office ? [{ key: 'provider', head: 'Proveedor', w: 'minmax(130px,1.1fr)', cell: (t: TripReportRow) => <span className="block truncate">{t.providerName}</span> }] : []),
    { key: 'path', head: 'Destino', w: 'minmax(150px,1.6fr)', cell: (t) => (t.destinationName ? <span title={t.destinationName} className="flex items-center gap-2"><MapPin size={15} aria-hidden className="shrink-0 text-brand-500" /><span className="truncate">{t.destinationName}</span></span> : <Val>{null}</Val>) },
    { key: 'start', head: 'Salida', w: '92px', cell: (t) => (t.startedAt ? <Two top={date(t.startedAt)} under={time(t.startedAt)} /> : <Val>{null}</Val>) },
    { key: 'km', head: 'Km', w: '90px', right: true, cell: (t) => (t.recognizedM === null ? <span title="GPS, sin confirmar" className="text-ink-500">{km(t.gpsM)}</span> : <Val strong>{km(t.recognizedM)}</Val>) },
    ...(r?.prices === false ? [] : [
      { key: 'total', head: guess ? 'Total estimado' : 'Total', w: '118px', right: true, cell: (t: TripReportRow) => (t.price ? <span title={t.price.final ? undefined : 'Estimado'}><b className="block font-semibold tabular-nums">{money(t.price.totalMinor, t.price.currency)}</b>{!t.price.final && !guess && <span className="block text-caption text-ink-500">Estimado</span>}</span> : <span className="text-meta text-ink-500">{t.note ?? NO_DATA}</span>) },
    ]),
    { key: 'state', head: <span className="pl-5">Estado</span>, w: '148px', cell: (t) => <span className="block pl-5"><State t={t} /></span> },
    { key: 'pdf', head: '', w: '108px', right: true, cell: act },
  ], [office, r, picked, sizes]); // eslint-disable-line react-hooks/exhaustive-deps
  const phone = useMedia('(max-width: 767px)'), none = <Empty icon={<FileText size={20} />} title={r?.review ? `${int(r.review)} a revisar` : 'Sin viajes finalizados'}>{f.count > 0 && <Button small onClick={f.clear}>Limpiar filtros</Button>}</Empty>;
  const sum = sumOf(chosen), n = chosen.length || items.length;
  const foot = r && (chosen.length ? { trips: chosen.length, distanceM: sum.distanceM, amount: amounts(sum.amountMinor) } : { trips: r.totals.trips, distanceM: r.totals.distanceM, amount: amounts(r.totals.amountMinor) }), noun = foot && (chosen.length ? (foot.trips === 1 ? 'elegido' : 'elegidos') : foot.trips === 1 ? 'viaje' : 'viajes');
  const unpick = chosen.length > 0 && <Button small kind="ghost" icon={<X size={14} aria-hidden />} onClick={() => pickAll(false)}>Quitar</Button>;
  return <>
      <FilterBar f={f} placeholder={office ? 'Viaje, chapa, conductor o proveedor' : 'Viaje, chapa o conductor'} below={<><PickRow label="Reporte" all="Todos" value={reported} options={REPORTED} onChange={(v) => f.set({ estado: v })} /><DateRange f={f} /></>}>
        {office && <Pick label="Proveedor" all="Toda la flota" icon={Building2} value={providerId} options={providers} onChange={(v) => f.set({ proveedor: v, camion: '' })} />}
        <Pick label="Camión" all="Todos los camiones" icon={TruckIcon} value={truckId} options={trucks} onChange={(v) => f.set({ camion: v })} />
        <PickPeriod f={f} initial="mes" />
      </FilterBar>
      {items.length > 0 && <Appear from={{ y: 10, scale: 0.96 }} className="flex shrink-0 justify-center">
        <button type="button" onClick={() => setMaking((chosen.length ? chosen : items).map((t) => t.id))} className="group flex h-14 items-center gap-3.5 rounded-full bg-linear-to-b from-brand-500 to-brand-700 pl-2 pr-6 text-white shadow-pill transition-[scale,filter] duration-200 hover:scale-[1.02] hover:brightness-110 active:scale-[.97] max-md:w-full">
          <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/15 transition-transform duration-300 group-hover:-rotate-6"><FileText size={19} /></span>
          <span className="text-[19px] font-light tracking-[-.01em]">Sacar reporte</span>
          <span className="border-l border-white/25 pl-3.5 text-body font-semibold tabular-nums text-white/90 max-md:ml-auto max-md:border-0">{int(n)} {chosen.length ? (n === 1 ? 'elegido' : 'elegidos') : n === 1 ? 'viaje' : 'viajes'}</span>
        </button></Appear>}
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
      </> : <DataTable label="Viajes finalizados" rows={r?.items} columns={columns} rowKey={(t) => t.id} on={(t) => picked.has(t.id)} rowHeight={68} fit error={q.error} retry={q.refetch} onRow={(t) => { if (office) void navigate(`/viajes/${t.id}`); else toggle(t.id); }}
        empty={none}
        foot={r && r.items.length > 0 && <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-1 text-body text-ink-600">{(r.more || r.review > 0) && <span className="mr-auto">{r.more ? <span className="text-amber-900">Hay más viajes: acortá las fechas</span> : <span title="Terminaron, pero falta confirmar sus km" className="text-ink-500">{int(r.review)} a revisar</span>}</span>}{unpick}<span><b className="font-semibold tabular-nums text-ink-900">{int(foot!.trips)}</b> {noun}</span><b className="font-semibold tabular-nums text-ink-900">{km(foot!.distanceM)}</b>{r.prices && foot!.amount && <b className="text-[15px] font-semibold tabular-nums text-ink-900">{foot!.amount}</b>}</div>} />}
      {making && make.length > 0 && r && <MakeReport rows={make} from={making.length > 1 ? from : ''} to={making.length > 1 ? to : ''} prices={r.prices} onClose={() => setMaking(null)} onDone={() => setPicked(new Set())} />}
  </>;
}
