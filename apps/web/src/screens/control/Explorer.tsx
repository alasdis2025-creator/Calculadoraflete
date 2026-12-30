import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, BookmarkPlus, Building2, Fuel, Hospital, House, Layers, MapPin, Route as RouteIcon, Search, Shield, Signpost, Truck as TruckIcon, Utensils, Warehouse, Wrench, X, type LucideIcon } from 'lucide-react';
import type { PlaceKind } from '@alas/core/types';
import { matches, sizeOf, type Filter, nameOf, under } from '../../lib/fleet.ts';
import { finds } from '../../lib/search.ts';
import { int, km } from '../../lib/format.ts';
import { GEO_KIND, nearestTrucks, useGeoSearch, type GeoKind } from '../../lib/geo.ts';
import { PLACE_KIND } from '../../lib/labels.ts';
import { setMapView, useMapPref } from '../../lib/mapview.ts';
import { refresh } from '../../lib/queries.ts';
import { api, useMe } from '../../lib/session.tsx';
import type { LiveTruck, PlaceRow, PoiKind } from '../../lib/types.ts';
import { POI, POI_KINDS } from '../../map/pois.ts';
import { TRUCK_STATUS, truckStatus } from '../../map/truck-status.ts';
import { BarButton } from '../../ui/MapView.tsx';
import { Button, cx, ErrorState, IconButton, Popover, Select, useDebounced } from '../../ui/kit.tsx';
import { Appear, Num, useAppear, useCascade, useMarker } from '../../ui/motion.tsx';
import { TruckGlyph, truckColor } from '../../ui/TruckGlyph.tsx';
import { ChatAvatar } from '../../chat/ChatAvatar.tsx';
import { usePhone } from '../../ui/phone.ts';
import { toast } from '../../ui/toast.tsx';

/** Lo que se eligió en el buscador o tocando un punto del mapa. `placeId`: ya es un lugar de ALAS. */
export interface Found { name: string; kind: GeoKind; detail: string; lat: number; lon: number; placeId?: string; /** La casa central. */ home?: boolean }

const ICON: Record<GeoKind, LucideIcon> = { CIUDAD: Building2, PUEBLO: Building2, BARRIO: House, CALLE: Signpost, DIRECCION: MapPin, OTRO: MapPin, COMBUSTIBLE: Fuel, TALLER: Wrench, SALUD: Hospital, POLICIA: Shield, COMIDA: Utensils };
const colorOf = (k: GeoKind) => (k in POI ? POI[k as PoiKind].color : '#0D5B83');
const Tile = ({ icon: Icon, color }: { icon: LucideIcon; color: string }) => <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl" style={{ color, background: `${color}17` }}><Icon size={17} /></span>;

