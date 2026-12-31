import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, Check, Flag, LoaderCircle, MapPin, Play, Route as RouteIcon, X } from 'lucide-react';
import { haversineM } from '@alas/core/gps';
import { nameOf, fullName, under } from '../../lib/fleet.ts';
import { finds } from '../../lib/search.ts';
import { dateTime, duration, int, km } from '../../lib/format.ts';
import { noAnswer } from '../../lib/api.ts';
import { refresh, useCatalog, useStartOptions } from '../../lib/queries.ts';
import { api, useMe } from '../../lib/session.tsx';
import type { Guide } from '../../lib/guide.ts';
import { isDesk, type GpsNeed } from '../../lib/gps-ready.ts';
import { locate, tracker, useTracker, type Fix, type GpsPhase, type LateStart, type OwnTrip } from '../../lib/tracker.ts';
import type { LiveTruck, StartTruck, TripDetail } from '../../lib/types.ts';
import { TruckLive } from '../../map/TruckPreview.tsx';
import { Button, cx, Empty, ErrorState, Field, IconButton, Input, Loading, Notice, Select } from '../../ui/kit.tsx';
import { Changes, FormDialog } from '../../ui/dialog.tsx';
import { Appear, gsap, Num, reduced, useCascade, useGSAP } from '../../ui/motion.tsx';
import { toast } from '../../ui/toast.tsx';
import { IDLE, TruckGlyph } from '../../ui/TruckGlyph.tsx';
import { NextDeparture } from '../../shell/Departures.tsx';
import { tap } from '../../ui/phone.ts';
import { GpsGate } from './GpsGate.tsx';
import { GpsRow, useGpsNow } from './GpsRow.tsx';
import { ScheduleTrip } from './ScheduleTrip.tsx';
import { DestinationPicker, type Spot } from './Destination.tsx';

const LAST = 'alas-fleet-ultimo-camion';
export const OTHER = 'otro';
const lastTruck = () => { try { return localStorage.getItem(LAST); } catch { return null; } };
const odoValue = (v: string): number | null | undefined => { const s = v.trim().replace(/\./g, '').replace(',', '.'); if (!s) return null; const n = Number(s); return Number.isFinite(n) && n >= 0 && n <= 9_999_999 ? n : undefined; };

/** Botón redondo del mapa. Es uno solo: de iniciar a finalizar cambia de color y de ícono. Lo que se repite es CSS puro (opacidad y escala), que sigue fluido aunque el mapa esté ocupado. */
function RoundButton({ label, icon, tone, busy, urgent, onClick }: { label: string; icon: ReactNode; tone: 'brand' | 'red'; busy?: boolean; urgent?: boolean; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null), red = tone === 'red';
  useGSAP(() => { if (ref.current && !reduced()) gsap.from(ref.current, { scale: 0.7, autoAlpha: 0, duration: 0.5, ease: 'back.out(1.5)', clearProps: 'all' }); }, []);
  useGSAP(() => {
    if (ref.current && !reduced()) gsap.from(ref.current.querySelectorAll('[data-swap]'), { y: 7, autoAlpha: 0, duration: 0.38, stagger: 0.05, ease: 'power3.out', clearProps: 'all' });
  }, { dependencies: [label, busy], revertOnUpdate: true });
  return (
    <button ref={ref} type="button" onClick={onClick} disabled={busy} aria-busy={busy || undefined} className="ronda group relative grid h-[84px] w-[84px] shrink-0 touch-manipulation place-items-center rounded-full text-white outline-offset-4">
      {!busy && <i aria-hidden className={cx('onda absolute inset-0 rounded-full', red ? 'bg-red-600' : 'bg-brand-500', urgent && 'onda-ya')} />}
      <span className="ronda-cara absolute inset-0 overflow-hidden rounded-full bg-linear-to-b from-brand-500 to-brand-700 shadow-e3 ring-[3px] ring-white">
        <i aria-hidden className={cx('absolute inset-0 bg-linear-to-b from-[#EF4444] to-[#C81E1E] transition-opacity duration-500', red ? 'opacity-100' : 'opacity-0')} />
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-[11px] font-semibold leading-[1.1]"><span data-swap className="grid h-6 place-items-center">{busy ? <LoaderCircle size={22} className="animate-spin" aria-hidden /> : icon}</span><span data-swap className="max-w-[58px] text-center">{label}</span></span>
      </span>
    </button>
  );
}

