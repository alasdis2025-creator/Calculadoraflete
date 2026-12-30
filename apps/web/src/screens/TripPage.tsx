import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Map as MapIcon, MapPin, Pencil, Plus, Trash2, TriangleAlert } from 'lucide-react';
import type { Currency, ExtraKind } from '@alas/core/types';
import { estimateTrip, type Estimate } from '../lib/estimate.ts';
import { priceText } from '../lib/tariffs.ts';
import { date, dateTime, dayPy, duration, localToIso, int, km, kmFromKm, money, NO_DATA, parseDecimal, parseMinor, pct, price, time, timeS, toInput } from '../lib/format.ts';
import { CURRENCY, EVENT_KIND, EXTRA_KIND, LINK_STATE, options, reviewText, STOP_KIND, TARIFF_LEVEL, TRIP_STATUS } from '../lib/labels.ts';
import { useCascade } from '../ui/motion.tsx';
import { sizeFor, nameOf, fullName, under } from '../lib/fleet.ts';
import { tripAllows } from '../lib/perms.ts';
import { refresh, useCatalog } from '../lib/queries.ts';
import { api, useMe } from '../lib/session.tsx';
import type { Track, TripDetail, TripStop } from '../lib/types.ts';
import { Badge, Block, Button, buttonClass, Card, cx, Empty, ErrorState, Fact, Field, IconButton, Input, Loading, NoData, Notice, Page, Segmented, Select, StateBadge, Textarea, Val } from '../ui/kit.tsx';
import { Changes, Confirm, FormDialog } from '../ui/dialog.tsx';
import { MapView } from '../ui/MapView.tsx';
import { toast } from '../ui/toast.tsx';
import { Playback } from './Playback.tsx';

type Action = 'approve' | 'remove' | 'void' | 'close' | 'adjust' | 'extra' | 'note' | null;
const odometerM = (t: TripDetail) => t.validation?.odometerM ?? (t.odometerStartKm !== null && t.odometerEndKm !== null && Number(t.odometerEndKm) >= Number(t.odometerStartKm) ? Math.round((Number(t.odometerEndKm) - Number(t.odometerStartKm)) * 1000) : null);
/** Con la forma de trabajo de solo GPS el odómetro no se muestra, salvo donde ya definió los km. */
const showsOdometer = (t: TripDetail, me: { odometer?: boolean }) => !!me.odometer || (t.recognizedM !== null && t.recognizedSource === 'SUGERIDO' && t.validation?.odometerM != null);
/** gps_m vale 0 en la base cuando nunca llegó un punto: eso es falta de dato, no un recorrido de 0 km. */
const gpsM = (t: TripDetail) => (t.gpsSource === null ? null : t.gpsM);

