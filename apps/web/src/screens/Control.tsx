import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Building2, ChevronDown, ChevronUp, House, Minus, Plus, RotateCcw, RotateCw, Route as RouteIcon, Satellite, SatelliteDish, Truck as TruckIcon, Wallet, Wifi, WifiOff, X } from 'lucide-react';
import { byName, byProvider, fullName, matches, nameOf, sizeOf, under, type Filter } from '../lib/fleet.ts';
import { providerRows } from '../lib/providers.ts';
import { usePois, zoomFor } from '../lib/geo.ts';
import { useMapPref } from '../lib/mapview.ts';
import { ago, dateTime, int, money, timeS } from '../lib/format.ts';
import { GPS_STATE, LINK_STATE, type Tone } from '../lib/labels.ts';
import { useLive } from '../lib/live.ts';
import { useCatalog, useDashboard, useTrails } from '../lib/queries.ts';
import { api, useMe } from '../lib/session.tsx';
import type { LiveTruck, Track, TripDetail } from '../lib/types.ts';
// De sus archivos y no del índice: el índice arrastra la librería del mapa.
import { statusText, TRUCK_STATUS, truckStatus } from '../map/truck-status.ts';
import type { FleetMapHandle, MapViewState,  } from '../map/types.ts';
import { cx, Empty, ErrorState, IconButton, Loading, NoData, Segmented, useMedia, useNow } from '../ui/kit.tsx';
import { BarButton, BarLine, MapView, StyleButtons } from '../ui/MapView.tsx';
import { entering, settled, uncover } from '../ui/entry.ts';
import { ALAS, ARRIVE_ZOOM } from '../ui/paraguay-map.ts';
import { Appear, useAppear, useCascade, useIntro } from '../ui/motion.tsx';
import { ProviderList } from './control/Providers.tsx';
import { useGuide } from '../lib/guide.ts';
import type { Spot } from './control/Destination.tsx';
import { Drive } from './control/Drive.tsx';
import { PhoneControl, phonePadding } from './control/PhoneControl.tsx';
import { usePhone } from '../ui/phone.ts';
import { TruckCard } from './control/TruckCard.tsx';
import { tracker, useTracker } from '../lib/tracker.ts';
import { FleetDots, TruckGlyph, truckColor } from '../ui/TruckGlyph.tsx';
import { FilterChips, LayersButton, PlaceCard, SearchBox, type Found } from './control/Explorer.tsx';

const NONE: never[] = [];

// ───────── Tarjeta: resumen de la flota ─────────
const Mark = ({ t }: { t: LiveTruck }) => { const label = t.tripId ? TRUCK_STATUS[truckStatus(t)].label : 'Sin viaje'; return <span role="img" aria-label={label} title={label} className="grid w-10 shrink-0 place-items-center"><TruckGlyph size={sizeOf(t)} color={truckColor(t)} /></span>; };

/** Por debajo de 1100 px la tarjeta va al pie y este botón la pliega. */
const Fold = ({ open, onToggle }: { open: boolean; onToggle: () => void }) => <IconButton label={open ? 'Plegar' : 'Desplegar'} aria-expanded={open} onClick={onToggle} className="-mr-2 -mt-1.5 ancho:hidden">{open ? <ChevronDown size={18} aria-hidden /> : <ChevronUp size={18} aria-hidden />}</IconButton>;