// ───────── Buscador ─────────
interface Row { key: string; group: string; title: string; note: string; tile: ReactNode; pick: () => void }
export function SearchBox({ trucks, places, near, onTruck, onPlace, inputRef, onOpen }: { trucks: LiveTruck[]; places: readonly PlaceRow[]; near: () => { lat: number; lon: number } | null; onTruck: (id: string) => void; onPlace: (f: Found) => void; inputRef: RefObject<HTMLInputElement | null>; onOpen: (open: boolean) => void }) {
  const phone = usePhone(), [text, setText] = useState(''), [at, setAt] = useState(0), id = useId(), q = text.trim().toLowerCase(), open = q.length >= 2;
  const debounced = useDebounced(q, 180), geo = useGeoSearch(debounced, near), waiting = debounced !== q || geo.isFetching;
  useEffect(() => { onOpen(open); }, [open, onOpen]);
  const done = () => { setText(''); inputRef.current?.blur(); };
  const rows = useMemo((): Row[] => {
    if (!open) return [];
    const has = (...s: (string | null | undefined)[]) => s.some((x) => x?.toLowerCase().includes(q));
    return [
      ...trucks.filter((t) => finds(q, t.truckName, t.plate, t.driverName, t.providerName, t.tripCode)).slice(0, 4).map((t): Row => ({ key: t.truckId, group: 'Camiones', title: nameOf(t), note: under(t, t.driverName, t.providerName), tile: <Tile icon={TruckIcon} color={t.tripId ? TRUCK_STATUS[truckStatus(t)].color : '#5B6B7C'} />, pick: () => { onTruck(t.truckId); done(); } })),
      ...places.filter((p) => has(p.name, p.address)).slice(0, 4).map((p): Row => ({ key: p.id, group: 'Lugares ALAS', title: p.name, note: PLACE_KIND[p.kind], tile: <Tile icon={p.kind === 'CENTRAL' ? House : Warehouse} color="#0D5B83" />, pick: () => { onPlace({ name: p.name, kind: 'OTRO', detail: PLACE_KIND[p.kind], lat: p.lat, lon: p.lon, placeId: p.id, home: p.kind === 'CENTRAL' }); done(); } })),
      ...(geo.data?.items ?? []).filter((p) => !places.some((x) => Math.abs(x.lat - p.lat) < 0.0008 && Math.abs(x.lon - p.lon) < 0.0008 && has(x.name))).map((p): Row => ({ key: `g${p.id}`, group: 'Paraguay', title: p.name, note: [GEO_KIND[p.kind], p.detail].filter(Boolean).join(' · '), tile: <Tile icon={ICON[p.kind]} color={colorOf(p.kind)} />, pick: () => { onPlace(p); done(); } })),
    ];
  }, [open, q, trucks, places, geo.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setAt(0); }, [q]);
  const active = Math.min(at, rows.length - 1);
  useEffect(() => { if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active, open, id]);
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (rows.length) setAt((active + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length); }
    if (e.key === 'Enter') { e.preventDefault(); rows[active]?.pick(); }
    if (e.key === 'Escape') { e.stopPropagation(); if (text) setText(''); else inputRef.current?.blur(); }
  };
  const results = useRef<HTMLUListElement>(null);
  useAppear(results, { select: ':scope > li', from: { y: 10 }, each: 0.03 });
  return (
    <div data-in="left" className="panel flex min-h-14 shrink flex-col overflow-hidden !rounded-[18px] transition-shadow focus-within:shadow-[0_0_0_2px_#17729E,var(--e3)]" onKeyDown={key}>
      <div className="flex h-14 shrink-0 items-center gap-3 pl-2 pr-2">
        <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-linear-to-b from-brand-500 to-brand-700 text-white">{open && waiting ? <LoaderCircle size={18} className="animate-spin" /> : phone && !open ? <img src="/marca-alas.png" alt="" className="h-[18px] w-auto" /> : <Search size={18} />}</span>
        <input ref={inputRef} type="text" role="combobox" aria-label="Buscar en el mapa" aria-expanded={open} aria-controls={`${id}-lista`} aria-autocomplete="list" aria-activedescendant={open && rows.length ? `${id}-${active}` : undefined} autoComplete="off" spellCheck={false}
          placeholder="Ciudad, dirección o camión" value={text} onChange={(e) => setText(e.target.value)} className="h-full min-w-0 flex-1 bg-transparent text-sm max-md:text-base text-ink-900 outline-none placeholder:text-ink-500" />
        {text ? <IconButton label="Borrar" onClick={() => { setText(''); inputRef.current?.focus(); }}><X size={16} aria-hidden /></IconButton> : <kbd aria-hidden className="mr-1.5 grid h-6 w-6 place-items-center rounded-lg bg-ink-100 text-caption font-semibold text-ink-500 angosto:hidden">/</kbd>}
      </div>
      {open && <div className="min-h-0 overflow-y-auto border-t border-ink-100">
        <ul ref={results} id={`${id}-lista`} role="listbox" aria-label="Resultados" className="p-1.5">
          {rows.map((r, i) => <li key={r.key} role="presentation">
            {r.group !== rows[i - 1]?.group && <p className="eyebrow px-2.5 pb-1 pt-2">{r.group}</p>}
            <div id={`${id}-${i}`} role="option" aria-selected={i === active} onPointerMove={() => { if (i !== active) setAt(i); }} onPointerDown={(e) => e.preventDefault()} onClick={r.pick} className={cx('flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-1.5 transition-colors', i === active && 'bg-brand-50')}>
              {r.tile}<span className="min-w-0 flex-1"><b className="block truncate text-body font-semibold text-ink-900">{r.title}</b><span className="block truncate text-meta text-ink-500">{r.note}</span></span>
            </div>
          </li>)}
        </ul>
        {geo.error ? <div className="px-3 pb-3"><ErrorState compact error={geo.error} retry={geo.refetch} /></div>
          : geo.data && !geo.data.ready ? <p className="px-4 pb-3 text-meta text-ink-500">Base de lugares sin instalar</p>
          : !rows.length && <p role="status" className="px-4 pb-4 pt-1 text-body text-ink-500">{waiting ? 'Buscando…' : 'Sin resultados'}</p>}
      </div>}
    </div>
  );
}