function TruckOption({ t, on, onPick, onTake }: { t: StartTruck; on: boolean; onPick: () => void; onTake: (() => void) | null }) {
  const body = <><span className="grid w-10 shrink-0 place-items-center"><TruckGlyph size={t.size} color={t.tripId ? IDLE : 'currentColor'} className="text-brand-600" /></span>
    <span className="min-w-0 flex-1"><b className="block truncate text-body font-semibold text-ink-900" title={nameOf(t)}>{nameOf(t)}</b><span className="block truncate text-meta text-ink-500">{under(t, t.tripId ? `En viaje con ${t.tripDriver ?? ''}` : 'Libre')}</span></span></>;
  if (t.tripId) return <li data-a className="flex h-[52px] items-center gap-3 rounded-xl px-2.5 opacity-70">{body}{onTake && <Button small onClick={onTake}>Seguir acá</Button>}</li>;
  return <li data-a><button type="button" aria-pressed={on} onClick={onPick} className={cx('flex h-[52px] w-full items-center gap-3 rounded-xl px-2.5 text-left -outline-offset-2 transition-colors', on ? 'bg-brand-50 ring-1 ring-inset ring-brand-300' : 'hover:bg-tint')}>{body}{on && <Check size={17} aria-hidden className="text-brand-700" />}</button></li>;
}