/** Aire alrededor del recorrido: los rótulos de salida y último punto entran enteros. */
const AROUND = { top: 40, right: 80, bottom: 40, left: 80 };
export function TripPage() {
  const { id = '' } = useParams(), me = useMe(), qc = useQueryClient(), go = useNavigate();
  const q = useQuery({ queryKey: ['trip', id], queryFn: ({ signal }) => api.get<TripDetail>(`/trips/${id}`, undefined, signal), refetchInterval: (x) => (x.state.data?.status === 'EN_CURSO' ? 30_000 : false) });
  const track = useQuery({ queryKey: ['track', id], enabled: me.can('trips.track'), staleTime: 60_000, queryFn: ({ signal }) => api.get<Track>(`/trips/${id}/track`, undefined, signal), refetchInterval: q.data?.status === 'EN_CURSO' ? 30_000 : false });
  const tariffs = useCatalog('tariffs'), trucks = useCatalog('trucks').data;
  const [action, setAction] = useState<Action>(null), [stop, setStop] = useState<TripStop | null>(null), [at, setAt] = useState<number | null>(null), [jump, setJump] = useState<{ iso: string; n: number } | null>(null), [tab, setTab] = useState<'stops' | 'events'>('stops');
  const t = q.data, estimate = useMemo(() => (t && tariffs.data ? estimateTrip(t, tariffs.data) : null), [t, tariffs.data]);
  const map = me.can('live.view'), back = <Link to={!map ? '/viajes' : t?.status === 'EN_CURSO' ? `/?camion=${t.truckId}` : '/'} className={cx(buttonClass(), 'mr-2.5')}>{map ? <MapIcon size={16} aria-hidden /> : <ChevronLeft size={16} aria-hidden />}{map ? 'Volver al mapa' : 'Volver a viajes'}</Link>;
  if (!t) return <Page title="Viaje" back={back}><Card>{q.error ? <ErrorState error={q.error} retry={q.refetch} /> : <Loading />}</Card></Page>;
  const done = async (r: unknown, text: string) => {
    if (r && typeof r === 'object' && 'stops' in r) qc.setQueryData(['trip', id], r); else await refresh(qc, 'trip');
    void refresh(qc, '/trips', '/settlements', 'dashboard', 'settlement', 'monthly');
    toast(text);
  };
  const post = async (path: string, body: unknown, text: string) => done(await api.post(path, body), text);
  const fixed = !!estimate?.ok && estimate.line.fixedMinor !== null, finished = t.finishedAt !== null, canAdjust = me.can('trips.adjust') && tripAllows.adjust(t);
  return (
    <Page scroll back={back} title={<><span className="flex min-w-0 flex-wrap items-baseline gap-x-3">{nameOf(t)}<span className="text-lg font-normal text-ink-500">{under(t, t.providerName)}</span></span><StateBadge chip meta={TRIP_STATUS[t.status]} live={t.status === 'EN_CURSO'} />{t.demo && <Badge tone="violet">Prueba</Badge>}{t.linkState && <StateBadge meta={LINK_STATE[t.linkState]} />}</>} right={<>
      {me.can('trips.delete') && !t.demo && tripAllows.remove(t) && <Button kind="ghost" icon={<Trash2 size={15} aria-hidden />} onClick={() => setAction('remove')}>Borrar</Button>}
      {me.can('trips.void') && tripAllows.void(t) && <Button kind="ghost" onClick={() => setAction('void')}>Anular</Button>}
      {me.can('trips.close') && tripAllows.close(t) && <Button onClick={() => setAction('close')}>Cerrar viaje</Button>}
      {canAdjust && <Button icon={<Pencil size={15} aria-hidden />} onClick={() => setAction('adjust')}>{t.recognizedM === null ? 'Reconocer km' : 'Ajustar km'}</Button>}
      {me.can('trips.approve') && tripAllows.approve(t, fixed) && <Button kind="primary" onClick={() => setAction('approve')}>Aprobar viaje</Button>}
    </>}>
      {t.conflictWith && <Notice><TriangleAlert size={15} className="mr-1.5 inline align-[-2px]" aria-hidden />Se cruza con otro viaje. <Link className="font-semibold underline" to={`/viajes/${t.conflictWith}`}>Ver viaje</Link></Notice>}
      {t.voidReason && <Notice tone="red">Anulado: {t.voidReason}</Notice>}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          {me.can('trips.track') && <section aria-label="Mapa del recorrido" className="card overflow-hidden">
            <MapView tags={false} padding={AROUND} className="h-[calc(100dvh-290px)] min-h-[340px]" track={track.data ?? null} stops={t.stops} playbackAt={at} playbackSize={trucks?.find((x) => x.id === t.truckId)?.size ?? sizeFor(t.vehicleType)} />
            {track.error ? <div className="p-2"><ErrorState compact error={track.error} retry={track.refetch} /></div> : !track.data ? <p role="status" className="px-4 py-3 text-body text-ink-500">Cargando recorrido…</p>
              : track.data.points.length ? <Playback track={track.data} stops={t.stops} jump={jump} onAt={setAt} /> : <p className="px-4 py-3 text-body text-ink-500">Sin ubicaciones GPS</p>}
          </section>}
          <Card title="Paradas y eventos" right={<Segmented label="Mostrar" value={tab} onChange={setTab} options={[{ value: 'stops', label: 'Paradas', count: t.stops.length }, { value: 'events', label: 'Eventos', count: t.events.length }]} />}>
            {tab === 'stops' ? (t.stops.length ? <ul className="divide-y divide-ink-100">{t.stops.map((s) => (
              <li key={s.id} className="flex items-start gap-3 py-2.5"><div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2"><b className="tabular-nums">{time(s.startedAt)} a {s.endedAt ? time(s.endedAt) : 'ahora'}</b><span className="tabular-nums text-ink-600">{duration(s.durationS)}</span><StateBadge meta={STOP_KIND[s.kind]} />{s.placeName && <span className="text-ink-600">{s.placeName}</span>}</p>
                {s.driverNote && <p className="text-meta text-ink-600">Conductor: {s.driverNote}</p>}{s.operatorNote && <p className="text-meta text-ink-600">Oficina: {s.operatorNote}</p>}</div>
                {track.data && track.data.points.length > 1 && <IconButton label="Ver en el mapa" onClick={() => setJump((j) => ({ iso: s.startedAt, n: (j?.n ?? 0) + 1 }))}><MapPin size={16} aria-hidden /></IconButton>}
                {me.can('trips.notes') && <IconButton label="Anotar en esta parada" onClick={() => setStop(s)}><Pencil size={15} aria-hidden /></IconButton>}</li>
            ))}</ul> : <Empty title={t.startedAt ? 'Sin paradas' : 'Sin empezar'} />)
              : t.events.length ? <ul className="divide-y divide-ink-100">{t.events.map((e) => <li key={e.id} className="flex flex-wrap items-center gap-2 py-2.5"><b className="tabular-nums">{timeS(e.occurredAt)}</b><StateBadge meta={EVENT_KIND[e.kind]} />{e.note && <span className="min-w-0 basis-full break-words text-ink-700">{e.note}</span>}</li>)}</ul> : <Empty title="Sin eventos" />}
          </Card>
        </div>
        <div className="card min-w-0">
          <Distances t={t} finished={finished} />
          <Money t={t} estimate={estimate} loading={tariffs.isPending} error={tariffs.error} canAdd={me.can('trips.extras') && tripAllows.extras(t)} onAdd={() => setAction('extra')} />
          <Block title="Datos del viaje"><dl className="grid grid-cols-2 gap-x-3 gap-y-2.5">
            <Fact label="Origen">{t.originName}</Fact><Fact label="Destino">{t.destinationName}</Fact><Fact label="Camión">{fullName(t)}</Fact><Fact label="Conductor">{t.driverName}</Fact><Fact label="Proveedor" wide>{t.providerName}</Fact>
            {t.scheduledFor && <Fact label="Salida prevista" wide>{dateTime(t.scheduledFor)}</Fact>}<Fact label="Salida">{dateTime(t.startedAt)}</Fact><Fact label="Llegada">{t.status === 'EN_CURSO' ? 'En viaje' : dateTime(t.finishedAt)}</Fact>
            <Fact label="Duración">{duration(t.status === 'EN_CURSO' && t.startedAt ? (api.now() - Date.parse(t.startedAt)) / 1000 : t.durationS)}</Fact><Fact label="Paradas">{t.startedAt ? int(t.stopCount) : null}</Fact>
            {t.closeReason && <Fact label="Cerrado por la oficina" wide>{`${t.closedByName ?? NO_DATA}: ${t.closeReason}`}</Fact>}
          </dl></Block>
          <Block title="Observaciones" right={me.can('trips.notes') && <Button small kind="ghost" onClick={() => setAction('note')}>{t.operatorNotes ? 'Editar' : 'Anotar'}</Button>}><dl className="space-y-2.5"><Fact label="Conductor">{t.notes ?? 'Ninguna'}</Fact><Fact label="Oficina">{t.operatorNotes ?? 'Ninguna'}</Fact></dl></Block>
          {t.adjustments.length > 0 && <Block title="Ajustes de km"><ol className="space-y-3">{[...t.adjustments].reverse().map((a) => <li key={a.id} className="border-l-2 border-brand-200 pl-3"><p className="font-semibold tabular-nums">{km(a.previousM)} → {km(a.correctedM)}</p><p className="break-words">{a.reason}</p><p className="text-meta text-ink-500">{a.userName ?? NO_DATA}, {dateTime(a.createdAt)}</p></li>)}</ol></Block>}
        </div>
      </div>

      {action === 'approve' && <Confirm title={`Aprobar viaje de ${nameOf(t)}`} submit="Aprobar viaje" disabled={!estimate?.ok} onClose={() => setAction(null)} onConfirm={() => post(`/trips/${id}/approve`, {}, 'Viaje aprobado')}
        changes={[{ label: 'Estado', from: TRIP_STATUS[t.status].label, to: 'Aprobado' }, { label: 'Km reconocidos', to: km(t.recognizedM) }, ...(estimate?.ok ? [
          { label: 'Tarifa', to: priceText(estimate.line, estimate.currency) }, { label: 'Importe estimado', to: money(estimate.line.totalMinor, estimate.currency), strong: true }] : [])]}>
        {estimate && !estimate.ok && <Notice tone="red">{estimate.message}</Notice>}{tariffs.error && <ErrorState compact error={tariffs.error} retry={tariffs.refetch} />}
        {t.reviewReasons.length > 0 && <Notice><p className="font-semibold">Para revisar</p><ul className="list-disc pl-5">{t.reviewReasons.map((r) => <li key={r}>{reviewText(r)}</li>)}</ul></Notice>}
        <p className="text-body text-ink-600">{fixed ? 'El viaje queda fijo.' : 'Los km quedan fijos.'}</p>
      </Confirm>}
      {action === 'void' && <Confirm danger title={`Anular viaje de ${nameOf(t)}`} submit="Anular viaje" reason={{ label: 'Motivo', min: 10 }} onClose={() => setAction(null)} onConfirm={(reason) => post(`/trips/${id}/void`, { reason }, 'Viaje anulado')}
        changes={[{ label: 'Estado', from: TRIP_STATUS[t.status].label, to: 'Anulado' }, ...(estimate?.ok ? [{ label: 'Se deja de pagar', to: money(estimate.line.totalMinor, estimate.currency), strong: true }] : [])]}><p className="text-body text-ink-600">No se puede deshacer.</p></Confirm>}
      {action === 'remove' && <Confirm danger title={`Borrar viaje de ${nameOf(t)}`} submit="Borrar viaje" changes={[]} onClose={() => setAction(null)} onConfirm={async () => {
        await api.remove(`/trips/${id}`); go('/viajes', { replace: true }); toast('Viaje borrado');
        qc.removeQueries({ queryKey: ['trip', id] }); void refresh(qc, '/trips', 'live', 'dashboard', 'monthly');
      }}><p className="text-body text-ink-600">Es para viajes de prueba. Se borra con su recorrido y sale del mapa. No se puede deshacer.</p></Confirm>}
      {action === 'close' && <CloseTrip t={t} last={track.data?.points.at(-1)?.t ?? null} onClose={() => setAction(null)} save={(b) => post(`/trips/${id}/close`, b, 'Viaje cerrado')} />}
      {action === 'adjust' && <AdjustKm t={t} onClose={() => setAction(null)} save={(b) => post(`/trips/${id}/adjust-km`, b, 'Km actualizados')} />}
      {action === 'extra' && <Extra t={t} currency={estimate?.ok ? estimate.currency : 'PYG'} onClose={() => setAction(null)} save={(b) => post(`/trips/${id}/extras`, b, 'Adicional agregado')} />}
      {action === 'note' && <Note title="Observación de oficina" value={t.operatorNotes} onClose={() => setAction(null)} save={(v) => post(`/trips/${id}/notes`, { operatorNotes: v }, 'Observación guardada')} />}
      {stop && <Note title={`Parada de las ${time(stop.startedAt)}`} value={stop.operatorNote} onClose={() => setStop(null)} save={(v) => post(`/stops/${stop.id}/notes`, { operatorNote: v }, 'Observación guardada')} />}
    </Page>
  );
}

