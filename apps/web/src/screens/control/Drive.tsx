import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { FileText, CalendarPlus, Check, Flag, LoaderCircle, MapPin, Play, X } from 'lucide-react';
import { haversineM } from '@alas/core/gps';
import { dateTime, duration, int, km } from '../../lib/format.ts';
import { refresh, useCatalog, useStartOptions } from '../../lib/queries.ts';
import { useTripSheet } from '../../lib/report.ts';
import { api, useMe } from '../../lib/session.tsx';
import type { GpsNeed } from '../../lib/gps-ready.ts';
import { locate, tracker, useTracker, type Fix, type GpsPhase } from '../../lib/tracker.ts';
import type { LiveTruck, StartTruck, TripDetail } from '../../lib/types.ts';
import { TruckLive } from '../../map/TruckPreview.tsx';
import { Button, cx, Empty, ErrorState, Field, IconButton, Input, Loading, Notice, Select } from '../../ui/kit.tsx';
import { Changes, FormDialog } from '../../ui/dialog.tsx';
import { Appear, gsap, Num, reduced, useCascade, useGSAP } from '../../ui/motion.tsx';
import { toast } from '../../ui/toast.tsx';
import { IDLE, TruckGlyph } from '../../ui/TruckGlyph.tsx';
import { NextDeparture } from '../../shell/Departures.tsx';
import { ACTION, tap, usePhone } from '../../ui/phone.ts';
import { GpsGate } from './GpsGate.tsx';
import { ScheduleTrip } from './ScheduleTrip.tsx';

const LAST = 'alas-fleet-ultimo-camion', OTHER = 'otro';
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
    <span className="min-w-0 flex-1"><b className="block text-body font-semibold text-ink-900">{t.plate}</b><span className="block truncate text-meta text-ink-500">{t.tripId ? `En viaje con ${t.tripDriver ?? ''}` : 'Libre'}</span></span></>;
  if (t.tripId) return <li data-a className="flex h-[52px] items-center gap-3 rounded-xl px-2.5 opacity-70">{body}{onTake && <Button small onClick={onTake}>Seguir acá</Button>}</li>;
  return <li data-a><button type="button" aria-pressed={on} onClick={onPick} className={cx('flex h-[52px] w-full items-center gap-3 rounded-xl px-2.5 text-left -outline-offset-2 transition-colors', on ? 'bg-brand-50 ring-1 ring-inset ring-brand-300' : 'hover:bg-tint')}>{body}{on && <Check size={17} aria-hidden className="text-brand-700" />}</button></li>;
}

