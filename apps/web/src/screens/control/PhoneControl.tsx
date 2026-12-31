// El mapa en el teléfono, igual que la app del conductor: arriba el buscador y los filtros; abajo, la hoja y el menú con Iniciar en el medio.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { CalendarPlus, Check, ChevronUp, CircleAlert, Clock3, CloudUpload, Flag, Gauge, House, LoaderCircle, LocateFixed, LocateFixed as Precise, LocateOff, Map as MapIcon, MapPin, MessageCircle, Navigation, Play, Route as RouteIcon, Search, Siren, TriangleAlert, Truck as TruckIcon, X, type LucideIcon } from 'lucide-react';
import { haversineM } from '@alas/core/gps';
import { googleMapsUrl, mapTarget, sameName, wazeUrl } from '@alas/core/links';
import { openChat } from '../../lib/chat.ts';
import { byName, nameOf, plateOf, sizeOf, under } from '../../lib/fleet.ts';
import { ago, dateTime, dec, duration, int, km, money, NO_DATA, speed } from '../../lib/format.ts';
import { GEO_KIND, useGeoSearch } from '../../lib/geo.ts';
import type { Guide } from '../../lib/guide.ts';
import { isDesk } from '../../lib/gps-ready.ts';
import { GPS_STATE, LINK_STATE } from '../../lib/labels.ts';
import { useDashboard } from '../../lib/queries.ts';
import { api, useMe } from '../../lib/session.tsx';
import { tracker, useTracker } from '../../lib/tracker.ts';
import type { LiveTruck, PlaceRow, TripDetail } from '../../lib/types.ts';
import { statusText, TRUCK_STATUS, truckStatus } from '../../map/truck-status.ts';
import type { FleetMapHandle, MapPadding } from '../../map/types.ts';
import { NextDeparture } from '../../shell/Departures.tsx';
import { Badge, cx, ErrorState, Input, Loading, Select, useDebounced } from '../../ui/kit.tsx';
import { Appear, Num, useAppear } from '../../ui/motion.tsx';
import { Act, Big, Card, Chip, Panel, PanelCard, Round, TruckArt, TruckScene } from '../../ui/phone-kit.tsx';
import { ACTION, tap } from '../../ui/phone.ts';
import type { Spot } from './Destination.tsx';
import { FinishTrip, GpsNotice, GuidePill, OTHER, useStart } from './Drive.tsx';
import { GpsGate } from './GpsGate.tsx';
import type { GpsNow } from './GpsRow.tsx';
import { MapButtons } from './PhoneMap.tsx';
import { ScheduleTrip } from './ScheduleTrip.tsx';
import { LastTrip, Price } from './TruckCard.tsx';

/** Lo que tapa la barra de arriba, para centrar el mapa en lo que queda libre. */
const TOP = 124, BAR = 62, FEW = 18;
export const phonePadding = (sheet: number): MapPadding => ({ top: TOP, right: 16, bottom: BAR + sheet + 16, left: 16 });

// ───────── Arriba ─────────
function TripTop({ t, onClose }: { t: LiveTruck; onClose: (() => void) | null }) {
  const now = useNowStatus(t);
  return (
    <div data-in="down" className="flex items-center gap-2.5">
      <Appear key={t.truckId} from={{ y: -20 }} className="flex min-h-[60px] min-w-0 flex-1 items-center gap-3.5 rounded-[26px] bg-(--m-card) px-[18px] py-2.5 shadow-(--m-sombra)">
        <span aria-hidden className="relative grid h-3.5 w-3.5 shrink-0 place-items-center">{now.live && <i className="onda absolute inset-0 rounded-full" style={{ background: now.color }} />}<i className="relative h-3 w-3 rounded-full" style={{ background: now.color }} /></span>
        <span className="min-w-0"><b className="block truncate text-lg font-semibold leading-6 text-(--m-text)">{nameOf(t)}</b><span className="block truncate text-sm leading-[18px] text-(--m-soft)">{under(t, now.text)}</span></span>
      </Appear>
      {onClose && <Round label="Dejar de ver este camión" icon={X} size={56} onClick={onClose} />}
    </div>
  );
}
const useNowStatus = (t: LiveTruck) => { const s = truckStatus(t); return { color: TRUCK_STATUS[s].color, live: s === 'EN_MOVIMIENTO', text: statusText(t, api.now()) }; };