function Distances({ t, finished }: { t: TripDetail; finished: boolean }) {
  const me = useMe(), odo = odometerM(t), gps = gpsM(t), route = t.routeM ?? t.validation?.routeM ?? null;
  const rows: { label: string; m: number | null; note?: string }[] = [
    ...(showsOdometer(t, me) ? [{ label: 'Odómetro', m: odo, ...(t.odometerStartKm !== null || t.odometerEndKm !== null ? { note: `${kmFromKm(t.odometerStartKm)} a ${kmFromKm(t.odometerEndKm)}` } : {}) }] : []),
    { label: 'GPS', m: gps, ...(gps !== null ? { note: `Señal ${pct(t.coverage === null ? null : Number(t.coverage))}${t.gpsSource === 'DISPOSITIVO' ? ' · rastreador' : ''}` } : {}) },
    { label: 'Ruta prevista', m: route },
  ];
  const source = t.recognizedM === null ? (finished ? 'Sin definir' : null) : t.recognizedSource === 'AJUSTE' ? 'Definidos a mano' : t.validation?.odometerM != null ? 'Según odómetro' : 'Según GPS';
  const bars = useRef<HTMLDListElement>(null);
  useCascade(bars, t.id, { y: 10 });
  const max = Math.max(1, t.recognizedM ?? 0, ...rows.map((r) => r.m ?? 0));
  const issues = t.validation?.issues ?? [], codes = new Set<string>(issues.map((i) => i.code)), other = t.reviewReasons.filter((r) => !codes.has(r)), review = issues.filter((i) => i.severity === 'REVISION');
  return (
    <Block title="Km reconocidos">
      <p className={cx('figure', t.recognizedM === null ? 'text-[32px] text-ink-500' : 'text-[44px]')}>{t.recognizedM === null ? <NoData /> : km(t.recognizedM)}</p>{source && <p className="mt-1 text-body text-ink-600">{source}</p>}
      <dl ref={bars} className="mt-5 space-y-3.5">{rows.map((r) => (
        <div key={r.label} data-a><dt className="float-left text-body text-ink-600">{r.label}</dt><dd className="text-right text-body"><Val strong>{km(r.m)}</Val>
          <span aria-hidden className="mt-1.5 block h-1 rounded-full bg-ink-200"><span data-grow className="block h-1 rounded-full bg-brand-600" style={{ width: `${((r.m ?? 0) / max) * 100}%` }} /></span>{r.note && <span className="mt-1 block text-left text-caption text-ink-500">{r.note}</span>}</dd></div>
      ))}</dl>
      {t.validation?.diffPct != null && <p className="mt-3 text-meta tabular-nums text-ink-600">Diferencia GPS–odómetro: {toInput(t.validation.diffPct)} %</p>}
      {(review.length > 0 || other.length > 0) && <div className="mt-3"><Notice><p className="font-semibold">Para revisar</p><ul className="list-disc space-y-0.5 pl-5">{review.map((i) => <li key={i.code}>{i.detail}</li>)}{other.map((r) => <li key={r}>{reviewText(r)}</li>)}</ul></Notice></div>}
    </Block>
  );
}