function Summary({ trucks, error, retry, open, onToggle, onFilter }: { trucks: LiveTruck[] | undefined; error: unknown; retry: () => unknown; open: boolean; onToggle: () => void; onFilter: (f: Filter, provider?: { id: string; name: string }) => void }) {
  const q = useDashboard(), d = q.data, me = useMe();
  const groups = useMemo(() => byProvider(trucks ?? NONE), [trucks]);
  const amounts = d && (['PYG', 'USD'] as const).filter((c) => (d.estimatedMinor[c] ?? '0') !== '0' || c === 'PYG').map((c) => money(d.estimatedMinor[c] ?? '0', c)).join(' + ');
  return (
    <>
      <header className="flex items-start justify-between gap-2"><h2 className="text-sm font-semibold text-ink-900">{d ? 'Resumen' : 'Camiones'}</h2><Fold open={open} onToggle={onToggle} /></header>
      <div className={cx(!open && 'angosto:hidden')}>
        {!trucks && !!error ? <div className="mt-3"><ErrorState compact error={error} retry={retry} /></div> : !trucks ? <div className="mt-4"><Loading rows={4} flush /></div> : (!me.can('users.view') || (!!q.error && !d)) && groups.length > 0 && (
          <ul className="-mx-2 mt-3 max-h-[232px] overflow-y-auto">{groups.map((g) => (
            <li key={g.id}><button type="button" onClick={() => onFilter('TODOS', g)} aria-label={`${g.name}: ${g.active} de ${g.total} en viaje. Ver sus camiones`} className="block w-full rounded-lg px-2 py-2 text-left hover:bg-tint">
              <span className="flex items-baseline justify-between gap-3 text-body"><span className="truncate text-ink-800">{g.name}</span><span className="shrink-0 tabular-nums text-ink-500"><b className="font-semibold text-ink-900">{g.active}</b>/{g.total}</span></span>
              <FleetDots trucks={trucks.filter((t) => t.providerId === g.id)} max={12} className="mt-1.5" />
            </button></li>
          ))}</ul>
        )}
        {!!q.error && !d && !trucks && <div className="mt-3"><ErrorState compact error={q.error} retry={q.refetch} /></div>}
        {d && <div className="mt-3 space-y-2">
          <div data-a className="relative overflow-hidden rounded-2xl bg-linear-to-br from-brand-500 to-brand-800 px-4 pb-4 pt-3.5 text-white">
            <img src="/marca-alas.png" alt="" width={256} height={201} className="pointer-events-none absolute right-3 top-1/2 h-[86%] w-auto max-w-none -translate-y-1/2 select-none opacity-[.18]" />
            <p className="relative flex items-center gap-2 text-meta font-medium text-white/85"><Wallet size={15} aria-hidden />Estimado a pagar</p>
            <p className="relative mt-1.5 break-words text-[28px] font-light leading-tight tracking-[-.02em] tabular-nums">{amounts}</p>
          </div>
          <dl data-a className="grid grid-cols-2 gap-2">{([[RouteIcon, 'Km del mes', int(d.distanceM / 1000)], [TruckIcon, d.tripsFinished === 1 ? 'Viaje del mes' : 'Viajes del mes', int(d.tripsFinished)]] as const).map(([Icon, label, v]) => (
            <div key={label} className="flex min-w-0 items-center gap-2.5 rounded-2xl bg-tint px-3 py-3 ring-1 ring-inset ring-ink-100"><span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700"><Icon size={17} /></span>
              <span className="flex min-w-0 flex-col-reverse"><dt className="text-caption text-ink-500">{label}</dt><dd className="truncate text-[15px] font-semibold leading-5 tabular-nums text-ink-900">{v}</dd></span></div>))}</dl>
        </div>}
      </div>
    </>
  );
}