// ───────── Filtros ─────────
const FILTERS: { value: Filter; label: string; color?: string }[] = [
  { value: 'TODOS', label: 'Todos' }, { value: 'EN_VIAJE', label: 'En viaje', color: 'var(--accent)' }, { value: 'EN_MOVIMIENTO', label: 'En movimiento', color: TRUCK_STATUS.EN_MOVIMIENTO.color },
  { value: 'DETENIDO', label: 'Detenidos', color: TRUCK_STATUS.DETENIDO.color }, { value: 'SIN_SENAL_GPS', label: 'Sin GPS', color: TRUCK_STATUS.SIN_SENAL_GPS.color }, { value: 'SIN_CONEXION', label: 'Sin internet', color: TRUCK_STATUS.SIN_CONEXION.color },
];
/** Filtran la lista y también el mapa. La marca se desliza de una opción a otra. */
export function FilterChips({ trucks, value, onChange, provider, onClearProvider }: { trucks: LiveTruck[]; value: Filter; onChange: (f: Filter) => void; provider: string | null; onClearProvider: () => void }) {
  const box = useRef<HTMLDivElement>(null), mark = useRef<HTMLSpanElement>(null);
  const counts = useMemo(() => FILTERS.map((f) => trucks.filter((t) => matches(t, f.value)).length), [trucks]);
  // Solo lo que hay: nada en cero, ni "En viaje", que es la suma de los demás.
  const shown = FILTERS.map((f, i) => ({ ...f, n: counts[i]! })).filter((f) => f.value === 'TODOS' || f.value === value || (f.n > 0 && f.value !== 'EN_VIAJE'));
  useMarker(box, mark, `${value} ${provider ?? ''} ${shown.map((f) => f.value).join()}`);
  // Una sola opción no filtra nada: en el teléfono no ocupa lugar.
  const alone = shown.length < 2;
  return (
    <div data-in="left" className="flex shrink-0 flex-col items-start gap-2">
      <div ref={box} role="group" aria-label="Qué camiones mostrar" className={cx('panel relative flex w-full gap-0.5 overflow-x-auto !rounded-[18px] p-1.5 [scrollbar-width:none] max-md:p-1', alone && 'max-md:hidden')}>
        <span ref={mark} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 rounded-xl bg-linear-to-b from-brand-500 to-brand-700 shadow-pill" />
        {shown.map((f) => { const on = f.value === value; return (
          <button key={f.value} type="button" aria-pressed={on} onClick={() => onChange(on ? 'TODOS' : f.value)} className={cx('relative flex h-[52px] min-w-[80px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 transition-[color,background-color,scale] duration-200 active:scale-95 max-md:h-10 max-md:min-w-max max-md:flex-row max-md:gap-1.5 max-md:!rounded-[14px] max-md:px-3', on ? 'text-white' : 'text-ink-600 hover:bg-tint hover:text-brand-700')}>
            <span className={cx('flex items-center gap-1.5 text-[18px] font-semibold leading-none tabular-nums max-md:text-[15px]', !on && 'text-ink-900')}>{f.color && <i aria-hidden className={cx('h-2 w-2 rounded-full', on && 'ring-2 ring-white/80')} style={{ background: f.color }} />}<Num value={f.n} format={int} /></span>
            <span className="whitespace-nowrap text-caption font-medium max-md:text-meta">{f.label}</span>
          </button>); })}
      </div>
      {provider && <button type="button" onClick={onClearProvider} aria-label={`Quitar filtro ${provider}`} className="flex h-9 max-w-full items-center gap-1.5 rounded-full bg-white pl-3.5 pr-2.5 text-meta font-semibold text-brand-700 shadow-e2 transition-colors hover:bg-brand-50"><span className="truncate">{provider}</span><X size={14} aria-hidden /></button>}
    </div>
  );
}