function GpsChip({ now, onActivate }: { now: GpsNow; onActivate: () => void }) {
  if (now === null) return null;
  if (now === 'ACTIVO') return <Chip key="ok" icon={Check}>GPS activo</Chip>;
  if ((now === 'PRECISA' || now === 'SENAL') && isDesk(navigator.userAgent)) return <Chip key="no" icon={LocateOff} tone="warn">Este equipo no tiene GPS</Chip>;
  if (now === 'REVISANDO' || now === 'SENAL') return <Chip key="busca" icon={LoaderCircle} spin>Buscando GPS</Chip>;
  return <Chip key="falta" icon={LocateFixed} tone="bad" onClick={onActivate}>Encender GPS</Chip>;
}

// ───────── Abajo, antes de salir ─────────
function TruckTile({ t, on, wide, onPick }: { t: LiveTruck; on: boolean; wide: string; onPick: () => void }) {
  const trip = t.tripId !== null, s = TRUCK_STATUS[truckStatus(t)];
  return (
    <button type="button" aria-pressed={on} onClick={() => { tap(); onPick(); }} style={{ width: wide }} className={cx('m-toque m-camion relative min-h-[138px] shrink-0 overflow-hidden rounded-[22px] border-2 p-2.5 pt-2 text-left', on ? 'border-(--m-link) bg-(--m-ok-bg)' : 'border-(--m-tint) bg-(--m-tint)')}>
      <TruckArt size={sizeOf(t)} className="mx-auto h-[63px]" />
      <b className="mt-1 block truncate text-base font-semibold leading-[22px] text-(--m-text)">{nameOf(t)}</b>
      <span className={cx('flex items-center gap-1.5 text-sm leading-5', trip ? 'font-semibold text-(--m-text)' : 'text-(--m-soft)')}>{trip && <i aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color }} />}<span className="truncate">{trip ? t.city?.replace(/^Cerca de /, '') ?? s.label : plateOf(t) ?? 'Camión'}</span></span>
      {on && <Appear as="span" from={{ scale: 0.3 }} origin="50% 50%" className="absolute right-2 top-2 grid h-[26px] w-[26px] place-items-center rounded-full bg-(--m-primary) text-white"><Check size={16} strokeWidth={3} aria-hidden /></Appear>}
    </button>
  );
}
function Strip({ trucks, value, onPick, onAll }: { trucks: LiveTruck[]; value: string | null; onPick: (t: LiveTruck) => void; onAll: () => void }) {
  const box = useRef<HTMLDivElement>(null), some = trucks.slice(0, FEW), picked = trucks.find((t) => t.truckId === value), list = picked && !some.includes(picked) ? [picked, ...some] : some;
  useAppear(box, { from: { y: 12 }, each: 0.04, during: 0.5 });
  // Uno elegido desde la búsqueda puede estar lejos: se lo trae a la vista.
  useEffect(() => { box.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); }, [value]);
  const wide = trucks.length === 1 ? '100%' : trucks.length === 2 ? 'calc(50% - 5px)' : '152px';
  return (
    <div ref={box} role="group" aria-label="Camiones" className="-mx-[18px] flex gap-2.5 overflow-x-auto px-[18px] [scrollbar-width:none]">
      {trucks.length > 6 && <button type="button" onClick={() => { tap(); onAll(); }} className="m-toque flex min-h-[138px] w-[76px] shrink-0 flex-col items-center justify-center gap-2 rounded-[22px] bg-(--m-tint) text-sm font-semibold text-(--m-link)"><Search size={24} aria-hidden />Buscar</button>}
      {list.map((t) => <TruckTile key={t.truckId} t={t} on={t.truckId === value} wide={wide} onPick={() => onPick(t)} />)}
    </div>
  );
}

