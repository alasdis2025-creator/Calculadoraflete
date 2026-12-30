import { useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { BatteryMedium, ChevronLeft, ChevronRight, CirclePause, MessageCircle, Clock3, Gauge, MapPin, Satellite, TriangleAlert, UserRound, Wifi, type LucideIcon } from 'lucide-react';
import { openChat } from '../../lib/chat.ts';
import { sizeOf, nameOf, plateOf } from '../../lib/fleet.ts';
import { ago, dateTime, dec, duration, int, km, money, NO_DATA, price, speed, timeS } from '../../lib/format.ts';
import { GPS_STATE, LINK_STATE, type Tone } from '../../lib/labels.ts';
import { estimateTrip } from '../../lib/estimate.ts';
import { useCatalog } from '../../lib/queries.ts';
import { api, useMe } from '../../lib/session.tsx';
import type { LiveTruck, TripDetail } from '../../lib/types.ts';
import { statusText, TRUCK_STATUS, truckStatus } from '../../map/truck-status.ts';
import { TruckLive } from '../../map/TruckPreview.tsx';
import { Badge, buttonClass, cx, Dot, ErrorState, Fact, useNow } from '../../ui/kit.tsx';
import { Num } from '../../ui/motion.tsx';
import { SIZE } from '../../ui/SizePicker.tsx';
import { Plate, TruckGlyph } from '../../ui/TruckGlyph.tsx';

const PILL = { EN_MOVIMIENTO: 'bg-emerald-50 text-emerald-800', DETENIDO: 'bg-amber-50 text-amber-900', SIN_SENAL_GPS: 'bg-red-50 text-red-700', SIN_CONEXION: 'bg-ink-100 text-ink-700' } as const;
export const Dots = () => <span aria-hidden className="alas-dots"><i /><i /><i /></span>;
export function StatusPill({ t }: { t: LiveTruck }) {
  const s = truckStatus(t), now = useNow(15_000);
  if (!t.tripId) return <span className="inline-flex h-7 items-center rounded-full bg-ink-100 px-3 text-meta font-semibold text-ink-600">Sin viaje</span>;
  return <span className={cx('inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-meta font-semibold', PILL[s])}><i aria-hidden className="h-2 w-2 rounded-full" style={{ background: TRUCK_STATUS[s].color }} />{statusText(t, now)}{s === 'EN_MOVIMIENTO' && <Dots />}</span>;
}

const PYG = (v: number | null | undefined) => money(Math.round(v ?? 0), 'PYG'), USD = (v: number | null | undefined) => money(Math.round(v ?? 0), 'USD');
/** Lo que va sumando el viaje con los km de ahora, con la misma cuenta que el pago. El definitivo sale de los km reconocidos. */
export function Price({ t, trip }: { t: LiveTruck; trip: TripDetail }) {
  const tariffs = useCatalog('tariffs'), e = useMemo(() => (tariffs.data ? estimateTrip({ ...trip, recognizedM: trip.recognizedM ?? t.distanceM }, tariffs.data) : null), [trip, t.distanceM, tariffs.data]);
  if (tariffs.error) return <div className="mt-4"><ErrorState compact error={tariffs.error} retry={tariffs.refetch} /></div>;
  if (!e) return null;
  if (!e.ok) return <p data-a className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-amber-50 px-3.5 py-3 text-meta font-medium text-amber-900">{e.message}{e.tariff && <Link to="/ajustes/tarifas" className="font-semibold underline">Ver tarifas</Link>}</p>;
  const fixed = e.line.fixedMinor !== null;
  return (
    <section data-a aria-label="Precio del viaje" title={fixed ? undefined : 'Estimado con los km de ahora. El definitivo se fija al armar el pago.'} className="mt-4 flex items-end justify-between gap-4 rounded-xl bg-brand-600 px-4 py-3 text-white">
      <p className="min-w-0"><span className="block text-caption text-white/75">{fixed ? 'Precio por viaje' : 'Va sumando'}</span><span className="block text-[24px] font-light leading-tight tracking-[-.02em]"><Num intro value={Number(e.line.totalMinor)} format={e.currency === 'USD' ? USD : PYG} /></span></p>
      {!fixed && <p className="shrink-0 text-right"><span className="block text-caption text-white/75">Por km</span><span className="block text-body font-semibold tabular-nums leading-6">{price(e.line.pricePerKm, e.currency)}</span></p>}
    </section>
  );
}

const Tile = ({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) => (
  <div data-a className="min-w-0 rounded-xl bg-tint px-3 py-2.5"><dt className="flex items-center gap-1.5 text-caption font-medium text-ink-500"><Icon size={13} aria-hidden />{label}</dt><dd className="mt-0.5 truncate text-[17px] font-medium tabular-nums tracking-[-.01em] text-ink-900">{children}</dd></div>
);
const Person = ({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) => (
  <div data-a className="flex items-center gap-3"><span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700"><Icon size={16} /></span><div className="min-w-0"><dt className="label">{label}</dt><dd className="truncate text-body font-semibold text-ink-900">{children}</dd></div></div>
);
/** GPS e internet van siempre por separado: perder uno no es perder el otro. */
function Signal({ icon: Icon, title, meta, when, now }: { icon: LucideIcon; title: string; meta: { label: string; tone: Tone }; when: string | null; now: number }) {
  return <div data-a title={when ? `${title}: último dato ${timeS(when)}` : title} className="min-w-0 flex-1 rounded-xl px-3 py-2 ring-1 ring-inset ring-ink-200"><p className="flex items-center gap-1.5 text-meta font-semibold text-ink-800"><Icon size={14} aria-hidden className="text-ink-500" />{title}<span className="ml-auto"><Dot tone={meta.tone} /></span></p><p className="truncate text-caption tabular-nums text-ink-500">{meta.label}{when && ` · ${ago(when, now)}`}</p></div>;
}

/** Sin viaje en curso, el que lo dejó en ese lugar: desde ahí se revisa o, si era una prueba, se borra. */
export function LastTrip({ truckId, className = cx(buttonClass(), 'mt-4 w-full') }: { truckId: string; className?: string }) {
  const last = useQuery({ queryKey: ['/trips', 'ultimo', truckId], queryFn: ({ signal }) => api.get<{ items: { id: string }[] }>('/trips', { truckId, limit: 1 }, signal) }).data?.items[0];
  return last ? <Link data-a to={`/viajes/${last.id}`} className={className}>Ver último viaje<ChevronRight size={15} aria-hidden /></Link> : null;
}
/** Ficha en vivo del camión elegido. `trip`: undefined mientras no llegó su detalle. */
export function TruckCard({ t, trip, now, open, fold, onBack, bare }: { /** Sin encabezado: en el teléfono ya está en lo que asoma de la hoja. */ bare?: boolean; t: LiveTruck; trip: TripDetail | undefined; now: number; open: boolean; fold: ReactNode; onBack: () => void }) {
  const me = useMe(), stops = trip?.stops, seconds = t.startedAt ? Math.max(0, (now - Date.parse(t.startedAt)) / 1000) : null;
  const stopped = stops?.reduce((sum, s) => sum + s.durationS, 0);
  return (
    <>
      {bare ? <div data-a className="flex items-center gap-4 rounded-2xl bg-linear-to-b from-brand-600/12 to-transparent px-4 py-2"><TruckLive key={t.truckId + sizeOf(t)} size={sizeOf(t)} speedMps={t.tripId && truckStatus(t) === 'EN_MOVIMIENTO' ? Math.max(1, t.speedMps ?? 1) : 0} off={!!t.tripId && ['SIN_CONEXION', 'SIN_SENAL_GPS'].includes(truckStatus(t))} className="h-[92px] w-auto" /><div className="min-w-0"><p className="text-sm font-semibold text-ink-900">{t.providerName}</p><p className="text-meta text-ink-500">Camión {SIZE[sizeOf(t)].toLowerCase()}</p></div></div>
        : <div className="relative -mx-5 -mt-5 bg-linear-to-b from-brand-600/12 to-transparent px-5 pt-3">
        <header className="flex items-center justify-between gap-2"><button type="button" onClick={onBack} aria-label="Volver al resumen" className="-ml-2 grid h-9 w-9 place-items-center rounded-xl text-ink-600 transition-colors hover:bg-white hover:text-brand-700"><ChevronLeft size={18} aria-hidden /></button><StatusPill t={t} />{fold}</header>
        <div className={cx('flex justify-center', !open && 'angosto:hidden')}><TruckLive key={t.truckId + sizeOf(t)} size={sizeOf(t)} speedMps={t.tripId && truckStatus(t) === 'EN_MOVIMIENTO' ? Math.max(1, t.speedMps ?? 1) : 0} off={!!t.tripId && ['SIN_CONEXION', 'SIN_SENAL_GPS'].includes(truckStatus(t))} className="h-[110px] w-auto" /></div>
        <div data-a className="flex items-end justify-between gap-3">
          <div className="min-w-0"><h2 className={cx(plateOf(t) ? 'line-clamp-2 text-[19px] font-semibold leading-6 text-ink-900' : 'figure text-[30px]')}>{nameOf(t)}</h2><Plate className="my-1 mr-1.5">{plateOf(t)}</Plate>{t.demo && <Badge tone="violet">Prueba</Badge>}<p className="truncate text-body font-semibold text-ink-800" title={t.providerName}>{t.providerName}</p><p className="flex items-center gap-1.5 text-meta text-ink-500"><TruckGlyph size={sizeOf(t)} height={14} className="shrink-0 text-brand-600" />Camión {SIZE[sizeOf(t)].toLowerCase()}</p></div>
          {t.tripId && <p className="shrink-0 text-right"><span className="figure block text-[30px] text-brand-700"><Num intro value={t.gpsTime ? t.distanceM : null} format={km} /></span><span className="flex items-center justify-end gap-1.5 text-meta text-ink-500">{t.linkState === 'EN_LINEA' && <Dot tone="green" live />}recorridos</span></p>}
        </div>
      </div>}
      <div className={cx(!open && 'angosto:hidden')}>
        {t.tripId && trip && me.can('prices.view') && <Price t={t} trip={trip} />}
        {(t.city || t.tripId) && <dl data-a className="mt-4 grid gap-3">{t.city && <Fact label={t.tripId ? 'Ciudad actual' : 'Última ciudad'}><b className="flex items-start gap-1 font-semibold text-brand-700"><MapPin size={15} aria-hidden className="mt-0.5 shrink-0" />{t.city}</b></Fact>}
          {t.tripId && <Fact label="Conductor"><b className="font-semibold">{t.driverName ?? NO_DATA}</b></Fact>}</dl>}
        {t.tripId && <dl className="mt-4 grid grid-cols-2 gap-2">
          <Tile icon={Gauge} label="Velocidad"><Num intro value={t.speedMps} format={speed} /></Tile>
          <Tile icon={Clock3} label="En viaje">{seconds === null ? NO_DATA : duration(seconds)}</Tile>
          <Tile icon={CirclePause} label="Paradas">{stops ? <>{int(stops.length)}{!!stopped && <span className="text-meta text-ink-500"> · {duration(stopped)}</span>}</> : NO_DATA}</Tile>
          <Tile icon={BatteryMedium} label="Batería">{t.batteryPct === null ? NO_DATA : `${dec(t.batteryPct)} %`}</Tile>
        </dl>}
        {!t.tripId && <dl className="mt-4 space-y-2.5"><Person icon={UserRound} label="Conductor">{t.driverName ?? NO_DATA}</Person><Person icon={MapPin} label="Última posición">{dateTime(t.gpsTime)}</Person></dl>}
        {!t.tripId && me.can('trips.view') && <LastTrip truckId={t.truckId} />}
        {t.tripId && <div className="mt-4 flex gap-2"><Signal icon={Satellite} title="GPS" meta={GPS_STATE[t.gpsState]} when={t.gpsTime} now={now} /><Signal icon={Wifi} title="Internet" meta={LINK_STATE[t.linkState]} when={t.lastContact} now={now} /></div>}
        {t.pendingCount > 0 && <p className="mt-3 flex gap-2 text-meta text-amber-800"><TriangleAlert size={15} aria-hidden className="mt-px shrink-0" />{int(t.pendingCount)} {t.pendingCount === 1 ? 'dato' : 'datos'} por llegar</p>}
        {/* Siempre a la vista, aunque la ficha no entre entera. */}
        {t.tripId && me.can('trips.view') && <div className="sticky -bottom-5 -mx-5 -mb-5 flex gap-2 bg-linear-to-t from-white from-70% to-transparent px-5 pb-5 pt-3"><Link to={`/viajes/${t.tripId}`} className={cx(buttonClass('primary'), 'flex-1')}>Ver viaje<ChevronRight size={15} aria-hidden /></Link>{me.can('alerts.view') && <button type="button" aria-label="Escribir al proveedor" title="Mensaje" onClick={() => openChat(t.providerId)} className={cx(buttonClass(), '!px-3')}><MessageCircle size={17} aria-hidden /></button>}</div>}
      </div>
    </>
  );
}