/** Elegir camión y salir: lo que hay para elegir, lo elegido y lo que falta. Lo más probable ya viene puesto. */
export function useStart({ hint, suggest = true, watch = true, onMark, onStarted }: { hint: string | null; /** Propone el último camión o el único libre. */ suggest?: boolean; /** Sigue el estado del GPS. */ watch?: boolean; onMark: (s: Spot | null) => void; onStarted: (truckId: string) => void }) {
  const me = useMe(), always = me.can('trips.drive'), qc = useQueryClient(), q = useStartOptions(true), places = useCatalog('places').data?.filter((p) => p.active);
  const [f, setF] = useState({ truckId: '', driverId: '', planned: '', place: '', text: '', spot: null as Spot | null, odo: '' }), [phase, setPhase] = useState<string | null>(null), [error, setError] = useState<unknown>(null), [gate, setGate] = useState<{ need: GpsNeed; /** Se puede salir igual. */ skip: boolean; go: (anyway: boolean) => void } | null>(null), going = useRef(false);
  const d = q.data, truck = d?.trucks.find((t) => t.id === f.truckId), drivers = d?.drivers.filter((x) => x.providerId === truck?.providerId) ?? [], odo = odoValue(f.odo);
  const pick = (t: StartTruck) => {
    const free = d!.drivers.filter((x) => x.providerId === t.providerId && !x.busyPlate), plan = d!.planned.find((p) => p.truckId === t.id), driver = [plan?.driverId, t.driverId].find((id) => free.some((x) => x.id === id)) ?? (free.length === 1 ? free[0]!.id : '');
    setError(null);
    setF({ truckId: t.id, driverId: driver, planned: plan?.id ?? '', place: plan ? plan.destinationPlaceId ?? (plan.destinationName ? OTHER : '') : t.lastDestinationId ?? '', text: plan && !plan.destinationPlaceId ? plan.destinationName ?? '' : '', spot: null, odo: '' });
  };
  const [gps, checkGps, here] = useGpsNow(watch);
  /** Pide el permiso o muestra dónde se enciende; al volver con el GPS prendido sigue en la hoja. */
  const activate = async () => { const need = await checkGps(); if (need) setGate({ need, skip: false, go: () => { setGate(null); void activate(); } }); };
  const spot = f.place === OTHER ? f.spot : null;
  useEffect(() => { onMark(spot); return () => onMark(null); }, [spot, onMark]);
  // Una vez, al llegar los datos: el que se está mirando, el último que usó este teléfono o el único libre.
  const ready = !!d, first = useRef(true);
  useEffect(() => {
    if (!d || !first.current) return;
    first.current = false;
    const free = d.trucks.filter((t) => !t.tripId), t = [hint, ...(suggest ? [lastTruck()] : [])].map((id) => free.find((x) => x.id === id)).find(Boolean) ?? (suggest && free.length === 1 ? free[0] : undefined);
    if (t) pick(t);
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = (truckId: string) => { try { localStorage.setItem(LAST, truckId); } catch { /* sin almacenamiento */ } void refresh(qc, 'live', 'live-tracks', 'start-options', '/trips', 'dashboard'); onStarted(truckId); };
  /** Sin GPS no sale: muestra qué falta y, resuelto, sigue solo con lo que se había tocado. */
  const run = async (work: (fix: Fix | null, here: boolean) => Promise<{ trip: Pick<TripDetail, 'id' | 'truckId' | 'odometerStartKm'>; lastSeq: number; own?: { info: OwnTrip; start: LateStart | null } }>, anyway = false) => {
    if (going.current) return;
    going.current = true; setError(null); setGate(null);
    try {
      setPhase('Revisando GPS');
      const gps = await locate(), fix = gps.fix, blind = !always && isDesk(navigator.userAgent) && (gps.need === 'PRECISA' || gps.need === 'SENAL');
      // Desde una computadora sin GPS la oficina igual puede sacar el viaje: la ubicación la pone después el celular del conductor.
      const here = !blind;
      if (gps.need && !(anyway && (gps.need === 'SENAL' || blind))) { setPhase(null); setGate({ need: gps.need, skip: gps.need === 'SENAL' || blind, go: (skip) => { void run(work, skip); } }); return; }
      setPhase('Iniciando');
      const r = await work(fix, here);
      // La misma posición que ya recibió el servidor: si no, la cámara iría primero a donde quedó el viaje anterior.
      if (fix) { const at = fix; qc.setQueryData<LiveTruck[]>(['live'], (all) => all?.map((t) => (t.truckId === r.trip.truckId ? { ...t, lat: at.lat, lon: at.lon, headingDeg: at.headingDeg, gpsTime: new Date(api.now()).toISOString() } : t))); }
      if (here) tracker.begin(r.trip, r.lastSeq, fix, r.own); else toast('Viaje iniciado. Falta que el conductor conecte su GPS');
      done(r.trip.truckId);
    } catch (e) { setError(e); setPhase(null); void q.refetch(); } finally { going.current = false; }
  };
  // Terminado el viaje, vuelve a estar listo para el siguiente.
  const riding = !!useTracker().trip;
  useEffect(() => { if (!riding && !going.current) setPhase(null); }, [riding]);
  const busy = !!truck?.tripId, can = !!truck && !busy && !!f.driverId && odo !== undefined && !phase;
  /** El identificador sale de acá: si el servidor no contesta, el viaje empieza igual y se le avisa después, una sola vez. */
  const start = () => { const id = crypto.randomUUID(); return run(async (fix, here) => {
    const body = { id, truckId: f.truckId, driverId: f.driverId, plannedTripId: f.planned || null, destinationPlaceId: f.place && f.place !== OTHER ? f.place : null, destinationText: f.place === OTHER ? f.text.trim() || null : null, ...(spot ? { destinationLat: spot.lat, destinationLon: spot.lon } : {}), odometerStartKm: odo ?? null, lat: fix?.lat ?? null, lon: fix?.lon ?? null, ...(here ? { deviceId: tracker.device(), ...(always ? {} : { here: true }) } : {}) };
    const place = places?.find((p) => p.id === body.destinationPlaceId), startedAt = new Date(api.now()).toISOString();
    const info: OwnTrip = { startedAt, driverId: f.driverId, driverName: d?.drivers.find((x) => x.id === f.driverId)?.fullName ?? null, truckName: truck ? nameOf(truck) : '', destinationName: place?.name ?? body.destinationText, destinationLat: place?.lat ?? spot?.lat ?? null, destinationLon: place?.lon ?? spot?.lon ?? null };
    try { return { ...(await api.post<{ trip: TripDetail; lastSeq: number }>('/trips/start', body, { timeoutMs: 12_000 })), own: { info, start: null } }; }
    catch (e) { if (!here || !noAnswer(e)) throw e; return { trip: { id, truckId: f.truckId, odometerStartKm: odo ?? null }, lastSeq: 0, own: { info, start: { ...body, here: true, startedAt } } }; }
  }); };
  const take = (truckId: string, tripId: string) => { setF((x) => ({ ...x, truckId })); void run(() => api.post(`/trips/${tripId}/take`, { deviceId: tracker.device() })); };
  return { q, d, f, setF, truck, plan: d?.planned.find((p) => p.id === f.planned), drivers, places, odo, gps, here, activate, gate, closeGate: () => setGate(null), phase, error, busy, can, pick, clear: () => setF((x) => ({ ...x, truckId: '', driverId: '', planned: '' })), start: () => { void start(); }, take, always };
}

/** Elegir camión y salir. Un camión en viaje no se puede elegir hasta que se libere. */
function StartSheet({ hint, hidden, onMark, onPickOnMap, onClose, onStarted, onSchedule }: { hint: string | null; /** Se está tocando el mapa: la hoja deja el lugar sin perder lo elegido. */ hidden: boolean; onMark: (s: Spot | null) => void; onPickOnMap: (done: (s: Spot) => void) => void; onClose: () => void; onStarted: (truckId: string) => void; onSchedule: (() => void) | null }) {
  const me = useMe(), { q, d, f, setF, truck, plan, drivers, places, odo, gps, activate, gate, phase, error, busy, can, pick, start, take, always } = useStart({ hint, onMark, onStarted }), [find, setFind] = useState(''), box = useRef<HTMLDivElement>(null);
  useCascade(box, !!d, { y: 10 });
  const list = d?.trucks.filter((t) => finds(find, t.truckName, t.plate, t.providerName));
  return (
    <Appear as="section" from={{ y: 60, scale: 0.7 }} origin="50% 100%" role="dialog" aria-label="Iniciar viaje" className={cx('panel flex max-h-full w-[400px] max-w-full flex-col overflow-hidden', hidden && '!hidden')}>
      <header className="flex items-center justify-between py-2.5 pl-5 pr-2.5"><h2 className="title text-xl">Iniciar viaje</h2><IconButton label="Cerrar" disabled={!!phase} onClick={onClose}><X size={18} aria-hidden /></IconButton></header>
      {phase && truck ? <div role="status" className="px-5 pb-6 text-center"><TruckLive size={truck.size} speedMps={16} off={false} className="mx-auto h-[120px] w-auto" /><p className="mt-2 flex items-center justify-center gap-1.5 text-sm font-semibold text-brand-700">{phase}<span aria-hidden className="alas-dots"><i /><i /><i /></span></p></div>
        : gate ? <GpsGate need={gate.need} onRetry={() => gate.go(false)} onAnyway={gate.skip ? () => gate.go(true) : null} />
        : !d ? (q.error ? <ErrorState error={q.error} retry={q.refetch} /> : <Loading rows={4} />) : !d.trucks.length ? <Empty title="Sin camiones" /> : <>
          <div ref={box} className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-5 pb-3">
            {d.trucks.length > 6 && <input type="search" aria-label="Buscar camión" placeholder="Camión, chapa o proveedor" className="control" value={find} onChange={(e) => setFind(e.target.value)} />}
            <ul aria-label="Camiones" className="-mx-1.5 max-h-[212px] space-y-0.5 overflow-y-auto px-1.5 py-0.5">{list!.map((t) => <TruckOption key={t.id} t={t} on={t.id === f.truckId} onPick={() => pick(t)} onTake={always && t.fromMap && t.tripId ? () => take(t.id, t.tripId!) : null} />)}</ul>
            {truck && !busy && <>
              {plan && <Notice tone="brand"><b>Programado</b>{plan.scheduledFor && ` para el ${dateTime(plan.scheduledFor)}`}{plan.destinationName && `, a ${plan.destinationName}`}</Notice>}
              <Field label="Conductor" required error={!drivers.length ? 'Este proveedor no tiene conductores cargados.' : null}><Select placeholder="¿Quién maneja?" value={f.driverId} onChange={(e) => setF({ ...f, driverId: e.target.value })} options={drivers.filter((x) => !x.busyPlate).map((x) => ({ value: x.id, label: x.fullName }))} /></Field>
              <div className={cx('grid gap-3', me.odometer && 'grid-cols-2')}>
                <Field label="Destino"><Select placeholder="Sin destino" value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} options={[...(places ?? []).map((p) => ({ value: p.id, label: p.name })), { value: OTHER, label: 'Buscar o marcar en el mapa' }]} /></Field>
                {me.odometer && <Field label="Odómetro" tip="Con el odómetro al salir y al llegar, los km se confirman solos" error={odo === undefined ? 'Solo números.' : null}><Input inputMode="decimal" placeholder={truck.odometerKm !== null ? int(truck.odometerKm) : 'km'} value={f.odo} onChange={(e) => setF({ ...f, odo: e.target.value })} /></Field>}
              </div>
              {f.place === OTHER && <DestinationPicker text={f.text} spot={f.spot} onChange={(text, at) => setF((x) => ({ ...x, text, spot: at }))} onPickOnMap={onPickOnMap} />}
            </>}
          </div>
          <GpsRow now={gps} onActivate={() => { void activate(); }} />
          {error !== null && <div className="px-5 pb-3"><ErrorState compact error={error} /></div>}
          <footer className="flex gap-2 border-t border-ink-100 p-3.5">{onSchedule && <Button icon={<CalendarPlus size={15} aria-hidden />} onClick={onSchedule}>Programar</Button>}<Button kind="primary" className="min-h-11 flex-1" icon={<Play size={16} aria-hidden />} disabled={!can} onClick={start}>Iniciar</Button></footer>
        </>}
    </Appear>
  );
}

export function FinishTrip({ t, own, onClose, onDone }: { t: LiveTruck; own: boolean; onClose: () => void; onDone: () => void }) {
  const me = useMe(), [odo, setOdo] = useState(''), value = odoValue(odo), qc = useQueryClient(), from = own ? tracker.startKm() : null, wrong = value === undefined ? 'Solo números.' : value !== null && from !== null && value < from ? `Salió con ${int(from)} km.` : null;
  return (
    <FormDialog title="Finalizar viaje" submit="Finalizar" danger onClose={onClose} onSubmit={async () => {
      if (value === undefined || wrong) return false;
      if (own) tracker.finish(value);
      else {
        const r = await api.post<TripDetail>(`/trips/${t.tripId}/finish`, { finishedAt: new Date(api.now()).toISOString(), odometerEndKm: value });
        toast(`${r.code}: ${km(r.gpsM)}, para revisar`);
      }
      void refresh(qc, 'live', 'live-tracks', 'start-options', '/trips', 'dashboard');
      onDone();
    }}>
      <Changes items={[{ label: 'Camión', to: fullName(t) }, ...(t.startedAt ? [{ label: 'Tiempo', to: duration((api.now() - Date.parse(t.startedAt)) / 1000) }] : []), { label: 'Recorrido', to: km(t.distanceM), strong: true }]} />
      {me.odometer && <Field label="Odómetro" tip="Si coincide con el GPS, los km se confirman solos" error={wrong}><Input inputMode="decimal" placeholder="km" value={odo} onChange={(e) => setOdo(e.target.value)} /></Field>}
    </FormDialog>
  );
}

/** Pin de ubicación: al seguir al camión se levanta y late. */
export function FollowButton({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} aria-label="Seguir con la cámara" title={on ? 'Dejar de seguir' : 'Seguir con la cámara'} className={cx('ubica relative grid h-12 w-12 place-items-center !rounded-full transition-[color,background-color,scale] duration-300 hover:scale-105 active:scale-90', on ? 'bg-linear-to-b from-brand-500 to-brand-700 text-white shadow-pill ring-[3px] ring-white' : 'panel text-brand-700')}>
      {on && <i aria-hidden className="onda absolute inset-0 rounded-full bg-brand-500" />}
      <svg aria-hidden viewBox="0 0 24 24" width="25" height="25" className="relative overflow-visible">
        <ellipse className="ubica-piso" cx="12" cy="21" rx="5.5" ry="1.7" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path className="ubica-pin" fill="currentColor" fillRule="evenodd" d="M12 1.5a7 7 0 0 0-7 7c0 4.6 4.6 9.3 6.3 11a1 1 0 0 0 1.4 0c1.700-1.700 6.300-6.400 6.300-11a7 7 0 0 0-7-7Zm0 4.300a2.700 2.700 0 1 0 0 5.400 2.700 2.700 0 0 0 0-5.400Z" />
      </svg>
    </button>
  );
}