// ───────── Capas ─────────
function Toggle({ on, label, icon: Icon, onClick }: { on: boolean; label: string; icon: LucideIcon; onClick: () => void }) {
  return (
    <button data-a type="button" role="switch" aria-checked={on} onClick={onClick} className={cx('flex h-11 w-full items-center gap-3 rounded-xl px-2 text-left text-body font-medium max-md:h-[52px] max-md:px-0 max-md:text-sm transition-colors hover:bg-brand-50', on ? 'text-ink-900' : 'text-ink-600')}>
      <span aria-hidden className={cx('grid h-8 w-8 shrink-0 place-items-center rounded-lg transition-colors duration-200', on ? 'bg-brand-600 text-white' : 'bg-brand-50 text-brand-700')}><Icon size={17} /></span>
      <span className="flex-1">{label}</span>
      <span aria-hidden className={cx('h-5 w-9 rounded-full p-0.5 transition-colors duration-200 max-md:h-6 max-md:w-10', on ? 'bg-brand-600' : 'bg-ink-300')}><i className={cx('block h-4 w-4 rounded-full bg-white shadow-e1 max-md:h-5 max-md:w-5 transition-transform duration-300 ease-[cubic-bezier(.34,1.56,.64,1)]', on && 'translate-x-4')} /></span>
    </button>
  );
}
/** Puntos de interés, para la hoja del teléfono. */
export function PoiList() {
  const { pois } = useMapPref();
  return <div className="mt-1 grid grid-cols-1 border-t border-ink-100 pt-1">{POI_KINDS.map((k) => <Toggle key={k} on={pois.includes(k)} label={POI[k].label} icon={ICON[k]} onClick={() => setMapView({ pois: pois.includes(k) ? pois.filter((x) => x !== k) : [...pois, k] })} />)}</div>;
}
function LayerList() {
  const { trails, pois } = useMapPref(), box = useRef<HTMLDivElement>(null);
  useCascade(box, 0, { x: -14 });
  return (
    <div ref={box}>
      <Toggle on={trails} label="Recorridos en vivo" icon={RouteIcon} onClick={() => setMapView({ trails: !trails })} />
      <hr className="my-1 border-ink-100" />
      {POI_KINDS.map((k) => <Toggle key={k} on={pois.includes(k)} label={POI[k].label} icon={ICON[k]} onClick={() => setMapView({ pois: pois.includes(k) ? pois.filter((x) => x !== k) : [...pois, k] })} />)}
    </div>
  );
}
export function LayersButton() {
  return <Popover label="Capas del mapa" up align="left" className="w-64 p-2" button={({ open, props }) => <BarButton label="Capas del mapa" pressed={open} icon={<Layers size={18} aria-hidden />} {...props} />}>{() => <LayerList />}</Popover>;
}