function Money({ t, estimate, loading, error, canAdd, onAdd }: { t: TripDetail; estimate: Estimate | null; loading: boolean; error: unknown; canAdd: boolean; onAdd: () => void }) {
  return (
    <Block title={estimate?.ok && t.status !== 'ANULADO' ? (t.status === 'LIQUIDADO' ? <span title="El definitivo está en el pago">Total calculado hoy</span> : 'Total estimado') : 'Importe'} right={canAdd && <Button small kind="ghost" icon={<Plus size={14} aria-hidden />} onClick={onAdd}>Adicional</Button>}>
      {t.status === 'ANULADO' ? <p className="text-ink-500">No se paga</p> : estimate?.ok ? <><p className="figure mb-3 text-[32px]">{money(estimate.line.totalMinor, estimate.currency)}</p><dl className="space-y-1.5">
        <Row label={estimate.line.fixedMinor !== null ? 'Precio por viaje' : `${km(t.recognizedM)} × ${price(estimate.line.pricePerKm, estimate.currency)}`} value={money(estimate.line.baseMinor, estimate.currency)} hint={`Tarifa: ${TARIFF_LEVEL[estimate.level].toLowerCase()}`} />
        <Row label="Adicionales" value={estimate.line.extras.length ? money(estimate.line.totalMinor - estimate.line.baseMinor, estimate.currency) : 'Ninguno'} />
      </dl>
        {estimate.otherCurrency && <div className="mt-2"><Notice tone="red">Adicional en otra moneda: no se paga.</Notice></div>}
      </> : estimate ? <p className="text-ink-600">{estimate.message}{estimate.tariff && <> <Link to="/ajustes/tarifas" className="font-semibold text-brand-700 underline">Ver tarifas</Link></>}</p> : error ? <ErrorState compact error={error} /> : loading ? <Loading rows={2} flush /> : null}
      {t.extras.length > 0 && <ul className="mt-3 divide-y divide-ink-100 border-t border-ink-100">{t.extras.map((e) => <li key={e.id} className="py-2"><p className="flex justify-between gap-3"><span className="font-semibold">{EXTRA_KIND[e.kind]}</span><span className="tabular-nums">{money(e.amountMinor, e.currency)}</span></p><p className="break-words text-meta text-ink-500">{e.reason}. {e.userName ?? ''} {date(e.createdAt)}</p></li>)}</ul>}
    </Block>
  );
}
const Row = ({ label, value, hint }: { label: string; value: string; hint?: string }) => <div className="flex items-baseline justify-between gap-3"><dt className="text-ink-600">{label}{hint && <span className="block text-caption text-ink-500">{hint}</span>}</dt><dd className="shrink-0 tabular-nums">{value}</dd></div>;