const Chip = ({ children, tone }: { children: ReactNode; tone: 'amber' | 'green' | 'red' }) => <Appear from={{ y: 12, scale: 0.9 }} origin="50% 100%" role="status" className={cx('rounded-full px-3.5 py-1.5 text-meta font-semibold shadow-e2', { amber: 'bg-amber-100 text-amber-900', green: 'bg-emerald-600 text-white', red: 'bg-red-700 text-white' }[tone])}>{children}</Appear>;

const mins = (v: number) => duration(Math.max(60, Math.round(v / 60) * 60));
/** Lo que falta para llegar. El tiempo es estimado: no conoce el tránsito. Al tocarlo se ve el trayecto entero. */
export function GuidePill({ g, onClick }: { g: Guide; onClick: () => void }) {
  return <Appear from={{ y: 18, scale: 0.9 }} origin="50% 100%"><button type="button" onClick={() => { tap(); onClick(); }} aria-label={`Ver el trayecto entero: falta recorrer ${km(g.leftM)}, tiempo estimado ${mins(g.leftS)}`} title="Estimado, sin tránsito" className="panel flex h-[54px] items-center gap-3.5 text-left !rounded-full pl-1.5 pr-5 transition-[scale] duration-200 hover:scale-[1.03] active:scale-95">
    <span aria-hidden className="grid h-9 w-9 place-items-center rounded-full bg-linear-to-b from-brand-500 to-brand-700 text-white"><RouteIcon size={17} /></span>
    {([['Falta recorrer', <Num key="km" intro value={g.leftM} format={km} />], ['Tiempo estimado', <Num key="t" intro value={g.leftS} format={(v) => mins(v ?? 0)} />]] as const).map(([label, value], i) => <span key={label} className={cx('whitespace-nowrap', i > 0 && 'border-l border-ink-200 pl-3.5')}><span className="block text-caption font-medium leading-[14px] text-ink-500">{label}</span><b className="block text-base font-semibold leading-5 tabular-nums tracking-[-.01em] text-brand-700">{value}</b></span>)}
  </button></Appear>;
}