/** Elegir camión y salir. Lo más probable ya viene puesto; un camión en viaje no se puede elegir hasta que se libere. */
function StartSheet({ hint, onClose, onStarted, onSchedule }: { hint: string | null; onClose: () => void; onStarted: (truckId: string) => void; onSchedule: (() => void) | null }) {
  const me = useMe(), drives = me.can('trips.drive'), qc = useQueryClient(), q = useStartOptions(true), places = useCatalog('places').data?.filter((p) => p.active);
  const [f, setF] = useState({ truckId: '', driverId: '', planned: '', place: '', text: '', odo: '' }), [find, setFind] = useState(''), [phase, setPhase] = useState<string | null>(null), [error, setError] = useState<unknown>(null), [gate, setGate] = useState<{ need: GpsNeed; go: (anyway: boolean) => void } | null>(null), going = useRef(false), box = useRef<HTMLDivElement>(null);
  const d = q.data, truck = d?.trucks.find((t) => t.id === f.truckId), drivers = d?.drivers.filter((x) => x.providerId === truck?.providerId) ?? [], odo = odoValue(f.odo);
  const pick = (t: StartTruck) => {
    const free = d!.drivers.filter((x) => x.providerId === t.providerId && !x.busyPlate), plan = d!.planned.find((p) => p.truckId === t.id), driver = [plan?.driverId, t.driverId].find((id) => free.some((x) => x.id === id)) ?? (free.length === 1 ? free[0]!.id : '');
    setError(null);
    setF({ truckId: t.id, driverId: driver, planned: plan?.id ?? '', place: plan ? plan.destinationPlaceId ?? (plan.destinationName ? OTHER : '') : t.lastDestinationId ?? '', text: plan && !plan.destinationPlaceId ? plan.destinationName ?? '' : '', odo: '' });
  };
  // Una vez, al llegar los datos: el que se está mirando, el último que usó este teléfono o el único libre.
  const ready = !!d, first = useRef(true);
  useEffect(() => {
    if (!d || !first.current) return;
    first.current = false;
    const free = d.trucks.filter((t) => !t.tripId), t = [hint, lastTruck()].map((id) => free.find((x) => x.id === id)).find(Boolean) ?? (free.length === 1 ? free[0] : undefined);
    if (t) pick(t);
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useCascade(box, ready, { y: 10 });
  const done = async (truckId: string) => { try { localStorage.setItem(LAST, truckId); } catch { /* sin almacenamiento */ } void refresh(qc, 'live', 'live-tracks', 'start-options', '/trips', 'dashboard'); onStarted(truckId); };
  /** Sin GPS no sale: muestra qué falta y, resuelto, sigue solo con lo que se había tocado. */
  const run = async (work: (fix: Fix | null) => Promise<{ trip: TripDetail; lastSeq: number }>, anyway = false) => {
    if (going.current) return;
    going.current = true; setError(null); setGate(null);
    try {
      let fix: Fix | null = null;
      if (drives) {
        setPhase('Revisando GPS');
        const gps = await locate();
        if (gps.need && !(anyway && gps.need === 'SENAL')) { setPhase(null); setGate({ need: gps.need, go: (skip) => { void run(work, skip); } }); return; }
        fix = gps.fix;
      }
      setPhase('Iniciando');
      const r = await work(fix);
      if (drives) tracker.begin(r.trip, r.lastSeq, fix); else toast('Viaje iniciado. El GPS lo pone el celular del chofer');
      await done(r.trip.truckId);
    } catch (e) { setError(e); setPhase(null); void q.refetch(); } finally { going.current = false; }
  };
  const busy = !!truck?.tripId, can = !!truck && !busy && !!f.driverId && odo !== undefined && !phase;
  const start = () => run((fix) => api.post('/trips/start', { truckId: f.truckId, driverId: f.driverId, plannedTripId: f.planned || null, destinationPlaceId: f.place && f.place !== OTHER ? f.place : null, destinationText: f.place === OTHER ? f.text.trim() || null : null, odometerStartKm: odo ?? null, lat: fix?.lat ?? null, lon: fix?.lon ?? null, ...(drives ? { deviceId: tracker.device() } : {}) }));
  const list = d?.trucks.filter((t) => `${t.plate} ${t.providerName}`.toLowerCase().includes(find.trim().toLowerCase())), plan = d?.planned.find((p) => p.id === f.planned);
  return (
    <Appear as="section" from={{ y: 60, scale: 0.7 }} origin="50% 100%" role="dialog" aria-label="Iniciar viaje" className="panel flex max-h-full w-[400px] max-w-full flex-col overflow-hidden max-md:w-full max-md:!rounded-[24px]">
      <header className="flex items-center justify-between py-2.5 pl-5 pr-2.5"><h2 className="title text-xl">Iniciar viaje</h2><IconButton label="Cerrar" disabled={!!phase} onClick={onClose}><X size={18} aria-hidden /></IconButton></header>
      {phase && truck ? <div role="status" className="px-5 pb-6 text-center"><TruckLive size={truck.size} speedMps={16} off={false} className="mx-auto h-[120px] w-auto" /><p className="mt-2 flex items-center justify-center gap-1.5 text-sm font-semibold text-brand-700">{phase}<span aria-hidden className="alas-dots"><i /><i /><i /></span></p></div>
        : gate ? <GpsGate need={gate.need} onRetry={() => gate.go(false)} onAnyway={() => gate.go(true)} />
        : !d ? (q.error ? <ErrorState error={q.error} retry={q.refetch} /> : <Loading rows={4} />) : !d.trucks.length ? <Empty title="Sin camiones" /> : <>
          <div ref={box} className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-5 pb-3">
            {d.trucks.length > 6 && <input type="search" aria-label="Buscar camión" placeholder="Chapa o proveedor" className="control" value={find} onChange={(e) => setFind(e.target.value)} />}
            <ul aria-label="Camiones" className="-mx-1.5 max-h-[212px] space-y-0.5 overflow-y-auto px-1.5 py-0.5">{list!.map((t) => <TruckOption key={t.id} t={t} on={t.id === f.truckId} onPick={() => pick(t)} onTake={drives && t.fromMap ? () => { setF((x) => ({ ...x, truckId: t.id })); void run(() => api.post(`/trips/${t.tripId}/take`, { deviceId: tracker.device() })); } : null} />)}</ul>
            {truck && !busy && <>
              {plan && <Notice tone="brand"><b>Programado</b>{plan.scheduledFor && ` para el ${dateTime(plan.scheduledFor)}`}{plan.destinationName && `, a ${plan.destinationName}`}</Notice>}
              <Field label="Conductor" required error={!drivers.length ? 'Este proveedor no tiene conductores cargados.' : null}><Select placeholder="¿Quién maneja?" value={f.driverId} onChange={(e) => setF({ ...f, driverId: e.target.value })} options={drivers.filter((x) => !x.busyPlate).map((x) => ({ value: x.id, label: x.fullName }))} /></Field>
              <div className={cx('grid gap-3', me.odometer && 'grid-cols-2')}>
                <Field label="Destino"><Select placeholder="Sin destino" value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} options={[...(places ?? []).map((p) => ({ value: p.id, label: p.name })), { value: OTHER, label: 'Otro' }]} /></Field>
                {me.odometer && <Field label="Odómetro" tip="Con el odómetro al salir y al llegar, los km se confirman solos" error={odo === undefined ? 'Solo números.' : null}><Input inputMode="decimal" placeholder={truck.odometerKm !== null ? int(truck.odometerKm) : 'km'} value={f.odo} onChange={(e) => setF({ ...f, odo: e.target.value })} /></Field>}
              </div>
              {f.place === OTHER && <Input aria-label="Otro destino" placeholder="Ciudad o cliente" maxLength={200} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} />}
            </>}
            {error !== null && <ErrorState compact error={error} />}
          </div>
          <footer className="flex gap-2 border-t border-ink-100 p-3.5">{onSchedule && <Button icon={<CalendarPlus size={15} aria-hidden />} onClick={onSchedule}>Programar</Button>}<Button kind="primary" className="min-h-11 flex-1" icon={<Play size={16} aria-hidden />} disabled={!can} onClick={() => { void start(); }}>Iniciar</Button></footer>
        </>}
    </Appear>
  );
}

