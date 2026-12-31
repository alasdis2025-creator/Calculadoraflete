import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Building2, Download, FileCheck, Truck } from 'lucide-react';
import { nameOf } from '../lib/fleet.ts';
import { date, dateTime, int, km, NO_DATA } from '../lib/format.ts';
import { useCatalog, useOptions, usePaged } from '../lib/queries.ts';
import { amounts, FORMAT, span, useOpenMade } from '../lib/report.ts';
import { api, useMe } from '../lib/session.tsx';
import type { MadeReport, MadeReportDetail } from '../lib/types.ts';
import { Confirm, Dialog, DialogActions, DialogBody } from '../ui/dialog.tsx';
import { DateRange, FilterBar, Pick, PickPeriod, useFilters } from '../ui/FilterBar.tsx';
import { Badge, Button, cx, Empty, ErrorState, Loading, useMedia, Val } from '../ui/kit.tsx';
import { useCascade } from '../ui/motion.tsx';
import { DataTable, type Column } from '../ui/table.tsx';
import { ReportHead } from './ReportHead.tsx';

const trips = (n: number) => `${int(n)} ${n === 1 ? 'viaje' : 'viajes'}`;
const Repeated = ({ r }: { r: Pick<MadeReport, 'repeated' | 'trips'> }) => (r.repeated ? <span title={`${trips(r.repeated)} ya tenían reporte`}><Badge tone="amber">Repetido</Badge></span> : null);
const total = (r: MadeReport) => (r.amountMinor ? amounts(r.amountMinor) || NO_DATA : null);