// ───────── Destino ─────────
type Goal = { place: PlaceRow } | { text: string; spot: Spot | null } | null;
function DestinationPanel({ places, near, onPick, onMap, onClose }: { places: readonly PlaceRow[]; near: () => { lat: number; lon: number } | null; onPick: (g: Goal) => void; onMap: (name: string) => void; onClose: () => void }) {
  const [text, setText] = useState(''), q = useDebounced(text.trim().toLowerCase(), 200), geo = useGeoSearch(q, near), typed = text.trim();
  const own = places.filter((p) => !q || [p.name, p.address].some((x) => x?.toLowerCase().includes(q))), found = q.length >= 2 ? geo.data?.items ?? [] : [];
  const Line = ({ icon: Icon, title, note, onClick }: { icon: LucideIcon; title: string; note?: string; onClick: () => void }) => <button type="button" onClick={() => { tap(); onClick(); }} className="m-toque-fila flex min-h-[60px] w-full items-center gap-3.5 border-b border-(--m-tint) text-left last:border-0"><span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-(--m-tint) text-(--m-link)"><Icon size={21} /></span><span className="min-w-0"><b className="block truncate text-base font-semibold text-(--m-text)">{title}</b>{note && <span className="block truncate text-sm text-(--m-soft)">{note}</span>}</span></button>;
  return (
    <Panel title="¿A dónde vas?" onClose={onClose} head={<div className="m-campo"><Input type="search" aria-label="Buscar destino" placeholder="Ciudad, calle o lugar" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} className="!bg-(--m-card)" /></div>}>
      <div className="space-y-3">
        <PanelCard><Line icon={Precise} title="Marcar en el mapa" onClick={() => onMap(typed)} />{typed && <Line icon={MapPin} title={`Usar «${typed}»`} note="Queda escrito, sin ubicación" onClick={() => onPick({ text: typed, spot: null })} />}</PanelCard>
        {own.length > 0 && <PanelCard>{own.slice(0, 12).map((p) => <Line key={p.id} icon={House} title={p.name} note={p.address ?? 'Lugar de ALAS'} onClick={() => onPick({ place: p })} />)}</PanelCard>}
        {found.length > 0 && <PanelCard>{found.map((p) => <Line key={p.id} icon={MapPin} title={p.name} note={[GEO_KIND[p.kind], p.detail].filter(Boolean).join(' · ')} onClick={() => onPick({ text: p.name, spot: { lat: p.lat, lon: p.lon } })} />)}</PanelCard>}
        {q.length >= 2 && !found.length && !own.length && <p role="status" className="px-2 text-[15px] text-(--m-soft)">{geo.isFetching ? 'Buscando…' : 'Sin resultados. Marcalo en el mapa.'}</p>}
      </div>
    </Panel>
  );
}