/** El teléfono no puede cerrar: perdido, roto u olvidado. Sin conexión, propone la hora del último dato. */
function CloseTrip({ t, last, onClose, save }: { t: TripDetail; last: string | null; onClose: () => void; save: (b: { finishedAt: string; odometerEndKm: number | null; reason: string }) => Promise<void> }) {
  const me = useMe(), [at, setAt] = useState(() => {
    const now = api.now(), end = t.linkState === 'SIN_CONEXION' && last ? Date.parse(last) : now;
    // El campo no lleva segundos: se redondea para arriba, así no deja afuera los últimos puntos.
    const up = Math.ceil(end / 60_000) * 60_000, x = up <= now ? up : end;
    return `${dayPy(x)}T${time(x)}`;
  }), [odo, setOdo] = useState(''), [reason, setReason] = useState(''), [tried, setTried] = useState(false);
  const iso = localToIso(at), v = odo.trim() ? parseDecimal(odo) : null, start = Number(t.odometerStartKm ?? 0), short = reason.trim().length < 10;
  const badAt = !iso || Date.parse(iso) > api.now() || (!!t.startedAt && iso < t.startedAt), badOdo = odo.trim() !== '' && (v === null || Number(v) < start || Number(v) > 9_999_999);
  return (
    <FormDialog title={`Cerrar viaje de ${nameOf(t)}`} submit="Cerrar viaje" onClose={onClose} onSubmit={async () => { setTried(true); if (badAt || badOdo || short) return false; await save({ finishedAt: iso, odometerEndKm: v === null ? null : Number(v), reason: reason.trim() }); }}>
      <div className={cx('grid gap-3', me.odometer && 'grid-cols-2 max-md:grid-cols-1')}>
        <Field label="Llegada" required error={badAt ? 'Entre la salida y ahora.' : null}><Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></Field>
        {me.odometer && <Field label="Odómetro final" hint={`Salida: ${kmFromKm(t.odometerStartKm)}`} error={badOdo ? 'No puede ser menor al de salida.' : null}><Input inputMode="decimal" value={odo} onChange={(e) => setOdo(e.target.value)} /></Field>}
      </div>
      <Field label="Motivo" required error={tried && short ? 'Mínimo 10 letras.' : null}><Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} /></Field>
      <Changes items={[{ label: 'Estado', from: TRIP_STATUS.EN_CURSO.label, to: TRIP_STATUS.EN_REVISION.label }, { label: 'Último dato', to: dateTime(last) }]} />
      {t.linkState === 'EN_LINEA' && <Notice>El teléfono sigue conectado.</Notice>}
    </FormDialog>
  );
}
function AdjustKm({ t, onClose, save }: { t: TripDetail; onClose: () => void; save: (b: { correctedM: number; reason: string }) => Promise<void> }) {
  const [text, setText] = useState(t.recognizedM === null ? '' : toInput(t.recognizedM / 1000)), [reason, setReason] = useState(''), [tried, setTried] = useState(false);
  const v = parseDecimal(text), m = v === null ? null : Math.round(Number(v) * 1000), bad = m === null || m < 0 || m > 10_000_000, short = reason.trim().length < 10;
  const me = useMe(), sources = [['odómetro', showsOdometer(t, me) ? odometerM(t) : null], ['GPS', gpsM(t)], ['ruta', t.routeM]] as const;
  return (
    <FormDialog title={t.recognizedM === null ? 'Reconocer km' : 'Ajustar km'} submit="Guardar km" onClose={onClose} onSubmit={async () => { setTried(true); if (bad || short) return false; await save({ correctedM: m, reason: reason.trim() }); }}>
      <Field label="Km a reconocer" required error={bad && (tried || text) ? 'Número no válido. Ejemplo: 128,5' : null}><Input inputMode="decimal" autoFocus value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <div className="flex flex-wrap gap-2">{sources.map(([name, x]) => x !== null && <button key={name} type="button" className={buttonClass('secondary', true)} onClick={() => setText(toInput(x / 1000))}>Usar {name}: {km(x)}</button>)}</div>
      <Field label="Motivo" required error={tried && short ? 'Mínimo 10 letras.' : null}><Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} /></Field>
      <Changes items={[{ label: 'Km reconocidos', from: km(t.recognizedM), to: bad ? NO_DATA : km(m), strong: true }]} />
    </FormDialog>
  );
}
function Extra({ t, currency: initial, onClose, save }: { t: TripDetail; currency: Currency; onClose: () => void; save: (b: unknown) => Promise<void> }) {
  const [kind, setKind] = useState<ExtraKind>('PEAJE'), [currency, setCurrency] = useState(initial), [amount, setAmount] = useState(''), [reason, setReason] = useState(''), [tried, setTried] = useState(false);
  const minor = parseMinor(amount, currency), zero = minor === null || BigInt(minor) === 0n, negative = !zero && BigInt(minor) < 0n, bad = zero || (negative && kind !== 'AJUSTE'), short = reason.trim().length < 5;
  return (
    <FormDialog title={`Adicional de ${nameOf(t)}`} submit="Agregar" onClose={onClose} onSubmit={async () => { setTried(true); if (bad || short) return false; await save({ kind, amountMinor: minor, currency, reason: reason.trim() }); }}>
      <div className="grid grid-cols-2 gap-3"><Field label="Tipo" required><Select value={kind} onChange={(e) => setKind(e.target.value as ExtraKind)} options={options(EXTRA_KIND)} /></Field><Field label="Moneda" required><Select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)} options={options(CURRENCY)} /></Field></div>
      <Field label="Importe" required tip={kind === 'AJUSTE' ? 'Con signo menos, descuenta' : undefined} error={bad && (tried || amount) && amount !== '-' ? (negative ? 'Solo un ajuste descuenta.' : 'Importe no válido.') : null}><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      <Field label="Motivo" required error={tried && short ? 'Mínimo 5 letras.' : null}><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} /></Field>
      <Changes items={[{ label: negative ? 'Se descuenta' : 'Se suma', to: bad ? NO_DATA : money(minor, currency), strong: true }]} />
      <p className="text-meta text-ink-500">No se puede borrar.</p>
    </FormDialog>
  );
}
function Note({ title, value, onClose, save }: { title: string; value: string | null; onClose: () => void; save: (v: string | null) => Promise<void> }) {
  const [text, setText] = useState(value ?? '');
  return <FormDialog title={title} submit="Guardar" onClose={onClose} onSubmit={() => save(text.trim() || null)}><Field label="Observación"><Textarea autoFocus rows={5} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} /></Field></FormDialog>;
}