/** Sin ubicación el viaje no suma km: se ve siempre, con el botón que lo resuelve. */
export function GpsNotice({ phase }: { phase: GpsPhase }) {
  const bad = phase !== 'BUSCANDO';
  useEffect(() => { if (bad) navigator.vibrate?.([300, 150, 300]); }, [bad]);
  if (!bad) return <Chip tone="amber">Buscando GPS</Chip>;
  const retry = async () => { if (!(await tracker.retry())) toast('Tocá el candado de la dirección y permití Ubicación'); };
  return <Appear from={{ y: 16, scale: 0.94 }} origin="50% 100%" role="alert" className="flex items-center gap-3 rounded-full bg-red-700 py-1.5 pl-4 pr-1.5 text-body font-semibold text-white shadow-e3">{phase === 'DENEGADO' ? 'Falta permitir la ubicación' : 'Encendé el GPS del teléfono'}<Button small className="!rounded-full" onClick={() => { void retry(); }}>{phase === 'DENEGADO' ? 'Permitir' : 'Reintentar'}</Button></Appear>;
}

/** Terminó sin servidor: los km los confirma la oficina cuando llega. */
function Stored({ name, m }: { name: string | null; m: number }) {
  return <Appear as="section" from={{ y: 50, scale: 0.8 }} origin="50% 100%" role="dialog" aria-label="Viaje guardado" className="panel w-[320px] max-w-full p-6 text-center">
    <span aria-hidden className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-brand-600 text-white"><Check size={24} /></span>
    <p className="mt-3 text-sm font-semibold text-ink-800">Viaje guardado</p><p className="figure mt-1 text-[44px]"><Num intro value={m} format={km} /></p><p className="mt-1 text-meta text-ink-500">{name ? `${name} · ` : ''}Se envía solo</p>
    <Button kind="primary" className="mt-5 w-full" onClick={tracker.dismiss}>Listo</Button></Appear>;
}
function Done({ trip }: { trip: TripDetail }) {
  const box = useRef<HTMLDivElement>(null);
  useCascade(box, trip.id);
  return (
    <Appear as="section" from={{ y: 50, scale: 0.8 }} origin="50% 100%" role="dialog" aria-label="Viaje terminado" className="panel w-[320px] max-w-full p-6 text-center"><div ref={box}>
      <span data-a aria-hidden className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-emerald-600 text-white"><Check size={24} /></span>
      <p data-a className="mt-3 text-sm font-semibold text-ink-800">Viaje terminado</p>
      <p data-a className="figure mt-1 text-[44px]"><Num intro value={trip.recognizedM ?? trip.gpsM} format={km} /></p>
      <p data-a className="mt-1 text-meta text-ink-500">{fullName(trip)} · {duration(trip.durationS)}{trip.status === 'EN_REVISION' && ' · En revisión'}</p>
      <Button kind="primary" className="mt-5 w-full" onClick={tracker.dismiss}>Listo</Button>
    </div></Appear>
  );
}