function FinishTrip({ t, own, onClose, onDone }: { t: LiveTruck; own: boolean; onClose: () => void; onDone: () => void }) {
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
      <Changes items={[{ label: 'Camión', to: t.plate }, ...(t.startedAt ? [{ label: 'Tiempo', to: duration((api.now() - Date.parse(t.startedAt)) / 1000) }] : []), { label: 'Recorrido', to: km(t.distanceM), strong: true }]} />
      {me.odometer && <Field label="Odómetro" tip="Si coincide con el GPS, los km se confirman solos" error={wrong}><Input inputMode="decimal" placeholder="km" value={odo} onChange={(e) => setOdo(e.target.value)} /></Field>}
    </FormDialog>
  );
}

/** El botón principal, adentro del menú de abajo. */
function ActionButton({ label, icon, tone, busy, urgent, onClick }: { label: string; icon: ReactNode; tone: 'brand' | 'red' | 'plain'; busy?: boolean; urgent?: boolean; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null), [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setSlot(document.getElementById(ACTION)), []);
  useGSAP(() => { if (ref.current && !reduced()) gsap.fromTo(ref.current.querySelectorAll('[data-swap]'), { scale: 0.4, rotation: -35, autoAlpha: 0 }, { scale: 1, rotation: 0, autoAlpha: 1, duration: 0.55, ease: 'back.out(2)', clearProps: 'all' }); }, { dependencies: [label, busy, slot] });
  return slot && createPortal(
    <button ref={ref} type="button" data-tone={tone} disabled={busy} aria-busy={busy || undefined} onClick={() => { tap(); onClick(); }} className="accion">
      {!busy && tone !== 'plain' && <i aria-hidden className={cx('onda accion-onda', tone === 'red' ? 'bg-red-600' : 'bg-brand-500', urgent && 'onda-ya')} />}
      <span className="accion-cara"><span data-swap className="grid place-items-center">{busy ? <LoaderCircle size={25} className="animate-spin" aria-hidden /> : icon}</span></span><span className="accion-texto">{label}</span>
    </button>, slot);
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

/** Sin ubicación el viaje no suma km: se ve siempre, con el botón que lo resuelve. */
function GpsNotice({ phase }: { phase: GpsPhase }) {
  const bad = phase !== 'BUSCANDO';
  useEffect(() => { if (bad) navigator.vibrate?.([300, 150, 300]); }, [bad]);
  if (!bad) return <Chip tone="amber">Buscando GPS</Chip>;
  const retry = async () => { if (!(await tracker.retry())) toast('Tocá el candado de la dirección y permití Ubicación'); };
  return <Appear from={{ y: 16, scale: 0.94 }} origin="50% 100%" role="alert" className="flex items-center gap-3 rounded-full bg-red-700 py-1.5 pl-4 pr-1.5 text-body font-semibold text-white shadow-e3">{phase === 'DENEGADO' ? 'Falta permitir la ubicación' : 'Encendé el GPS del teléfono'}<Button small className="!rounded-full" onClick={() => { void retry(); }}>{phase === 'DENEGADO' ? 'Permitir' : 'Reintentar'}</Button></Appear>;
}

function Done({ trip }: { trip: TripDetail }) {
  const sheet = useTripSheet(), box = useRef<HTMLDivElement>(null);
  useCascade(box, trip.id);
  return (
    <Appear as="section" from={{ y: 50, scale: 0.8 }} origin="50% 100%" role="dialog" aria-label="Viaje terminado" className="panel w-[320px] max-w-full p-6 text-center max-md:w-full max-md:!rounded-[24px]"><div ref={box}>
      <span data-a aria-hidden className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-emerald-600 text-white"><Check size={24} /></span>
      <p data-a className="mt-3 text-sm font-semibold text-ink-800">Viaje terminado</p>
      <p data-a className="figure mt-1 text-[44px]"><Num intro value={trip.recognizedM ?? trip.gpsM} format={km} /></p>
      <p data-a className="mt-1 text-meta text-ink-500">{trip.plate} · {duration(trip.durationS)}{trip.status === 'EN_REVISION' && ' · En revisión'}</p>
      <div className="mt-5 flex gap-2"><Button kind="primary" className="flex-1" icon={<FileText size={15} aria-hidden />} busy={!!sheet.busy} onClick={() => { void sheet.run(trip); }}>Reporte PDF</Button><Button className="flex-1" onClick={tracker.dismiss}>Listo</Button></div>
      {!!sheet.error && <div className="mt-3 text-left"><ErrorState compact error={sheet.error} /></div>}
    </div></Appear>
  );
}

/** Lo que se maneja en el mapa: iniciar, seguir y finalizar. */
export function Drive({ trucks, selected, open, onOpen, onFollowTrip, follow, onFollow, covered }: { /** La hoja del teléfono está abierta. */ covered: boolean; trucks: LiveTruck[]; selected: LiveTruck | null; open: boolean; onOpen: (v: boolean) => void; /** Lleva la cámara al camión que acaba de salir. */ onFollowTrip: (truckId: string) => void; follow: boolean; onFollow: (v: boolean) => void }) {
  const me = useMe(), phone = usePhone(), s = useTracker(), [finishing, setFinishing] = useState(false), [scheduling, setScheduling] = useState(false);
  const mine = s.trip ? trucks.find((t) => t.truckId === s.trip!.truckId && t.tripId === s.trip!.id) ?? null : null;
  const target = mine ?? (!s.trip && !me.can('trips.drive') && selected?.tripId ? selected : null);
  const here = mine && s.fix ? s.fix : target && target.lat !== null && target.lon !== null ? { lat: target.lat, lon: target.lon } : null;
  const arrived = !!target && !!here && target.destinationLat != null && target.destinationLon != null && haversineM(here, { lat: target.destinationLat, lon: target.destinationLon }) < 350;
  if (!me.can('trips.start')) return null;
  return (
    <div className={cx('pointer-events-none absolute inset-x-4 bottom-[92px] z-30 flex flex-col items-center justify-end gap-3 [&>*]:pointer-events-auto', open ? 'top-[84px] max-md:top-3 max-md:bottom-[calc(var(--barra)+28px)]' : s.done ? 'max-md:bottom-[calc(var(--barra)+28px)]' : 'sobre-hoja max-md:right-20 max-md:items-start max-md:transition-opacity max-md:duration-300', phone && covered && !open && !s.done && 'opacity-0 [&>*]:!pointer-events-none')}>
      {s.lost && <Appear from={{ y: 20 }} role="alert" className="panel flex items-center gap-3 py-2 pl-4 pr-2 text-body text-ink-800">{s.lost}<IconButton label="Cerrar aviso" onClick={tracker.dismiss}><X size={16} aria-hidden /></IconButton></Appear>}
      {s.done ? <Done trip={s.done} /> : open ? <StartSheet hint={selected?.tripId ? null : selected?.truckId ?? null} onClose={() => onOpen(false)} onStarted={(id) => { onOpen(false); onFollowTrip(id); }} onSchedule={me.can('trips.create') ? () => { onOpen(false); setScheduling(true); } : null} /> : <>
        {s.trip && !s.ending && s.gps !== 'OK' && <GpsNotice phase={s.gps} />}
        {s.ending ? <Chip tone="amber">Se envía al volver la señal</Chip> : s.pending > 12 && <Chip tone="amber">{int(s.pending)} puntos por enviar</Chip>}
        {arrived && !s.ending && <Chip tone="green"><MapPin size={14} aria-hidden className="mr-1 inline align-[-2px]" />Llegó a {target.destinationName}</Chip>}
        {!target && !s.trip && <NextDeparture onStart={(id) => { onFollowTrip(id); onOpen(true); }} />}
        {!phone && <>
        {/* Tres lugares: el principal queda siempre al centro, haya o no botón de seguir.  */}
        <div className="!pointer-events-none grid grid-cols-[48px_auto_48px] items-center gap-4 [&>*]:pointer-events-auto"><span aria-hidden className="!pointer-events-none" />
          {target ? <RoundButton tone="red" label="Finalizar viaje" icon={<Flag size={22} aria-hidden />} busy={s.ending} urgent={arrived} onClick={() => setFinishing(true)} />
            : <RoundButton tone="brand" label={s.trip ? 'Iniciando' : 'Iniciar viaje'} busy={!!s.trip} icon={<Play size={24} fill="currentColor" aria-hidden />} onClick={() => onOpen(true)} />}
          {selected?.tripId && <Appear from={{ x: -26, scale: 0.4 }}><FollowButton on={follow} onClick={() => onFollow(!follow)} /></Appear>}
        </div></>}
      </>}
      {/* Uno solo para todo: iniciar, cerrar y finalizar. */}
      {phone && (open || s.done ? <ActionButton tone="plain" label="Cerrar" icon={<X size={26} aria-hidden />} onClick={() => (open ? onOpen(false) : tracker.dismiss())} />
        : target ? <ActionButton tone="red" label="Finalizar" icon={<Flag size={24} fill="currentColor" aria-hidden />} busy={s.ending} urgent={arrived} onClick={() => setFinishing(true)} />
        : <ActionButton tone="brand" label={s.trip ? 'Iniciando' : 'Iniciar'} busy={!!s.trip} icon={<Play size={26} fill="currentColor" aria-hidden className="ml-0.5" />} onClick={() => onOpen(true)} />)}
      {finishing && target && <FinishTrip t={target} own={target === mine} onClose={() => setFinishing(false)} onDone={() => setFinishing(false)} />}
      {scheduling && <ScheduleTrip onClose={() => setScheduling(false)} />}
    </div>
  );
}
