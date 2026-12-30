import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Building2, CalendarDays, FileText, Route as RouteIcon, Truck as TruckIcon } from 'lucide-react';
import { nameOf, fullName, under, named } from '../lib/fleet.ts';
import { dateTime, duration, int, km, money, NO_DATA, price } from '../lib/format.ts';
import { useCatalog, useOptions } from '../lib/queries.ts';
import { useTripSheet } from '../lib/report.ts';
import { api, useMe } from '../lib/session.tsx';
import type { LiveTruck, TripReport, TripReportRow } from '../lib/types.ts';
import { Button, Empty, ErrorState, Loading, Page, useMedia, Val, Views } from '../ui/kit.tsx';
import { FilterBar, Pick, PickPeriod, useFilters } from '../ui/FilterBar.tsx';
import { DataTable, type Column } from '../ui/table.tsx';
import { Daily } from './Daily.tsx';

const Two = ({ top, under }: { top: string; under: string }) => <span title={`${top} · ${under}`}><b className="block truncate font-semibold">{top}</b><span className="block truncate text-meta text-ink-500">{under}</span></span>;

/** Dos vistas: la lista de viajes con sus PDF y el día. */
export function Reports() {
  const [params, setParams] = useSearchParams(), day = params.get('ver') === 'dia', [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <Page title="Reportes" right={<div ref={setSlot} className="contents" />}
      center={<Views label="Mostrar" value={day ? 'dia' : 'viajes'} onChange={(v) => setParams(v === 'dia' ? { ver: v } : {}, { replace: true })} options={[{ value: 'viajes', label: 'Viajes', icon: RouteIcon }, { value: 'dia', label: 'Día', icon: CalendarDays }]} />}>
      {day ? <Daily /> : <TripList slot={slot} />}
    </Page>
  );
}