/** Lo que se maneja en el mapa: iniciar, seguir y finalizar. */
export function Drive({ guide, onGuide, picking, onMark, onPickOnMap, onCancelPick, trucks, selected, open, onOpen, onFollowTrip, follow, onFollow }: { guide: Guide | null; /** Ver el trayecto entero. */ onGuide: () => void; /** Se está eligiendo el destino tocando el mapa. */ picking: boolean; onMark: (s: Spot | null) => void; onPickOnMap: (done: (s: Spot) => void) => void; onCancelPick: () => void; trucks: LiveTruck[]; selected: LiveTruck | null; open: boolean; onOpen: (v: boolean) => void; /** Lleva la cámara al camión que acaba de salir. */ onFollowTrip: (truckId: string) => void; follow: boolean; onFollow: (v: boolean) => void }) {
  const me = useMe(), s = useTracker(), [finishing, setFinishing] = useState(false), [scheduling, setScheduling] = useState(false);
  const mine = s.trip ? trucks.find((t) => t.truckId === s.trip!.truckId && t.tripId === s.trip!.id) ?? null : null;
  const target = mine ?? (!s.trip && !me.can('trips.drive') && selected?.tripId ? selected : null);
  const here = mine && s.fix ? s.fix : target && target.lat !== null && target.lon !== null ? { lat: target.lat, lon: target.lon } : null;
  const arrived = !!target && !!here && target.destinationLat != null && target.destinationLon != null && haversineM(here, { lat: target.destinationLat, lon: target.destinationLon }) < 350;
  if (!me.can('trips.start')) return null;
  return (
    <div className={cx('pointer-events-none absolute inset-x-4 bottom-[92px] z-30 flex flex-col items-center justify-end gap-3 [&>*]:pointer-events-auto', open && 'top-[84px]')}>
      {s.lost && <Appear from={{ y: 20 }} role="alert" className="panel flex items-center gap-3 py-2 pl-4 pr-2 text-body text-ink-800">{s.lost}<IconButton label="Cerrar aviso" onClick={tracker.dismiss}><X size={16} aria-hidden /></IconButton></Appear>}
      {s.done ? <Done trip={s.done} /> : s.stored ? <Stored {...s.stored} /> : open ? <>{picking && <Appear from={{ y: 16, scale: 0.94 }} origin="50% 100%" role="status" className="flex items-center gap-3 rounded-full bg-brand-700 py-1.5 pl-4 pr-1.5 text-body font-semibold text-white shadow-e3"><MapPin size={16} aria-hidden />Tocá el destino en el mapa<Button small className="!rounded-full" onClick={onCancelPick}>Cancelar</Button></Appear>}<StartSheet hidden={picking} onMark={onMark} onPickOnMap={onPickOnMap} hint={selected?.tripId ? null : selected?.truckId ?? null} onClose={() => onOpen(false)} onStarted={(id) => { onOpen(false); onFollowTrip(id); }} onSchedule={me.can('trips.create') ? () => { onOpen(false); setScheduling(true); } : null} /></> : <>
        {s.trip && !s.ending && s.gps !== 'OK' && <GpsNotice phase={s.gps} />}
        {guide && !arrived && <GuidePill g={guide} onClick={onGuide} />}
        {arrived && !s.ending && <Chip tone="green"><MapPin size={14} aria-hidden className="mr-1 inline align-[-2px]" />Llegó a {target.destinationName}</Chip>}
        {!target && !s.trip && <NextDeparture onStart={(id) => { onFollowTrip(id); onOpen(true); }} />}
        {/* Tres lugares: el principal queda siempre al centro, haya o no botón de seguir.  */}
        <div className="!pointer-events-none grid grid-cols-[48px_auto_48px] items-center gap-4 [&>*]:pointer-events-auto"><span aria-hidden className="!pointer-events-none" />
          {target ? <RoundButton tone="red" label="Finalizar viaje" icon={<Flag size={22} aria-hidden />} busy={s.ending} urgent={arrived} onClick={() => setFinishing(true)} />
            : <RoundButton tone="brand" label={s.trip ? 'Iniciando' : 'Iniciar viaje'} busy={!!s.trip} icon={<Play size={24} fill="currentColor" aria-hidden />} onClick={() => onOpen(true)} />}
          {selected?.tripId && <Appear from={{ x: -26, scale: 0.4 }}><FollowButton on={follow} onClick={() => onFollow(!follow)} /></Appear>}
        </div>
      </>}
      {finishing && target && <FinishTrip t={target} own={target === mine} onClose={() => setFinishing(false)} onDone={() => setFinishing(false)} />}
      {scheduling && <ScheduleTrip onClose={() => setScheduling(false)} />}
    </div>
  );
}