// ───────── Abajo, en viaje ─────────
const Stat = ({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) => <div className="min-w-0 flex-1"><p className="flex items-center gap-1.5 text-[13px] text-(--m-soft)"><Icon size={14} aria-hidden className="shrink-0" />{label}</p><p className="truncate text-[17px] font-semibold tabular-nums leading-6 text-(--m-text)">{children}</p></div>;
const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="flex min-h-8 items-center justify-between gap-4 text-[15px]"><dt className="shrink-0 text-(--m-soft)">{label}</dt><dd className="min-w-0 truncate text-right font-semibold text-(--m-text)">{children}</dd></div>;

function TripBody({ t, trip, now, more, onGuide, take }: { t: LiveTruck; trip: TripDetail | undefined; now: number; more: boolean; onGuide: (() => void) | null; /** Lo sigue otro teléfono. */ take: (() => void) | null }) {
  const me = useMe(), go = useNavigate(), to = mapTarget(t.destinationLat, t.destinationLon, t.destinationName), stops = trip?.stops, still = stops?.reduce((s, x) => s + x.durationS, 0) ?? 0, moving = truckStatus(t) === 'EN_MOVIMIENTO';
  return <>
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1"><p className="flex items-center gap-2 text-sm text-(--m-soft)">Recorrido{t.demo && <Badge tone="violet">Prueba</Badge>}</p><p className="truncate text-[42px] font-light leading-[50px] tracking-[-.02em] text-(--m-text)"><Num intro value={t.gpsTime ? t.distanceM : null} format={km} /></p></div>
      <TruckScene size={sizeOf(t)} moving={moving} />
    </div>
    <div className="flex gap-3"><Stat icon={Clock3} label="En viaje">{t.startedAt ? duration(Math.max(0, (now - Date.parse(t.startedAt)) / 1000)) : NO_DATA}</Stat><Stat icon={Gauge} label="Velocidad">{speed(t.speedMps)}</Stat><Stat icon={MapPin} label={t.city?.startsWith('Cerca de ') ? 'Cerca de' : 'Ciudad'}>{t.city?.replace(/^Cerca de /, '') ?? NO_DATA}</Stat></div>
    {more && <Appear from={{ y: 14 }} className="max-h-[34dvh] overflow-y-auto rounded-[20px] bg-(--m-tint) p-3.5">
      <dl>
        <Row label="Destino">{t.destinationName ?? NO_DATA}</Row><Row label="Conductor">{t.driverName ?? NO_DATA}</Row><Row label="Proveedor">{t.providerName}</Row>
        <Row label="Salida">{dateTime(t.startedAt)}</Row><Row label="Paradas">{stops ? `${int(stops.length)}${still ? ` · ${duration(still)}` : ''}` : NO_DATA}</Row>
        <Row label="Batería">{t.batteryPct === null ? NO_DATA : `${dec(t.batteryPct)} %`}</Row>
        <Row label="GPS">{GPS_STATE[t.gpsState].label}{t.gpsTime && ` · ${ago(t.gpsTime, now)}`}</Row><Row label="Internet">{LINK_STATE[t.linkState].label}{t.lastContact && ` · ${ago(t.lastContact, now)}`}</Row>
        {t.pendingCount > 0 && <Row label="Por llegar">{int(t.pendingCount)}</Row>}
      </dl>
      {trip && me.can('prices.view') && <Price t={t} trip={trip} />}
    </Appear>}
    <div className="flex justify-around gap-1">
      {me.can('trips.view') && <Act icon={RouteIcon} label="Ver viaje" onClick={() => { void go(`/viajes/${t.tripId}`); }} />}
      {me.can('chat.use') && <Act icon={me.can('trips.drive') ? Siren : MessageCircle} label={me.can('trips.drive') ? 'Incidencia' : 'Mensaje'} onClick={() => openChat(me.can('trips.drive') ? null : t.providerId)} />}
      {!me.can('trips.view') && onGuide && <Act icon={Navigation} label="Trayecto" onClick={onGuide} />}
      {to && <><Act icon={MapIcon} label="Maps" href={googleMapsUrl(to)} /><Act icon={Navigation} label="Waze" href={wazeUrl(to)} /></>}
    </div>
    {take && <Big icon={LocateFixed} onClick={take}>Seguir acá</Big>}
  </>;
}

/** Terminó sin servidor: los km los confirma la oficina cuando llega. */
function StoredBody({ name, m }: { name: string | null; m: number }) {
  return <>
    <Appear from={{ scale: 0.4 }} origin="50% 50%" className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-(--m-primary) text-white"><Check size={32} strokeWidth={2.6} aria-hidden /></Appear>
    <div className="text-center"><h2 className="text-[21px] font-light text-(--m-text)">Viaje guardado</h2><p className="text-[46px] font-light leading-[56px] tracking-[-.02em] text-(--m-text)"><Num intro value={m} format={km} /></p><p className="text-[15px] text-(--m-soft)">{name && `${name} · `}Se envía solo</p></div>
    <Big onClick={tracker.dismiss}>Listo</Big>
  </>;
}
function DoneBody({ trip }: { trip: TripDetail }) {
  return <>
    <Appear from={{ scale: 0.4 }} origin="50% 50%" className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-(--m-primary) text-white"><Check size={32} strokeWidth={2.6} aria-hidden /></Appear>
    <div className="text-center"><h2 className="text-[21px] font-light text-(--m-text)">Viaje terminado</h2><p className="text-[46px] font-light leading-[56px] tracking-[-.02em] text-(--m-text)"><Num intro value={trip.recognizedM ?? trip.gpsM} format={km} /></p><p className="text-[15px] text-(--m-soft)">{nameOf(trip)} · {duration(trip.durationS)}{trip.status === 'EN_REVISION' && ' · En revisión'}</p></div>
    <Big onClick={tracker.dismiss}>Listo</Big>
  </>;
}

/** Lo que asoma sin nada elegido: cómo está la flota. Tocarlo abre la lista. */
function Peek({ trucks, office, onOpen }: { trucks: LiveTruck[]; office: boolean; onOpen: () => void }) {
  const d = useDashboard().data, active = trucks.filter((t) => t.tripId).length, amount = d && (d.estimatedMinor.PYG ?? '0'), all = `${int(trucks.length)} ${trucks.length === 1 ? 'camión' : 'camiones'}`;
  return (
    <button type="button" onClick={() => { tap(); onOpen(); }} className="m-toque-fila -mb-2 -mt-1 flex min-h-12 w-full items-center gap-3 text-left">
      <span aria-hidden className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-(--m-tint) text-(--m-link)"><TruckIcon size={22} /></span>
      <span className="min-w-0 flex-1"><b className="block truncate text-[17px] font-semibold leading-6 text-(--m-text)">{office || active ? <><Num value={active} format={int} /> en viaje</> : 'Elegí tu camión'}</b><span className="block text-sm leading-5 text-(--m-soft)">{all}</span></span>
      {amount && <span className="shrink-0 text-right"><span className="block text-[13px] leading-5 text-(--m-soft)">Estimado a pagar</span><b className="block text-[15px] font-semibold tabular-nums leading-5 text-(--m-text)">{money(amount, 'PYG')}</b></span>}
      <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-(--m-tint) text-(--m-link)"><ChevronUp size={19} /></span>
    </button>
  );
}
/** El botón del medio del menú: uno solo para iniciar, cerrar y finalizar. */
function Main({ mode, busy, onClick }: { mode: 'iniciar' | 'cerrar' | 'finalizar'; busy: boolean; onClick: () => void }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setSlot(document.getElementById(ACTION)), []);
  const text = mode === 'iniciar' ? 'Iniciar' : mode === 'cerrar' ? 'Cerrar' : 'Finalizar';
  return slot && createPortal(<button type="button" disabled={busy} aria-label={mode === 'cerrar' ? 'Cerrar' : `${text} viaje`} onClick={() => { tap(); onClick(); }} className="accion w-full" data-tone={mode === 'iniciar' ? 'brand' : mode === 'cerrar' ? 'plain' : 'red'}>
    <span className="accion-cara"><Appear as="span" key={busy ? 'espera' : mode} from={{ scale: 0.4 }} origin="50% 50%" className="grid place-items-center">{busy ? <LoaderCircle size={25} aria-hidden className="animate-spin" /> : mode === 'iniciar' ? <Play size={26} fill="currentColor" aria-hidden className="ml-0.5" /> : mode === 'cerrar' ? <X size={25} aria-hidden /> : <Flag size={24} fill="currentColor" aria-hidden />}</Appear></span><span className="accion-texto">{text}</span></button>, slot);
}