/** Viajes finalizados, con sus km confirmados: el proveedor ve los de su flota; la oficina, los de todas. */
function TripList({ slot }: { /** Lugar del encabezado para su botón. */ slot: HTMLElement | null }) {
  const me = useMe(), navigate = useNavigate(), office = me.can('trips.view'), f = useFilters('mes'), sheet = useTripSheet(), [printing, setPrinting] = useState(false), [failed, setFailed] = useState<unknown>(null);
  const { q: word, from, to, providerId, truckId } = f.values, filters = { q: word, from, to, providerId, truckId };
  const q = useQuery({ queryKey: ['/trips', 'reporte', filters], placeholderData: keepPreviousData, queryFn: ({ signal }) => api.get<TripReport>('/reports/trips', filters, signal) }), r = q.data;
  const providers = useOptions(useCatalog('providers', office).data, (p) => p.legalName), catalog = useCatalog('trucks', office).data;
  // El proveedor no entra a los maestros: sus camiones salen del mapa.
  const own = useQuery({ queryKey: ['live', 'flota'], enabled: !office, queryFn: ({ signal }) => api.get<{ items: LiveTruck[] }>('/live', undefined, signal).then((x) => x.items) }).data;
  const trucks = useMemo(() => (office ? (catalog ?? []).filter((t) => !providerId || t.providerId === providerId).map((t) => ({ value: t.id, label: fullName(named(t)) })) : (own ?? []).map((t) => ({ value: t.truckId, label: fullName(t) }))), [office, catalog, own, providerId]);
  const print = async () => { setPrinting(true); setFailed(null); try { const p = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)); await api.download(`/reports/trips.pdf?${p}`, 'Reporte.pdf'); } catch (e) { setFailed(e); } finally { setPrinting(false); } };
  const columns = useMemo((): Column<TripReportRow>[] => [
    { key: 'plate', head: 'Camión', w: 'minmax(170px,1.3fr)', cell: (t) => <Two top={nameOf(t)} under={under(t, t.driverName)} /> },
    ...(office ? [{ key: 'provider', head: 'Proveedor', w: 'minmax(130px,1.1fr)', cell: (t: TripReportRow) => <span className="block truncate">{t.providerName}</span> }] : []),
    { key: 'path', head: 'Recorrido', w: 'minmax(160px,1.5fr)', cell: (t) => <Two top={t.destinationName ?? NO_DATA} under={`Desde ${t.originName ?? NO_DATA}`} /> },
    { key: 'start', head: 'Salida', w: '136px', cell: (t) => <Val>{dateTime(t.startedAt)}</Val> },
    { key: 'time', head: 'Duración', w: '96px', right: true, cell: (t) => <Val>{duration(t.durationS)}</Val> },
    { key: 'km', head: 'Km', w: '96px', right: true, cell: (t) => (t.recognizedM === null ? <span title="GPS, sin confirmar" className="text-ink-500">{km(t.gpsM)}</span> : <Val strong>{km(t.recognizedM)}</Val>) },
    ...(r?.prices === false ? [] : [
      { key: 'rate', head: 'Por km', w: '92px', right: true, cell: (t: TripReportRow) => <Val>{t.price ? (t.price.fixedMinor ? 'Por viaje' : price(t.price.pricePerKm, t.price.currency)) : null}</Val> },
      { key: 'total', head: 'Total', w: '128px', right: true, cell: (t: TripReportRow) => (t.price ? <span title={t.price.final ? undefined : 'Estimado'}><b className="block font-semibold tabular-nums">{money(t.price.totalMinor, t.price.currency)}</b>{!t.price.final && <span className="block text-caption text-ink-500">Estimado</span>}</span> : <span className="text-meta text-ink-500">{t.note ?? NO_DATA}</span>) },
    ]),
    { key: 'pdf', head: '', w: '136px', right: true, cell: (t) => <Button small kind="primary" aria-label={`Reporte PDF del viaje ${t.code}`} icon={<FileText size={14} aria-hidden />} busy={sheet.busy === t.id} disabled={!!sheet.busy} onClick={(e) => { e.stopPropagation(); void sheet.run(t); }}>Reporte PDF</Button> },
  ], [office, r?.prices, sheet.busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const phone = useMedia('(max-width: 767px)'), none = <Empty icon={<FileText size={20} />} title={r?.review ? `${int(r.review)} a revisar` : 'Sin viajes finalizados'}>{f.count > 0 && <Button small onClick={f.clear}>Limpiar filtros</Button>}</Empty>;
  const error = failed ?? sheet.error, amounts = r && (['PYG', 'USD'] as const).filter((c) => r.totals.amountMinor[c] !== '0').map((c) => money(r.totals.amountMinor[c], c)).join(' + ');
  return <>
      {slot && createPortal(<Button kind="primary" icon={<FileText size={16} aria-hidden />} busy={printing} disabled={printing || !r?.items.length} onClick={() => { void print(); }}>PDF de la lista</Button>, slot)}
      <FilterBar f={f} placeholder={office ? 'Viaje, chapa, conductor o proveedor' : 'Viaje, chapa o conductor'}>
        {office && <Pick label="Proveedor" all="Toda la flota" icon={Building2} value={providerId} options={providers} onChange={(v) => f.set({ proveedor: v, camion: '' })} />}
        <Pick label="Camión" all="Todos los camiones" icon={TruckIcon} value={truckId} options={trucks} onChange={(v) => f.set({ camion: v })} />
        <PickPeriod f={f} initial="mes" />
      </FilterBar>
      {!!error && <ErrorState compact error={error} />}
      {phone ? <>
        <ul aria-label="Viajes finalizados" className="-mx-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-1 pb-1">
          {q.error && !r ? <li><ErrorState error={q.error} retry={q.refetch} /></li> : !r ? <li><Loading /></li> : !r.items.length ? <li>{none}</li> : r.items.map((t) => (
            <li key={t.id} className="rounded-2xl bg-white p-4 shadow-e1">
              <div className="flex items-baseline justify-between gap-3"><b className="min-w-0 truncate text-sm font-semibold text-ink-900">{nameOf(t)}</b><span className="shrink-0 text-meta tabular-nums text-ink-500">{dateTime(t.startedAt)}</span></div>
              <p className="truncate text-meta text-ink-500">{under(t, t.driverName, office && t.providerName)}</p>
              <p className="mt-1 truncate text-body text-ink-800">{t.destinationName ?? NO_DATA}</p>
              <div className="mt-3 flex items-end justify-between gap-3"><span className="flex min-w-0 flex-wrap items-baseline gap-x-4"><b className="text-[17px] font-medium tabular-nums text-ink-900">{km(t.recognizedM ?? t.gpsM)}</b>{r.prices && <span className="text-body tabular-nums text-ink-700">{t.price ? `${money(t.price.totalMinor, t.price.currency)}${t.price.final ? '' : ' est.'}` : t.note}</span>}</span>
                <Button small kind="primary" aria-label={`Reporte PDF del viaje ${t.code}`} icon={<FileText size={14} aria-hidden />} busy={sheet.busy === t.id} disabled={!!sheet.busy} onClick={() => { void sheet.run(t); }}>Reporte PDF</Button></div>
            </li>))}
        </ul>
        {r && r.items.length > 0 && <p className="flex shrink-0 justify-between gap-3 text-body font-semibold tabular-nums text-ink-900"><span>{int(r.totals.trips)} {r.totals.trips === 1 ? 'viaje' : 'viajes'} · {km(r.totals.distanceM)}{r.review > 0 && <span className="font-normal text-ink-500"> · {int(r.review)} a revisar</span>}</span>{r.prices && <span>{amounts}</span>}</p>}
      </> : <DataTable label="Viajes finalizados" rows={r?.items} columns={columns} rowKey={(t) => t.id} rowHeight={62} minHeight={240} error={q.error} retry={q.refetch} {...(office ? { onRow: (t: TripReportRow) => { void navigate(`/viajes/${t.id}`); } } : {})}
        empty={none}
        foot={r && r.items.length > 0 && <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-1 text-body text-ink-600">{(r.more || r.review > 0) && <span className="mr-auto">{r.more ? <span className="text-amber-900">Hay más viajes: acortá las fechas</span> : <span title="Terminaron, pero falta confirmar sus km" className="text-ink-500">{int(r.review)} a revisar</span>}</span>}<span><b className="font-semibold tabular-nums text-ink-900">{int(r.totals.trips)}</b> {r.totals.trips === 1 ? 'viaje' : 'viajes'}</span><b className="font-semibold tabular-nums text-ink-900">{km(r.totals.distanceM)}</b>{r.prices && amounts && <b className="text-[15px] font-semibold tabular-nums text-ink-900">{amounts}</b>}</div>} />}
  </>;
}