// ───────── Destino ─────────
function SavePlace({ found, onSaved }: { found: Found; onSaved: (id: string, home: boolean) => void }) {
  const qc = useQueryClient(), [kind, setKind] = useState<PlaceKind | null>(null);
  const save = useMutation({
    mutationFn: (k: PlaceKind) => api.post<PlaceRow>('/places', { name: found.name, kind: k, lat: found.lat, lon: found.lon, address: found.detail || null }),
    onSuccess: (p) => { toast(p.kind === 'CENTRAL' ? 'Casa de ALAS marcada' : 'Lugar guardado'); onSaved(p.id, p.kind === 'CENTRAL'); void refresh(qc, 'catalog'); },
  });
  if (!kind) return <div className="flex gap-2"><Button className="flex-1" icon={<BookmarkPlus size={15} aria-hidden />} onClick={() => setKind('CLIENTE')}>Guardar lugar</Button><Button className="flex-1" icon={<House size={15} aria-hidden />} onClick={() => setKind('CENTRAL')}>Es nuestra casa</Button></div>;
  return <Appear className="space-y-2"><div className="flex gap-2"><Select aria-label="Tipo de lugar" value={kind} onChange={(e) => setKind(e.target.value as PlaceKind)} options={Object.entries(PLACE_KIND).map(([value, label]) => ({ value, label }))} /><Button kind="primary" busy={save.isPending} onClick={() => save.mutate(kind)}>Guardar</Button></div>{save.error && <ErrorState compact error={save.error} />}</Appear>;
}
export function PlaceCard({ found, trucks, onTruck, onClose, onSaved }: { found: Found; trucks: LiveTruck[]; onTruck: (id: string) => void; onClose: () => void; onSaved: (id: string, home: boolean) => void }) {
  const me = useMe(), near = useMemo(() => nearestTrucks(trucks, found), [trucks, found]), box = useRef<HTMLDivElement>(null);
  useCascade(box, 0);
  return (
    <Appear as="section" from={{ x: -28 }} aria-label={`Destino: ${found.name}`} className="panel min-h-0 overflow-y-auto p-4"><div ref={box}>
      <header data-a className="flex items-start gap-3">{found.home ? <ChatAvatar office /> : <Tile icon={found.placeId ? Warehouse : ICON[found.kind]} color={colorOf(found.kind)} />}<div className="min-w-0 flex-1"><h2 className="break-words text-[15px] font-semibold leading-snug text-ink-900">{found.name}</h2><p className="text-meta text-ink-500">{found.placeId ? found.detail : [GEO_KIND[found.kind], found.detail].filter(Boolean).join(' · ')}</p></div><IconButton label="Cerrar destino" className="-mr-1.5 -mt-1.5" onClick={onClose}><X size={16} aria-hidden /></IconButton></header>
      {near.length > 0 && <><h3 className="eyebrow mt-4" title="Distancia en línea recta">Más cerca · línea recta</h3>
        <ul className="-mx-2 mt-1">{near.map(({ truck: t, meters }) => <li key={t.truckId} data-a><button type="button" onClick={() => onTruck(t.truckId)} className="flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2 text-left text-body transition-colors hover:bg-tint">
          <TruckGlyph size={sizeOf(t)} color={truckColor(t)} height={14} /><b className="min-w-0 truncate font-semibold text-ink-900">{nameOf(t)}</b><span className="min-w-[64px] flex-1 truncate text-meta text-ink-500">{t.tripId ? TRUCK_STATUS[truckStatus(t)].label : 'Sin viaje'}</span><span className="tabular-nums text-ink-700">{km(meters)}</span>
        </button></li>)}</ul></>}
      {me.can('catalog.edit') && !found.placeId && <div className="mt-3"><SavePlace key={`${found.lat},${found.lon}`} found={found} onSaved={onSaved} /></div>}
    </div></Appear>
  );
}