// ───────── Lista de camiones ─────────
function Signals({ t }: { t: LiveTruck }) {
  const g = GPS_STATE[t.gpsState], l = LINK_STATE[t.linkState];
  const color: Record<Tone, string> = { green: 'text-ink-500', red: 'text-red-600', amber: 'text-amber-600', slate: 'text-ink-500', brand: '', violet: '' };
  return <span className="flex shrink-0 gap-1.5">
    <span role="img" aria-label={`GPS: ${g.label}`} title={`GPS: ${g.label}`} className={color[g.tone]}>{t.gpsState === 'OK' || t.gpsState === 'IMPRECISO' ? <Satellite size={15} /> : <SatelliteDish size={15} />}</span>
    <span role="img" aria-label={`Internet: ${l.label}`} title={`Internet: ${l.label}`} className={color[l.tone]}>{t.linkState === 'SIN_CONEXION' ? <WifiOff size={15} /> : <Wifi size={15} />}</span>
  </span>;
}
function TruckList({ trucks: list, selected, onSelect, now, oneProvider }: { oneProvider: boolean; trucks: LiveTruck[]; selected: string | null; onSelect: (id: string) => void; now: number }) {
  const box = useRef<HTMLDivElement>(null);
  // Al abrir o filtrar; no al desplazarse.
  useAppear(box, { select: 'li > button', from: { x: -16 }, during: 500, key: list.length });
  const v = useVirtualizer({ count: list.length, getScrollElement: () => box.current, estimateSize: () => 60, overscan: 8, getItemKey: (i) => list[i]?.truckId ?? i });
  const at = selected ? list.findIndex((t) => t.truckId === selected) : -1;
  useEffect(() => { if (at >= 0) v.scrollToIndex(at, { align: 'auto' }); }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div ref={box} className="min-h-0 flex-1 overflow-y-auto">
        {!list.length ? <Empty title="Ningún camión" icon={<TruckIcon size={20} />} /> : (
          <ul className="relative" style={{ height: v.getTotalSize() }}>
            {v.getVirtualItems().map((it) => { const t = list[it.index]!, on = t.truckId === selected; return (
              <li key={it.key} className="absolute inset-x-0 top-0 px-2" style={{ height: it.size, transform: `translateY(${it.start}px)` }}>
                <button type="button" aria-pressed={on} onClick={() => onSelect(t.truckId)} className={cx('flex h-[56px] w-full items-center gap-3 rounded-xl px-2.5 text-left -outline-offset-2 transition-colors', on ? 'bg-brand-50' : 'hover:bg-tint')}>
                  <Mark t={t} />
                  <span className="min-w-0 flex-1"><span className="flex items-baseline justify-between gap-2"><b className="truncate text-body font-semibold text-ink-900" title={nameOf(t)}>{nameOf(t)}</b><span className="shrink-0 text-caption tabular-nums text-ink-500">{!t.tripId ? 'Sin viaje' : truckStatus(t) === 'DETENIDO' ? <b className="font-semibold text-amber-700">{statusText(t, now)}</b> : t.lastContact ? ago(t.lastContact, now) : <NoData />}</span></span>
                    <span className="flex items-center justify-between gap-2"><span className="truncate text-meta text-ink-500">{t.tripId ? under(t, t.driverName ?? 'Sin conductor', !oneProvider && t.providerName) : under(t, t.gpsTime ? `Posición: ${dateTime(t.gpsTime)}` : 'Sin posición')}</span>{t.tripId && <Signals t={t} />}</span></span>
                </button>
              </li>); })}
          </ul>
        )}
      </div>
    </>
  );
}