// ───────── Todo junto ─────────
export interface PhoneControlProps {
  map: RefObject<FleetMapHandle | null>; trucks: LiveTruck[]; loaded: boolean; error: ReactNode; truck: LiveTruck | null; trip: TripDetail | undefined; now: number; places: readonly PlaceRow[]; near: () => { lat: number; lon: number } | null;
  onSelect: (id: string | null) => void; /** Lleva la cámara al camión que sale. */ onFollowTrip: (id: string) => void; follow: boolean; onFollow: (v: boolean) => void; onHome: () => void;
  /** Dónde está este teléfono, antes de salir. */ onHere: (at: Spot | null) => void; guide: Guide | null; onGuide: () => void; onMark: (s: Spot | null) => void; onPicking: (v: boolean) => void; sheet: number; onSheet: (px: number) => void;
  /** Cómo llegan los datos, si hay algo que decir. */ status: ReactNode; /** Buscador y filtros. */ top: ReactNode; searching: boolean; /** Un lugar tocado o buscado. */ place: ReactNode; /** Lista de camiones, proveedores y resumen. */ explorer: (close: () => void) => ReactNode; /** Llega por un enlace para salir. */ begin: number;
}
export function PhoneControl(p: PhoneControlProps) {
  const me = useMe(), s = useTracker(), office = !me.can('trips.drive'), { truck, trucks, map, onMark, onPicking } = p;
  const [panel, setPanel] = useState<'buscar' | 'destino' | null>(null), [finishing, setFinishing] = useState(false), [scheduling, setScheduling] = useState(false), [more, setMore] = useState(false), [starting, setStarting] = useState(false), [pin, setPin] = useState<{ name: string; from: Spot | null } | null>(null), [touched, setTouched] = useState(false);
  const mine = s.trip ? trucks.find((t) => t.truckId === s.trip!.truckId && t.tripId === s.trip!.id) ?? null : null, idle = truck && !truck.tripId ? truck : null, seen = truck?.tripId ? truck : idle ? null : mine;
  const st = useStart({ hint: idle?.truckId ?? null, suggest: !office, watch: (!office || touched) && !s.trip, onMark, onStarted: (id) => { setTouched(false); p.onFollowTrip(id); } }), { f, setF, d } = st;
  // Elegir uno libre en la lista es elegirlo para salir.
  const want = idle?.truckId ?? null, have = !!d;
  useEffect(() => { const t = want && d?.trucks.find((x) => x.id === want); if (t && !t.tripId && t.id !== f.truckId) { st.pick(t); setTouched(true); } if (t && !t.tripId) setStarting(true); }, [want, have, p.begin]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (p.begin) setStarting(true); }, [p.begin]);
  useEffect(() => { if (s.trip || truck?.tripId) setStarting(false); }, [s.trip, truck?.tripId]);
  const shut = () => { setStarting(false); setTouched(false); st.clear(); st.closeGate(); if (truck && !truck.tripId) p.onSelect(null); };
  const { onHere } = p, here0 = office || s.trip ? null : st.here;
  useEffect(() => { onHere(here0 ? { lat: here0.lat, lon: here0.lon } : null); }, [here0, onHere]);
  useEffect(() => { setMore(false); }, [seen?.truckId]);
  useEffect(() => { onPicking(!!pin); return () => onPicking(false); }, [pin, onPicking]);

  const place = p.places.find((x) => x.id === f.place), goal = place?.name ?? (f.place === OTHER ? f.text : ''), at: Spot | null = place ? { lat: place.lat, lon: place.lon } : f.place === OTHER ? f.spot : null;
  const setGoal = (g: Goal) => setF((x) => (!g ? { ...x, place: '', text: '', spot: null } : 'place' in g ? { ...x, place: g.place.id, text: '', spot: null } : { ...x, place: OTHER, text: g.text, spot: g.spot }));
  const aim = (name: string, from: Spot | null) => { setPanel(null); setPin({ name, from }); if (from) map.current?.flyTo(from.lat, from.lon, 16); };
  const latest = useRef<Spot | null>(null);
  const isHere = () => {
    const box = document.querySelector('.alas-map')?.getBoundingClientRect(), pad = phonePadding(p.sheet); if (!box || !pin) return;
    const to = map.current?.at(box.width / 2, (pad.top + box.height - pad.bottom) / 2); if (!to) return;
    const { name, from } = pin; setPin(null); latest.current = to;
    if (sameName(name, from, to)) { setGoal({ text: name, spot: to }); return; }
    setGoal({ text: 'Punto en el mapa', spot: to });
    // Con nombre se entiende en los reportes; sin respuesta queda como punto.
    void api.get<{ item: { name: string } | null }>('/geo/near', { lat: to.lat, lon: to.lon }).then(({ item }) => { if (item && latest.current === to) setF((x) => (x.spot === to ? { ...x, text: `Cerca de ${item.name}` } : x)); }, () => undefined);
  };

  const order = useMemo(() => trucks.toSorted((a, b) => Number(!!a.tripId) - Number(!!b.tripId) || byName(a, b)), [trucks]);
  const target = seen && (seen === mine || (office && !s.trip)) ? seen : null, here = target === mine && s.fix ? s.fix : target && target.lat !== null && target.lon !== null ? { lat: target.lat, lon: target.lon } : null;
  const arrived = !!target && !!here && target.destinationLat != null && target.destinationLon != null && haversineM(here, { lat: target.destinationLat, lon: target.destinationLon }) < 350;
  const other = seen && seen !== mine && !office ? d?.trucks.find((t) => t.id === seen.truckId && t.fromMap && t.tripId) : undefined;
  const pick = (t: LiveTruck) => {
    if (t.tripId) { p.onSelect(t.truckId); return; }
    const k = d?.trucks.find((x) => x.id === t.truckId); if (!k) return;
    if (f.truckId === k.id) { st.clear(); setTouched(false); p.onSelect(null); return; }
    if (truck) p.onSelect(null);
    st.pick(k); setTouched(true);
  };
  const leave = useCallback(() => { setPanel(null); }, []);
  const over = !!s.done || !!s.stored, mode = over ? 'listo' : pin ? 'punto' : p.place ? 'lugar' : seen ? `viaje ${seen.truckId}` : st.gate ? 'gps' : starting ? 'salir' : 'flota';
  const picked = trucks.find((t) => t.truckId === f.truckId && !t.tripId), launching = !!s.trip && !mine;
  return (
    <div className="contents">
      <div className="pointer-events-none absolute inset-x-4 top-[max(10px,env(safe-area-inset-top))] z-20 flex flex-col gap-2.5 [&>*]:pointer-events-auto">
        {!pin && (seen && !p.searching ? <TripTop t={seen} onClose={seen === mine ? null : () => { p.onSelect(null); p.onFollow(false); }} /> : mode === 'flota' || mode === 'lugar' || p.searching ? p.top : null)}
        <div className="!pointer-events-none flex flex-wrap items-center gap-2 [&>*]:pointer-events-auto">
          {pin || p.searching ? null : <>
            {!s.trip && starting && <GpsChip now={st.gps} onActivate={() => { void st.activate(); }} />}
            {s.trip && !s.ending && s.gps === 'OK' && seen === mine && <Chip icon={Check}>GPS con señal</Chip>}
            {p.status}
          </>}
        </div>
      </div>
      {pin && <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 grid place-items-center" style={{ top: TOP, bottom: p.sheet + BAR + 16 }}><div className="relative h-0 w-0"><svg viewBox="0 0 24 30" width="46" height="58" className="m-pin absolute -left-[23px] -top-[56px] overflow-visible drop-shadow-[0_6px_8px_rgba(19,36,55,.35)]"><path fill="var(--m-primary)" stroke="#fff" strokeWidth="1.4" d="M12 1.500a9.500 9.500 0 0 0-9.500 9.500c0 6.300 6.300 13.300 8.700 15.700a1.100 1.100 0 0 0 1.600 0c2.400-2.400 8.700-9.400 8.700-15.700A9.500 9.500 0 0 0 12 1.500Z" /><circle cx="12" cy="11" r="3.600" fill="#fff" /></svg><i className="absolute -left-1 -top-1 h-2 w-2 rounded-full bg-(--m-primary) ring-2 ring-white" /></div></div>}

      {!pin && !over && !p.place && <div inert={more && !!seen} className={cx('sobre-hoja pointer-events-none absolute left-4 right-[84px] z-10 flex flex-col items-start gap-2.5 [&>*]:pointer-events-auto', more && seen && 'opacity-0')}>
        {s.lost && <Appear from={{ y: 16 }} role="alert" className="flex items-center gap-2 rounded-[20px] bg-(--m-card) py-1.5 pl-4 pr-1.5 text-sm text-(--m-text) shadow-(--m-sombra)">{s.lost}<Round quiet label="Cerrar aviso" icon={X} size={40} onClick={tracker.dismiss} /></Appear>}
        {s.trip && !s.ending && s.gps !== 'OK' && <GpsNotice phase={s.gps} />}
        {arrived && !s.ending ? <Chip icon={Flag}>Llegó a {target.destinationName}</Chip> : p.guide && seen && <GuidePill g={p.guide} onClick={p.onGuide} />}
        {mode === 'flota' && !s.trip && <NextDeparture onStart={(id) => p.onSelect(id)} />}
      </div>}
      <MapButtons hidden={!!pin || over || p.searching || (more && !!seen)} follow={seen ? p.follow : null} onFollow={() => p.onFollow(!p.follow)} onHome={p.onHome} onMe={here0 && !seen ? () => map.current?.flyTo(here0.lat, here0.lon, 15) : null} />

      <Card id={mode} label={seen ? `Viaje de ${nameOf(seen)}` : starting ? 'Iniciar viaje' : 'Flota'} hidden={p.searching} onHeight={p.onSheet} onSwipe={mode.startsWith('viaje') ? () => setMore((x) => !x) : mode === 'flota' ? () => setPanel('buscar') : undefined}>
        {s.done ? <DoneBody trip={s.done} /> : s.stored ? <StoredBody {...s.stored} />
          : pin ? <><div className="text-center">{pin.name && <b className="block truncate text-[17px] font-semibold text-(--m-text)">{pin.name}</b>}<p className="text-[15px] text-(--m-soft)">Mové el mapa hasta el lugar exacto</p></div><div className="space-y-2.5"><Big icon={Check} onClick={isHere}>Es acá</Big><Big kind="plain" onClick={() => setPin(null)}>Volver</Big></div></>
          : p.place ?? (seen ? <TripBody t={seen} trip={p.trip} now={p.now} more={more} onGuide={p.guide ? p.onGuide : null} take={other ? () => st.take(other.id, other.tripId!) : null} />
          : st.gate ? <div className="relative"><GpsGate need={st.gate.need} onRetry={() => st.gate!.go(false)} onAnyway={st.gate.skip ? () => st.gate!.go(true) : null} /></div>
          : mode === 'flota' ? (p.loaded ? <Peek trucks={trucks} office={office} onOpen={() => setPanel('buscar')} /> : p.error || <Loading rows={1} flush />)
          : <>
            <header className="flex min-h-8 items-center justify-between gap-3"><h2 className="min-w-0 truncate text-[21px] font-light leading-7 text-(--m-text)">{picked ? (office ? nameOf(picked) : 'Tu camión') : 'Elegí tu camión'}</h2>
              {office && picked && me.can('trips.view') && <LastTrip truckId={picked.truckId} className="m-toque -my-1 flex h-10 shrink-0 items-center gap-1 rounded-full bg-(--m-tint) pl-4 pr-3 text-[15px] font-semibold text-(--m-link)" />}
              {office && me.can('trips.create') && !picked && <button type="button" onClick={() => { tap(); setScheduling(true); }} className="m-toque -my-1 flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-(--m-tint) px-3.5 text-[15px] font-semibold text-(--m-link)"><CalendarPlus size={17} aria-hidden />Programar</button>}</header>
            {!p.loaded ? (p.error || <Loading rows={2} flush />) : !trucks.length ? <p className="flex items-center gap-3 text-[15px] text-(--m-soft)"><TriangleAlert size={20} aria-hidden className="text-(--m-warn)" />Sin camiones activos</p> : <Strip trucks={order} value={picked?.truckId ?? null} onPick={pick} onAll={() => setPanel('buscar')} />}
            {picked && st.truck && <>
                {st.plan && <p className="flex items-center gap-3 rounded-[18px] bg-(--m-ok-bg) px-4 py-3 text-[15px] text-(--m-text)"><RouteIcon size={20} aria-hidden className="shrink-0 text-(--m-link)" /><span className="min-w-0"><b className="font-semibold">Programado</b>{st.plan.scheduledFor && ` · ${dateTime(st.plan.scheduledFor)}`}</span></p>}
                <div className="m-campo">{st.drivers.length ? <Select aria-label="Conductor" placeholder="¿Quién maneja?" value={f.driverId} onChange={(e) => setF({ ...f, driverId: e.target.value })} options={st.drivers.filter((x) => !x.busyPlate).map((x) => ({ value: x.id, label: x.fullName }))} /> : <p className="flex items-center gap-2.5 text-[15px] text-(--m-bad)"><CircleAlert size={18} aria-hidden />Este proveedor no tiene conductores cargados</p>}</div>
                {me.odometer && <div className="m-campo"><Input aria-label="Odómetro" inputMode="decimal" placeholder={st.truck.odometerKm !== null ? `Odómetro, último ${int(st.truck.odometerKm)} km` : 'Odómetro (km)'} value={f.odo} onChange={(e) => setF({ ...f, odo: e.target.value })} />{st.odo === undefined && <p className="mt-1 pl-4 text-sm text-(--m-bad)">Solo números</p>}</div>}
            </>}
            {(picked ? st.truck : !office && trucks.length > 0) && <div className="flex min-h-14 items-center gap-2 rounded-[20px] bg-(--m-tint) pl-4 pr-1.5">
                <button type="button" aria-label={goal ? `Destino: ${goal}` : 'Elegir destino, opcional'} onClick={() => { tap(); setPanel('destino'); }} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 text-left"><MapPin size={22} aria-hidden className="shrink-0 text-(--m-link)" /><span className={cx('truncate text-[17px]', goal ? 'font-semibold text-(--m-text)' : 'text-(--m-soft)')}>{goal || '¿A dónde vas? (opcional)'}</span></button>
                {at && <button type="button" aria-label="Mover el destino en el mapa" onClick={() => { tap(); aim(goal, at); }} className="m-toque flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-(--m-card) px-3 text-[15px] font-semibold text-(--m-link)"><Precise size={17} aria-hidden />Mover</button>}
                {goal && <button type="button" aria-label="Quitar destino" onClick={() => { tap(); setGoal(null); }} className="m-toque grid h-10 w-9 shrink-0 place-items-center rounded-full text-(--m-link)"><X size={18} aria-hidden /></button>}
              </div>}
            {picked && st.error !== null && <ErrorState compact error={st.error} />}
            {trucks.length > 0 && <Big className="!min-h-16 !rounded-[24px]" icon={picked ? Navigation : undefined} busy={!!st.phase || launching} disabled={!st.can} onClick={st.start}>{st.phase === 'Revisando GPS' ? 'Buscando tu GPS…' : st.phase || launching ? 'Iniciando…' : !picked ? 'Elegí tu camión para salir' : !f.driverId ? 'Elegí quién maneja' : 'Iniciar viaje'}</Big>}
          </>)}
      </Card>
      {me.can('trips.start') && <Main mode={target && seen && !panel ? 'finalizar' : starting || st.gate || pin || seen || panel ? 'cerrar' : 'iniciar'} busy={s.ending || (launching && !seen)} onClick={() => { if (panel) setPanel(null); else if (pin) setPin(null); else if (target && seen) setFinishing(true); else if (seen) p.onSelect(null); else if (st.gate) st.closeGate(); else if (starting) shut(); else setStarting(true); }} />}

      {panel === 'buscar' && <Panel title="Camiones" fill onClose={leave}>{p.explorer(leave)}</Panel>}
      {panel === 'destino' && <DestinationPanel places={p.places} near={p.near} onClose={leave} onPick={(g) => { setGoal(g); leave(); if (g) { const to = 'place' in g ? g.place : g.spot; if (to) map.current?.flyTo(to.lat, to.lon, 13); } }} onMap={(name) => aim(name, name && name === goal ? at : null)} />}
      {finishing && target && <FinishTrip t={target} own={target === mine} onClose={() => setFinishing(false)} onDone={() => { setFinishing(false); if (target !== mine) p.onSelect(null); }} />}
      {scheduling && <ScheduleTrip onClose={() => setScheduling(false)} />}
    </div>
  );
}