/** Los reportes ya sacados: qué tenían, quién los sacó y cada descarga. */
export function ReportsMade() {
  const me = useMe(), office = me.can('trips.view'), f = useFilters('todo'), [params, setParams] = useSearchParams(), open = params.get('reporte'), phone = useMedia('(max-width: 767px)'), [again, setAgain] = useState<MadeReport | null>(null);
  const { q, providerId, from, to } = f.values, { rows, error, retry, hasMore, loadMore, loadingMore } = usePaged<MadeReport>('/reports/made', { q, providerId, from, to }, { refetchMs: 30_000 });
  const providers = useOptions(useCatalog('providers', office).data, (p) => p.legalName);
  const show = (id: string) => setParams((p) => { if (id) p.set('reporte', id); else p.delete('reporte'); return p; }, { replace: true });
  const get = (r: MadeReport) => <Button small aria-label={`Descargar ${r.code}`} icon={<Download size={14} aria-hidden />} disabled={!r.canOpen} title={r.canOpen ? undefined : 'Sin permiso'} onClick={(e) => { e.stopPropagation(); setAgain(r); }}>Descargar</Button>;
  const columns = useMemo((): Column<MadeReport>[] => [
    { key: 'code', head: 'Reporte', w: 'minmax(150px,1fr)', cell: (r) => <span className="flex items-center gap-2.5"><span><b className="block font-semibold tabular-nums text-ink-900">{r.code}</b><span className="block text-meta text-ink-500">{FORMAT[r.format]}</span></span><Repeated r={r} /></span> },
    ...(office ? [{ key: 'provider', head: 'Proveedor', w: 'minmax(140px,1.3fr)', cell: (r: MadeReport) => <span className="block truncate">{r.providerName ?? 'Varios'}</span> }] : []),
    { key: 'dates', head: 'Fechas', w: '190px', cell: (r) => <Val>{span(r.dateFrom, r.dateTo)}</Val> },
    { key: 'trips', head: 'Viajes', w: '70px', right: true, cell: (r) => int(r.trips) }, { key: 'km', head: 'Km', w: '100px', right: true, cell: (r) => <Val strong>{km(r.distanceM)}</Val> },
    ...(me.role === 'OPERADOR' ? [] : [{ key: 'total', head: 'Total', w: '126px', right: true, cell: (r: MadeReport) => <Val strong>{total(r)}</Val> }]),
    { key: 'made', head: 'Sacado por', w: 'minmax(150px,1.1fr)', cell: (r) => <span><span className="block truncate">{r.createdByName}</span><span className="block text-meta tabular-nums text-ink-500">{dateTime(r.createdAt)}</span></span> },
    { key: 'get', head: '', w: '124px', right: true, cell: get },
  ], [office, me.role]); // eslint-disable-line react-hooks/exhaustive-deps
  const none = <Empty icon={<FileCheck size={20} />} title={f.count ? 'Nada coincide' : 'Sin reportes hechos'}>{f.count > 0 && <Button small onClick={f.clear}>Limpiar filtros</Button>}</Empty>;
  return <>
    <FilterBar f={f} placeholder="Reporte, viaje, chapa o conductor">
      {office && <Pick label="Proveedor" all="Todos los proveedores" icon={Building2} value={providerId} options={providers} onChange={(v) => f.set({ proveedor: v })} />}
      <DateRange f={f} />
      <PickPeriod f={f} initial="todo" />
    </FilterBar>
    {phone ? <ul aria-label="Reportes hechos" className="-mx-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-1 pb-1">
      {error && !rows ? <li><ErrorState error={error} retry={retry} /></li> : !rows ? <li><Loading /></li> : !rows.length ? <li>{none}</li> : rows.map((r) => (
        <li key={r.id} className="relative rounded-2xl bg-white p-4 shadow-e1">
          <button type="button" aria-label={`Ver ${r.code}`} onClick={() => show(r.id)} className="absolute inset-0 rounded-2xl" />
          <div className="flex items-center justify-between gap-3"><b className="text-sm font-semibold tabular-nums text-ink-900">{r.code}</b><Repeated r={r} /></div>
          <p className="truncate text-meta tabular-nums text-ink-500">{span(r.dateFrom, r.dateTo)}{office && ` · ${r.providerName ?? 'Varios'}`}</p>
          <p className="mt-1.5 flex flex-wrap items-baseline gap-x-4 text-body tabular-nums text-ink-700"><b className="text-[17px] font-medium text-ink-900">{trips(r.trips)}</b><span>{km(r.distanceM)}</span>{total(r) && <span>{total(r)}</span>}</p>
          <div className="mt-3 flex items-end justify-between gap-3"><span className="min-w-0 truncate text-meta tabular-nums text-ink-500">{dateTime(r.createdAt)}<br />{r.createdByName}</span><span className="relative">{get(r)}</span></div>
        </li>))}
      {hasMore && <li className="flex justify-center"><Button busy={loadingMore} onClick={() => { void loadMore(); }}>Ver más</Button></li>}
    </ul> : <DataTable label="Reportes hechos" rows={rows} columns={columns} rowKey={(r) => r.id} rowHeight={62} minHeight={240} error={error} retry={retry} empty={none} onRow={(r) => show(r.id)} hasMore={hasMore} loadMore={loadMore} loadingMore={loadingMore} />}
    {open && <Made id={open} row={rows?.find((r) => r.id === open)} onClose={() => show('')} onGet={setAgain} />}
    {again && <GetAgain r={again} onClose={() => setAgain(null)} />}
  </>;
}
/** Descargar de nuevo también se confirma, y queda anotado. */
function GetAgain({ r, onClose }: { r: MadeReport; onClose: () => void }) {
  const me = useMe(), get = useOpenMade();
  return <Confirm title="Volver a descargar" submit="Descargar" onClose={onClose} onConfirm={() => get(r)} changes={[{ label: 'Reporte', to: r.code }, { label: 'Sacado', to: `${dateTime(r.createdAt)} · ${r.createdByName}` }, { label: 'Descargas', from: int(r.downloads), to: int(r.downloads + 1) }]}>{me.role === 'PROVEEDOR' && <p className="text-meta text-ink-500">Se avisa al administrador</p>}</Confirm>;
}
/** Qué tenía y qué pasó con él. `row`: lo que ya mostraba la lista, para abrir sin esperar. */
export function Made({ id, row, onClose, onGet }: { id: string; row?: MadeReport | undefined; onClose: () => void; onGet: (r: MadeReport) => void }) {
  const { data: r, error, refetch } = useQuery({ queryKey: ['/reports/made', id], queryFn: ({ signal }) => api.get<MadeReportDetail>(`/reports/made/${id}`, undefined, signal) }), head = r ?? row, body = useRef<HTMLDivElement>(null);
  useCascade(body, r?.id, { y: 10 });
  return (
    <Dialog title={head?.code ?? 'Reporte'} onClose={onClose} banner={head && <ReportHead who={head.providerName ?? 'Varios proveedores'} dates={span(head.dateFrom, head.dateTo)} count={head.trips} distanceM={head.distanceM} amountMinor={head.amountMinor} />}>
      <DialogBody>{!r ? (error ? <ErrorState error={error} retry={refetch} /> : <Loading rows={3} />) : <div ref={body} className="space-y-4">
        <ul aria-label="Viajes" className="-mx-1 max-h-[204px] overflow-y-auto px-1">{r.items.map((t) => (
          <li key={t.id} data-a className="flex items-center gap-3 border-b border-ink-100 py-2.5 last:border-0">
            <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><Truck size={17} strokeWidth={1.8} /></span>
            <span className="min-w-0 flex-1"><b className="block truncate text-body font-semibold text-ink-900">{nameOf(t)}</b><span className="block truncate text-meta tabular-nums text-ink-500">{[t.startedAt && date(t.startedAt).slice(0, 5), t.destinationName ?? t.driverName, t.before && `ya en ${t.before}`].filter(Boolean).join(' · ')}</span></span>
            <span className="shrink-0 text-body tabular-nums text-ink-700">{km(t.distanceM)}</span>
          </li>))}</ul>
        <ol aria-label="Historial" className="reporte-hilo max-h-[104px] overflow-y-auto rounded-xl bg-ink-50 px-3.5 py-2 text-meta">{[...r.history.map((h) => ({ id: h.id, at: h.at, who: h.byName, did: 'Descargado' })), { id: r.id, at: r.createdAt, who: r.createdByName, did: 'Sacado' }].map((h, i) => (
          <li key={h.id} data-a className="relative flex items-center gap-2.5 py-1"><i aria-hidden className={cx('relative h-2 w-2 shrink-0 rounded-full', i ? 'bg-ink-300' : 'bg-brand-500')} /><span className="min-w-0 flex-1 truncate text-ink-600">{h.did} · <b className="font-medium text-ink-900">{h.who}</b></span><time className="shrink-0 tabular-nums text-ink-500">{dateTime(h.at)}</time></li>))}</ol>
      </div>}</DialogBody>
      {head && <DialogActions><Button kind="primary" className="reporte-baja flex-1" disabled={!head.canOpen} title={head.canOpen ? undefined : 'Sin permiso'} icon={<Download size={16} aria-hidden />} onClick={() => onGet(head)}>Descargar</Button></DialogActions>}
    </Dialog>
  );
}