// ───────── Pie del mapa ─────────
/** Hora del último dato: discreta si todo anda, destacada si hay demora o se cortó la conexión. */
function DataStatus({ connected, failed, lastData, updatedAt, inTrip }: { connected: boolean; failed: boolean; lastData: string | null; updatedAt: number | null; inTrip: boolean }) {
  const now = useNow(1_000), limit = (useDashboard().data?.offlineAfterMin ?? 5) * 60_000, late = inTrip && !!lastData && now - Date.parse(lastData) > limit;
  // Al entrar al mapa siempre se conecta de nuevo: solo se avisa si tarda.
  const [slow, setSlow] = useState(false), off = !connected && !!updatedAt;
  useEffect(() => { if (!off) { setSlow(false); return; } const t = setTimeout(() => setSlow(true), 3_000); return () => clearTimeout(t); }, [off]);
  const problem = !failed && late ? 'Sin datos nuevos' : null, old = failed || (off && slow);
  // Si todo anda, no hace falta decirlo.
  if (!problem && !old) return <span role="status" />;
  return <p className={cx('rounded-lg px-2 py-1 text-caption font-semibold tabular-nums', problem ? 'bg-amber-100 text-amber-900' : 'panel text-ink-600')}>
    {problem && <><span role="status">{problem}</span>{' · '}</>}{lastData ? <span title={`Último dato: ${timeS(lastData)}`}>Último dato {ago(lastData, now)}</span> : updatedAt ? 'Sin datos de camiones' : 'Esperando datos'}</p>;
}
const typing = (e: KeyboardEvent) => (e.target as HTMLElement).closest?.('input,textarea,select,[contenteditable]') !== null;
type Panel = 'proveedores' | 'camiones' | null;
type Tab = 'camiones' | 'proveedores' | 'resumen';
export function Control() {
  const me = useMe(), admin = me.can('users.view');
  const live = useLive(), now = useNow(), places = useCatalog('places').data, wide = useMedia('(min-width: 1100px)'), phone = usePhone();
  const [selected, setSelected] = useState<string | null>(null), [filter, setFilter] = useState<Filter>('TODOS'), [provider, setProvider] = useState<{ id: string; name: string } | null>(null), [found, setFound] = useState<Found | null>(null), [searching, setSearching] = useState(false), [panel, setPanel] = useState<Panel>(null), [sheet, setSheet] = useState(220), [pinning, onPicking] = useState(false), [begun, setBegun] = useState(0), [unfolded, setUnfolded] = useState(false), [tab, setTab] = useState<Tab>('camiones');
  const map = useRef<FleetMapHandle>(null), [mapReady, setMapReady] = useState(false), framed = useRef(false), card = useRef<HTMLDivElement>(null), listButton = useRef<HTMLDivElement>(null);
  const trails = useTrails().data ?? NONE, trucks = live.trucks ?? NONE, truck = trucks.find((t) => t.truckId === selected) ?? null, tripId = truck?.tripId ?? null;
  const track = useQuery({ queryKey: ['track', tripId], enabled: !!tripId, refetchInterval: 30_000, queryFn: ({ signal }) => api.get<Track>(`/trips/${tripId}/track`, undefined, signal) });
  const trip = useQuery({ queryKey: ['trip', tripId], enabled: !!tripId, refetchInterval: 30_000, queryFn: ({ signal }) => api.get<TripDetail>(`/trips/${tripId}`, undefined, signal) });
  const pref = useMapPref(), allPois = usePois(pref.pois.length > 0).data, pois = useMemo(() => allPois?.filter((p) => pref.pois.includes(p.kind)) ?? NONE, [allPois, pref.pois]);
  const providers = useCatalog('providers', admin), rows = useMemo(() => providerRows(providers.data ?? NONE, trucks), [providers.data, trucks]);
  // El administrador arranca con sus proveedores a la vista, si hay lugar.
  const greeted = useRef(false);
  useEffect(() => { if (greeted.current || !wide || !admin) return; greeted.current = true; setPanel('proveedores'); }, [wide, admin]);
  const scoped = useMemo(() => (provider ? trucks.filter((t) => t.providerId === provider.id) : trucks), [trucks, provider]);
  const listed = useMemo(() => scoped.filter((t) => matches(t, filter)).sort((a, b) => Number(!!b.tripId) - Number(!!a.tripId) || byName(a, b)), [scoped, filter]);
  // En el mapa van solo los que están en viaje. Uno sin viaje se ve únicamente si se lo eligió en la lista.
  const shown = useMemo(() => trucks.filter((t) => t.truckId === selected || (t.tripId !== null && listed.includes(t))), [trucks, listed, selected]);
  const shownIds = shown.map((t) => t.truckId).join();
  const lines = useMemo(() => { const ids = new Set(shownIds.split(',')); return pref.trails ? trails.filter((t) => ids.has(t.truckId)) : NONE; }, [trails, shownIds, pref.trails]);
  const active = useMemo(() => places?.filter((p) => p.active) ?? NONE, [places]);
  const padding = useMemo(() => (wide ? { top: 92, right: 372, bottom: 92, left: panel || found ? 376 : 16 } : phone ? phonePadding(sheet) : { top: 84, right: 16, bottom: 300, left: 16 }), [wide, phone, panel, found, sheet]);
  const view = useRef<MapViewState | null>(null), near = useCallback(() => { const b = view.current?.bounds; return b ? { lat: (b[1] + b[3]) / 2, lon: (b[0] + b[2]) / 2 } : null; }, []);
  const onView = useCallback((v: MapViewState) => { view.current = v; }, []);
  const attach = useCallback((h: FleetMapHandle | null) => { map.current = h; setMapReady(!!h); }, []), loaded = !!live.trucks;
  // Vista inicial, una sola vez: donde están los camiones. Si no hay ninguno en viaje queda todo Paraguay.
  // Recién ingresado, el mapa abre sobre ALAS, donde quedó el acercamiento del ingreso, y de ahí va a esa vista.
  const [arriving, setArriving] = useState(entering);
  useEffect(() => {
    if (!mapReady || !arriving) return;
    let on = true; const open = (to: { x: number; y: number } | null) => { if (!on) return; uncover(to); setArriving(false); };
    if (selected || framed.current) open(null); else void map.current?.arrive(ALAS.lat, ALAS.lon, ARRIVE_ZOOM).then(async (to) => { await settled(); open(to); });
    return () => { on = false; };
  }, [mapReady]); // eslint-disable-line react-hooks/exhaustive-deps
  const entered = useRef(arriving);
  useEffect(() => {
    if (!mapReady || !loaded || arriving || framed.current) return;
    framed.current = true;
    if (selected) return;
    const ms = entered.current ? 1_700 : undefined;
    if (trucks.some((t) => t.tripId)) map.current?.fitTrucks(ms); else if (ms) map.current?.home(ms);
  }, [mapReady, loaded, arriving]); // eslint-disable-line react-hooks/exhaustive-deps
  // Al cambiar de filtro el mapa va a los camiones que quedaron.
  const filterKey = `${filter} ${provider?.id ?? ''}`, lastFilter = useRef(filterKey);
  useEffect(() => { if (lastFilter.current === filterKey) return; lastFilter.current = filterKey; if (listed.length) map.current?.fitTrucks(); }, [filterKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const input = useRef<HTMLInputElement>(null);
  const goTo = (f: Found) => { setFound(f); map.current?.flyTo(f.lat, f.lon, zoomFor(f.kind)); };
  const closePanel = () => { setPanel(null); setProvider(null); listButton.current?.querySelector('button')?.focus(); };
  useCascade(card, truck?.truckId ?? (live.trucks ? 'resumen' : ''), truck ? { x: 26 } : { y: 14 });
  const root = useRef<HTMLDivElement>(null);
  useIntro(root);
  // Seguir a un camión con la cámara. Arrastrar el mapa, o elegir otro, lo corta.
  const [follow, setFollow] = useState(false), [starting, setStarting] = useState(false), { trip: driving, fix, done } = useTracker(), own = driving?.truckId ?? null;
  const followTruck = useCallback((id: string) => { setFound(null); setSelected(id); setFollow(true); setUnfolded(false); }, []);
  useEffect(() => { if (own) followTruck(own); }, [own, followTruck]);
  // Destino: el que se está marcando para salir o el del viaje que se mira.
  const [mark, setMark] = useState<Spot | null>(null), [picking, setPicking] = useState<{ done: (s: Spot) => void } | null>(null);
  useEffect(() => { if (!starting) setPicking(null); }, [starting]);
  const goal = useMemo(() => { const lat = truck?.tripId ? truck.destinationLat : null, lon = truck?.destinationLon; return lat != null && lon != null && !active.some((p) => Math.abs(p.lat - lat) < 0.0005 && Math.abs(p.lon - lon) < 0.0005) ? { lat, lon } : null; }, [truck?.tripId, truck?.destinationLat, truck?.destinationLon, active]);
  // El teléfono del que va a salir: el mapa abre ahí, como en la app.
  const [spot, setSpot] = useState<Spot | null>(null), centred = useRef(false);
  useEffect(() => { if (!spot || !mapReady || !loaded || arriving || centred.current) return; centred.current = true; if (!selected && !trucks.some((t) => t.tripId)) map.current?.flyTo(spot.lat, spot.lon, 15); }, [spot, mapReady, loaded, arriving]); // eslint-disable-line react-hooks/exhaustive-deps
  const guide = useGuide(truck, own && truck?.truckId === own ? fix : null);
  const pin = found ? (found.home ? null : found) : mark ?? goal;
  // Enlaces de otras pantallas: ver un camión en vivo o abrir la salida. Se usan una vez.
  const [params, setParams] = useSearchParams(), wanted = params.get('camion'), begin = params.get('iniciar'), point = params.get('punto');
  // El punto de un aviso: latitud, longitud y nombre. Espera al mapa para poder volar hasta ahí.
  useEffect(() => {
    if (!point || !mapReady) return;
    const [lat, lon, ...name] = point.split(','), at = { lat: Number(lat), lon: Number(lon) };
    framed.current = true; setParams({}, { replace: true });
    if (lat && lon && Math.abs(at.lat) <= 90 && Math.abs(at.lon) <= 180) { setSelected(null); setFollow(false); goTo({ ...at, name: name.join(',') || 'Punto del aviso', kind: 'OTRO', detail: '' }); }
  }, [point, mapReady]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!wanted && !begin) return; if (wanted) followTruck(wanted); if (begin) { setBegun((n) => n + 1); if (!phone) setStarting(true); } setParams({}, { replace: true }); }, [wanted, begin, followTruck, setParams, phone]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e)) { e.preventDefault(); input.current?.focus(); }
      if (e.key === 'Escape') { if (picking) setPicking(null); else if (starting) setStarting(false); else if (found) setFound(null); else if (phone && unfolded) setUnfolded(false); else if (selected) setSelected(null); else if (provider) setProvider(null); else if (panel) closePanel(); }
    };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key);
  }, [panel, found, selected, provider, starting, picking, phone, unfolded]);
  // En el teléfono la ficha arranca plegada: lo que se quiere ver es el camión en el mapa.
  const select = (id: string | null) => { setSelected(id); setFollow(false); if (id || phone) setUnfolded(false); };
  const home = () => { setSelected(null); setFound(null); setFilter('TODOS'); setProvider(null); lastFilter.current = 'TODOS '; map.current?.home(); };
  const tabs = [{ value: 'camiones' as const, label: 'Camiones' }, ...(admin ? [{ value: 'proveedores' as const, label: 'Proveedores' }] : []), ...(me.can('dashboard.view') ? [{ value: 'resumen' as const, label: 'Resumen' }] : [])];
  const fold = { open: wide || unfolded, onToggle: () => setUnfolded((x) => !x) };
  const placeCard = found && <PlaceCard key={`${found.lat},${found.lon}`} found={found} trucks={trucks} onClose={() => setFound(null)} onSaved={(placeId, home) => setFound({ ...found, placeId, home, detail: home ? 'Casa central' : found.detail })} onTruck={(id) => { setFound(null); select(id); }} />;
  const status = <DataStatus connected={live.connected} failed={!!live.error} lastData={live.lastData} updatedAt={live.updatedAt} inTrip={trucks.some((t) => t.tripId)} />;
  return (
    <div ref={root} className="glass h-full">
      <h1 className="sr-only">Centro de control</h1>
      <MapView bare ref={attach} className="absolute inset-0" trucks={shown} selectedTruckId={selected} onSelectTruck={pinning ? undefined : select} places={active} trails={lines} pois={pois} onPickPoi={pinning ? undefined : setFound} pin={pin} me={spot} guide={guide} onPickLocation={picking ? (lat, lon) => { const { done } = picking; setPicking(null); done({ lat, lon }); } : undefined} follow={follow && !pinning} onFollowEnd={() => setFollow(false)} padding={padding} onView={onView} track={tripId ? track.data ?? null : null} stops={tripId ? trip.data?.stops ?? NONE : NONE} />

      {phone ? <PhoneControl map={map} trucks={trucks} loaded={!!live.trucks} error={live.error ? <ErrorState compact error={live.error} retry={live.refetch} /> : null} truck={truck} trip={trip.data} now={now} places={active} near={near} onSelect={select} onFollowTrip={followTruck} follow={follow} onFollow={setFollow} onHome={home}
        guide={guide} onGuide={() => { setFollow(false); map.current?.showGuide(); }} onHere={setSpot} onMark={setMark} onPicking={onPicking} sheet={sheet} onSheet={setSheet} status={status} begin={begun}
        searching={searching} top={<><SearchBox inputRef={input} trucks={trucks} places={active} near={near} onOpen={setSearching} onTruck={(id) => { setFound(null); select(id); }} onPlace={goTo} />{!searching && !found && <FilterChips trucks={scoped} value={filter} onChange={setFilter} provider={provider?.name ?? null} onClearProvider={() => setProvider(null)} />}</>}
        place={found && <div className="[&_.panel]:!bg-transparent [&_.panel]:!p-0 [&_.panel]:!shadow-none">{placeCard}</div>}
        explorer={(close) => <>
            {tabs.length > 1 && <div className="shrink-0 tira"><Segmented label="Qué ver" value={tab} options={tabs} onChange={(v) => { setTab(v); setProvider(null); }} /></div>}
            {tab === 'camiones' && <div className="mt-3 shrink-0"><FilterChips trucks={scoped} value={filter} onChange={setFilter} provider={provider?.name ?? null} onClearProvider={() => setProvider(null)} /></div>}
            <div className={cx('mt-3 flex min-h-0 flex-1 flex-col rounded-[24px] bg-(--m-card) shadow-(--m-sombra) [&>header]:hidden', tab === 'resumen' ? 'overflow-y-auto p-4' : 'overflow-hidden py-2')}>
              {tab === 'resumen' ? <Summary trucks={live.trucks} error={live.error} retry={live.refetch} open onToggle={() => { /* sin plegar */ }} onFilter={(f, p) => { setFilter(f); setProvider(p ?? null); setTab('camiones'); }} />
                : tab === 'proveedores' ? (providers.data ? <ProviderList rows={rows} trucks={trucks} openId={provider?.id ?? null} selected={selected} onClose={() => setTab('camiones')} onOpen={(p) => { setFilter('TODOS'); setProvider(p); }} onSelect={(id) => { select(id); close(); }} /> : providers.error ? <ErrorState error={providers.error} retry={providers.refetch} /> : <Loading />)
                : live.trucks ? <TruckList oneProvider={!!provider || !me.can('dashboard.view')} trucks={listed} selected={selected} onSelect={(id) => { select(id); close(); }} now={now} /> : live.error ? <ErrorState error={live.error} retry={live.refetch} /> : <Loading />}
            </div>
        </>} />
      : <section data-in="right" data-tarjeta aria-label={truck ? `Camión ${fullName(truck)}` : 'Resumen de camiones'} className={cx('panel absolute z-10 overflow-y-auto overflow-x-hidden p-5 ancho:right-4 ancho:top-1/2 ancho:max-h-[calc(100%-184px)] ancho:w-[340px] ancho:-translate-y-1/2 angosto:inset-x-4 angosto:bottom-[194px] angosto:max-h-[calc(100%-412px)]', panel && !found && 'angosto:hidden')}>
        <div ref={card}>{truck ? <TruckCard t={truck} trip={trip.data} now={now} open={fold.open} fold={<Fold {...fold} />} onBack={() => setSelected(null)} />
          : <Summary trucks={live.trucks} error={live.error} retry={live.refetch} onFilter={(f, p) => { setFilter(f); setProvider(p ?? null); setFound(null); setPanel('camiones'); }} {...fold} />}</div>
      </section>}

      {!phone && <div className="pointer-events-none absolute z-20 flex flex-col gap-2.5 [&>*]:pointer-events-auto ancho:bottom-[100px] ancho:left-4 ancho:top-[92px] ancho:w-[344px] angosto:inset-x-4 angosto:bottom-[88px] angosto:top-[76px]">
        <SearchBox inputRef={input} trucks={trucks} places={active} near={near} onOpen={setSearching} onTruck={(id) => { setFound(null); select(id); }} onPlace={goTo} />
        {!searching && <FilterChips trucks={scoped} value={filter} onChange={setFilter} provider={panel === 'proveedores' ? null : provider?.name ?? null} onClearProvider={() => setProvider(null)} />}
        {!searching && placeCard}
        {!searching && !found && panel && <Appear as="section" from={{ x: -28 }} key={panel === 'camiones' ? panel + (provider?.id ?? '') : panel} id="camiones" aria-label={panel === 'proveedores' ? 'Proveedores' : 'Lista de camiones'} className="panel flex min-h-0 flex-col overflow-hidden">
          {panel === 'proveedores' ? (providers.data ? <ProviderList rows={rows} trucks={trucks} openId={provider?.id ?? null} selected={selected} onClose={closePanel} onOpen={(p) => { setSelected(null); setFilter('TODOS'); setProvider(p); }} onSelect={(id) => { select(id === selected ? null : id); if (!wide) setPanel(null); }} /> : providers.error ? <ErrorState error={providers.error} retry={providers.refetch} /> : <Loading />)
            : <>
              <header className="flex items-center justify-between py-1.5 pl-5 pr-2"><h2 className="eyebrow">Camiones · {listed.length}</h2><IconButton label="Cerrar lista" onClick={closePanel}><X size={17} aria-hidden /></IconButton></header>
              {live.trucks ? <TruckList oneProvider={!!provider} trucks={listed} selected={selected} onSelect={(id) => { select(id === selected ? null : id); if (!wide) setPanel(null); }} now={now} /> : live.error ? <ErrorState error={live.error} retry={live.refetch} /> : <Loading />}
            </>}
        </Appear>}
      </div>}

      {!phone && <Drive guide={guide} onGuide={() => { setFollow(false); map.current?.showGuide(); }} picking={!!picking} onMark={setMark} onPickOnMap={(done) => setPicking({ done })} onCancelPick={() => setPicking(null)} trucks={trucks} selected={truck} open={starting} onOpen={setStarting} onFollowTrip={followTruck} follow={follow} onFollow={setFollow} />}

      {!phone && <div className="pointer-events-none absolute inset-x-0 bottom-7 z-40 flex justify-center gap-2 px-2 [&>*]:pointer-events-auto">
        <div data-in="up" role="toolbar" aria-label="Mapa" className="panel flex items-center p-1.5">
          <BarButton label="Acercar" icon={<Plus size={18} aria-hidden />} onClick={() => map.current?.zoomIn()} /><BarButton label="Alejar" icon={<Minus size={18} aria-hidden />} onClick={() => map.current?.zoomOut()} /><BarLine />
          <span className="flex max-md:hidden"><BarButton label="Girar a la izquierda" icon={<RotateCcw size={18} aria-hidden />} onClick={() => map.current?.rotate(-30)} /><BarButton label="Girar a la derecha" icon={<RotateCw size={18} aria-hidden />} onClick={() => map.current?.rotate(30)} /></span><LayersButton /><BarLine />
          <div ref={listButton} className="flex gap-1">{([...(admin ? [['proveedores', 'Proveedores', Building2] as const] : []), ['camiones', 'Camiones', TruckIcon] as const]).map(([id, label, Icon]) => { const on = panel === id && !found; return (
            <button key={id} type="button" aria-expanded={on} onClick={() => { if (on) closePanel(); else { setFound(null); setProvider(null); setPanel(id); } }} className={cx('flex h-10 items-center gap-2 rounded-xl px-3.5 text-body font-semibold transition-colors', on ? 'bg-brand-50 text-brand-700' : 'text-ink-600 hover:bg-brand-50 hover:text-brand-700')}><Icon size={18} aria-hidden /><span className="max-md:sr-only">{label}</span></button>); })}</div>
          <BarButton primary label="Inicio: ver Paraguay" icon={<House size={18} aria-hidden />} onClick={home} className="ml-1">Inicio</BarButton>
        </div>
        <div data-in="up" role="group" aria-label="Tipo de mapa" className="panel flex items-center p-1.5 max-md:hidden"><StyleButtons /></div>
      </div>}
      {!phone && <div className={cx('absolute z-10 ancho:bottom-7 ancho:right-4 angosto:left-4 angosto:top-[222px]', panel && !found && 'angosto:hidden')}>{status}</div>}
    </div>
  );
}
