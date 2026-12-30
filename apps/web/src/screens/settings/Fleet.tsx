import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { Building2, IdCard, Layers, Link2, Minus, Pencil, Phone, Plus, Truck as TruckIcon, UserRound, X } from 'lucide-react';
import { boardOf, movesFor, UNIT, unitErrors, unitsBody, type Unit } from '../../lib/board.ts';
import { errorText } from '../../lib/api.ts';
import type { FieldDef } from '../../lib/form.ts';
import { byName, nameOf, named, plateOf, sizeOf } from '../../lib/fleet.ts';
import { options, TRUCK_STATE, VEHICLE } from '../../lib/labels.ts';
import { useKeep } from '../../lib/pending.ts';
import { refresh, useCatalog, useOptions } from '../../lib/queries.ts';
import { useMe } from '../../lib/session.tsx';
import type { Driver, Provider, Truck } from '../../lib/types.ts';
import { ChatAvatar } from '../../chat/ChatAvatar.tsx';
import { TruckPreview } from '../../map/TruckPreview.tsx';
import { Badge, Button, cx, Empty, ErrorState, Field, IconButton, Input, Loading, Segmented, Select, useMedia } from '../../ui/kit.tsx';
import { FormDialog } from '../../ui/dialog.tsx';
import { gsap, Leave, reduced, reveal, useAppear, useLeave } from '../../ui/motion.tsx';
import { toast } from '../../ui/toast.tsx';
import { Plate } from '../../ui/TruckGlyph.tsx';
import { CatalogForm, FindBox } from './Catalog.tsx';
import { Drivers } from './Drivers.tsx';
import { driverFields, PROVIDER_FIELDS, truckFields } from './fields.ts';
import { FleetSearch, type FleetHit } from './FleetSearch.tsx';
import { PriceDialog, PriceTag } from './Price.tsx';
import { Trucks } from './Trucks.tsx';

type View = 'tablero' | 'camiones' | 'conductores';
const ADD: { kind: 'new' | 'newTruck' | 'newDriver'; label: string; view: View }[] = [{ kind: 'new', label: 'Proveedor', view: 'tablero' }, { kind: 'newTruck', label: 'Camión', view: 'camiones' }, { kind: 'newDriver', label: 'Conductor', view: 'conductores' }];
/** Al crear ya viene elegido el proveedor que se está mirando. */
const within = (fields: FieldDef[], providerId: string | undefined): FieldDef[] => (providerId ? fields.map((f) => (f.key === 'providerId' ? { ...f, initial: providerId } : f)) : fields);
type Editing = { kind: 'provider'; row: Provider } | { kind: 'truck'; row: Truck } | { kind: 'driver'; row: Driver } | { kind: 'price'; row: Truck } | { kind: 'new' | 'newTruck' | 'newDriver' } | { kind: 'more'; provider: Provider };
/** Proveedores: a la izquierda quiénes son, a la derecha su flota. Cada conductor se une a su camión arrastrándolo o tocando uno y otro. */
export function Fleet() {
  const me = useMe(), canEdit = me.can('catalog.edit'), wide = useMedia('(min-width: 1180px)');
  const providers = useCatalog('providers'), trucks = useCatalog('trucks'), drivers = useCatalog('drivers'), users = useCatalog('users', me.can('users.view')).data;
  const [picked, setPicked] = useState(''), [editing, setEditing] = useState<Editing | null>(null), [wanted, setWanted] = useState(''), close = () => setEditing(null);
  const list = useMemo(() => [...(providers.data ?? [])].sort((a, b) => Number(b.active) - Number(a.active)), [providers.data]), current = list.find((p) => p.id === picked) ?? list[0];
  // El recién creado queda elegido en cuanto llega la lista nueva.
  useEffect(() => { const p = wanted && list.find((x) => x.legalName === wanted); if (p) { setPicked(p.id); setWanted(''); } }, [list, wanted]);
  const active = useOptions(providers.data?.filter((p) => p.active), (p) => p.legalName), accounts = useOptions(users?.filter((u) => u.role === 'CONDUCTOR'), (u) => `${u.fullName} (${u.username})`);
  const error = providers.error ?? trucks.error ?? drivers.error, ready = providers.data && trucks.data && drivers.data, rail = useRef<HTMLUListElement>(null);
  useAppear(rail, { from: { x: -14 }, each: 0.035 });
  const [params, setParams] = useSearchParams(), ver = params.get('ver'), view: View = ver === 'camiones' || ver === 'conductores' ? ver : 'tablero', [find, setFind] = useState('');
  const show = (v: View, text = '') => { setFind(text); setParams(v === 'tablero' ? {} : { ver: v }, { replace: true }); };
  const [spot, setSpot] = useState<{ id: string } | null>(null);
  const goTo = (h: FleetHit) => { setPicked(h.providerId); setSpot(h.ficha ? { id: h.ficha } : null); };
  // El elegido queda a la vista en la lista, venga de donde venga.
  useEffect(() => { reveal(rail.current?.querySelector('[aria-pressed=true]')); }, [picked]);
  const home = current?.active ? current.id : undefined;
  const summary = (p: Provider) => { const b = boardOf(p.id, trucks.data ?? [], drivers.data ?? []); return { b, text: `${b.trucks.length} ${b.trucks.length === 1 ? 'camión' : 'camiones'} · ${b.drivers.length} ${b.drivers.length === 1 ? 'conductor' : 'conductores'}` }; };
  return (
    <>
      <header data-part className="relative z-20 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2.5">
        <h2 className="sr-only">Proveedores</h2>
        <div className="max-w-full max-md:w-full [&>div]:flex-nowrap max-md:[&_button]:flex-1 max-md:[&_button]:px-1 md:[&_button]:min-h-9 md:[&_button]:px-3.5 md:[&_button]:text-body"><Segmented<View> label="Ver" value={view} onChange={show} options={[{ value: 'tablero', label: 'Proveedores', count: providers.data?.length }, { value: 'camiones', label: 'Ver camiones', count: trucks.data?.length }, { value: 'conductores', label: 'Ver conductores', count: drivers.data?.length }]} /></div>
        {view === 'tablero' ? ready && <FleetSearch providers={list} trucks={trucks.data!} drivers={drivers.data!} onPick={goTo} /> : <FindBox label={`Buscar en ${view}`} value={find} onChange={setFind} />}
        {canEdit && <div role="group" aria-label="Añadir" className="ml-auto flex gap-2 max-md:order-first max-md:w-full max-md:gap-1.5">{ADD.map(({ kind, label, view: at }) => (
          <Button key={kind} kind={at === view ? 'primary' : 'secondary'} title={`Añadir ${label.toLowerCase()}`} disabled={kind !== 'new' && !active.length} icon={<Plus size={16} aria-hidden />} onClick={() => setEditing({ kind })} className="max-md:flex-1 max-md:!gap-1 max-md:!px-1">{label}</Button>))}</div>}
      </header>
      {view === 'camiones' ? <Trucks find={find} /> : view === 'conductores' ? <Drivers find={find} /> : error && !ready ? <div className="card"><ErrorState error={error} retry={() => { void providers.refetch(); void trucks.refetch(); void drivers.refetch(); }} /></div> : !ready ? <div className="card"><Loading rows={8} /></div>
        : !current ? <div className="card"><Empty title="Sin proveedores" icon={<Building2 size={20} />} /></div> : (
          <Leave className={cx('min-h-0 flex-1', wide ? 'grid grid-cols-[272px_minmax(0,1fr)] gap-4' : 'flex flex-col gap-3')}>
            {wide ? <ul ref={rail} className="min-h-0 space-y-1.5 overflow-y-auto pb-2 pr-1">{list.map((p) => { const { b, text } = summary(p), on = p.id === current.id, missing = b.alone.length + b.free.length; return (
              <li key={p.id}><button type="button" aria-pressed={on} onClick={() => setPicked(p.id)} className={cx('flex w-full items-center gap-3 rounded-2xl p-3 text-left transition duration-200 active:scale-[.98]', on ? 'bg-white shadow-e2 ring-1 ring-brand-200' : 'hover:bg-white/60', !p.active && 'opacity-55')}>
                <ChatAvatar small className="!h-10 !w-10 !rounded-xl" /><span className="min-w-0 flex-1"><b className="block truncate font-semibold text-ink-900">{p.legalName}</b><span className="block truncate text-meta text-ink-500">{p.active ? text : 'Inactivo'}</span></span>
                {p.active && missing > 0 && <span title="Falta unir" className="grid h-5 min-w-5 place-items-center rounded-full bg-amber-100 px-1 text-caption font-bold tabular-nums text-amber-900">{missing}<span className="sr-only"> sin unir</span></span>}</button></li>); })}</ul>
              : <Select aria-label="Proveedor" value={current.id} onChange={(e) => setPicked(e.target.value)} options={list.map((p) => ({ value: p.id, label: p.legalName, note: p.active ? summary(p).text : 'Inactivo', icon: <Building2 size={16} /> }))} className="!min-h-12 font-semibold" />}
            <Board key={current.id} provider={current} trucks={trucks.data!} drivers={drivers.data!} canEdit={canEdit} edit={setEditing} show={show} spot={spot} />
          </Leave>)}
      {editing?.kind === 'new' && <SetupForm onClose={close} onDone={setWanted} />}
      {editing?.kind === 'newTruck' && <CatalogForm name="trucks" title="Nuevo camión" icon={<TruckIcon size={19} />} row={null} fields={within(truckFields(active, !!me.odometer), home)} onClose={close} />}
      {editing?.kind === 'newDriver' && <CatalogForm name="drivers" title="Nuevo conductor" icon={<IdCard size={19} />} row={null} fields={within(driverFields(active, accounts), home)} onClose={close} />}
      {editing?.kind === 'more' && <SetupForm provider={editing.provider} onClose={close} />}
      {editing?.kind === 'price' && <PriceDialog truck={editing.row} onClose={close} />}
      {editing?.kind === 'provider' && <CatalogForm name="providers" title={`Editar ${editing.row.legalName}`} icon={<Building2 size={19} />} row={editing.row} fields={PROVIDER_FIELDS} onClose={close} />}
      {editing?.kind === 'truck' && <CatalogForm name="trucks" title={`Editar ${nameOf(named(editing.row))}`} icon={<Pencil size={19} />} row={editing.row} fields={truckFields(active, !!me.odometer)} onClose={close} />}
      {editing?.kind === 'driver' && <CatalogForm name="drivers" title={`Editar ${editing.row.fullName}`} icon={<UserRound size={19} />} row={editing.row} fields={driverFields(active, accounts)} onClose={close} />}
    </>
  );
}

interface Hold { driverId: string; from: string | null }
const FREE = 'libres', TILE = 'grid min-w-[74px] rounded-xl px-3 py-1.5 text-center', TILE_N = 'text-xl font-light leading-tight tabular-nums', TILE_K = 'text-caption font-semibold text-ink-500';
function Board({ provider, trucks, drivers, canEdit, edit, show, spot }: { /** Lo que se buscó: se muestra y se señala un momento. */ spot: { id: string } | null; show: (v: View, text: string) => void; provider: Provider; trucks: Truck[]; drivers: Driver[]; canEdit: boolean; edit: (e: Editing) => void }) {
  const qc = useQueryClient(), save = useKeep(), b = useMemo(() => boardOf(provider.id, trucks, drivers), [provider.id, trucks, drivers]), byId = useMemo(() => new Map(b.drivers.map((d) => [d.id, d])), [b]);
  const [hold, setHold] = useState<Hold | null>(null), [waiting, setWaiting] = useState<string | null>(null), [over, setOver] = useState<string | null>(null), [busy, setBusy] = useState(false), box = useRef<HTMLElement>(null), dragged = useRef(false);
  useAppear(box, { select: '[data-ficha]', from: { y: 16, scale: 0.97 }, each: 0.04 }); useLeave(box);
  const units = useMemo(() => [...b.trucks].sort((x, y) => byName(named(x), named(y))), [b.trucks]);
  useEffect(() => {
    const el = spot && box.current?.querySelector<HTMLElement>(`[data-ficha="${spot.id}"]`);
    if (!el) return;
    // Los precios llegan un instante después y agrandan las tarjetas: se vuelve a acomodar.
    const grown = new ResizeObserver(() => reveal(el, true)), stop = setTimeout(() => grown.disconnect(), 1500);
    grown.observe(el.parentElement!);
    el.animate([{ outline: '3px solid #17729E', outlineOffset: '2px' }, { outline: '3px solid #17729E', outlineOffset: '2px', offset: 0.6 }, { outline: '3px solid transparent', outlineOffset: '8px' }], { duration: 2600, easing: 'ease-out' });
    return () => { clearTimeout(stop); grown.disconnect(); };
  }, [spot]);
  const joined = b.trucks.length - b.alone.length;

  const join = async (h: Hold, to: string | null) => {
    setHold(null); setWaiting(null); setOver(null);
    const moves = movesFor(h.driverId, h.from, to);
    if (!moves.length || busy) return;
    setBusy(true);
    const before = new Map(trucks.map((t) => [t.id, t]));
    // Se ve al instante; si el servidor no lo acepta, vuelve a como estaba.
    qc.setQueryData<Truck[]>(['catalog', 'trucks'], (old) => old?.map((t) => { const m = moves.find((x) => x.truckId === t.id); return m ? { ...t, driverId: m.driverId, driverName: m.driverId ? byId.get(m.driverId)?.fullName ?? null : null } : t; }));
    if (to && !reduced()) requestAnimationFrame(() => { const el = box.current?.querySelector(`[data-ficha="${to}"]`); if (el) gsap.fromTo(el, { scale: 1.045 }, { scale: 1, duration: 0.6, ease: 'elastic.out(1,.5)', clearProps: 'transform' }); });
    try {
      for (const m of moves) { const t = before.get(m.truckId)!; await save({ method: 'post', path: `/trucks/${t.id}/assign`, body: { driverId: m.driverId, providerId: provider.id }, label: `Asignar ${nameOf(named(t))}`, was: { list: '/trucks', id: t.id, values: { driverId: t.driverId, providerId: t.providerId } } }, to ? 'Unidos' : 'Conductor libre', ...(m === moves.at(-1) ? ['catalog', 'live'] : [])); }
    } catch (e) { toast(errorText(e)); await refresh(qc, 'catalog'); } finally { setBusy(false); }
  };
  const tapDriver = (h: Hold) => { if (dragged.current) return; if (waiting && !h.from) void join(h, waiting); else setHold(hold?.driverId === h.driverId ? null : h); };
  const tapSlot = (truckId: string) => { if (dragged.current) return; if (hold) void join(hold, truckId); else setWaiting(waiting === truckId ? null : truckId); };

  // Con el mouse se arrastra; con el dedo se toca, así la lista se sigue desplazando.
  const lift = useRef<(() => void) | null>(null);
  useEffect(() => () => lift.current?.(), []);
  const drag = (h: Hold) => (e: ReactPointerEvent<HTMLElement>) => {
    dragged.current = false;
    if (!canEdit || e.button || e.pointerType === 'touch' || (e.target as Element).closest('[data-quitar]')) return;
    const chip = e.currentTarget, r = chip.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top, x0 = e.clientX, y0 = e.clientY;
    let ghost: HTMLElement | null = null, target: string | null = null;
    const at = (x: number, y: number) => (document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-destino]')?.dataset['destino'] ?? null);
    const move = (m: PointerEvent) => {
      if (!ghost) {
        if (Math.hypot(m.clientX - x0, m.clientY - y0) < 6) return;
        dragged.current = true; ghost = chip.cloneNode(true) as HTMLElement; ghost.setAttribute('aria-hidden', 'true');
        ghost.style.cssText = `position:fixed;left:0;top:0;width:${r.width}px;z-index:80;pointer-events:none;cursor:grabbing;box-shadow:0 18px 36px -10px rgba(6,47,68,.45)`;
        document.body.append(ghost); document.body.style.cursor = 'grabbing'; gsap.set(ghost, { x: r.left, y: r.top }); gsap.to(ghost, { scale: 1.05, rotate: -2.5, duration: 0.2 }); setHold(h);
      }
      m.preventDefault(); getSelection()?.removeAllRanges();
      gsap.set(ghost, { x: m.clientX - dx, y: m.clientY - dy });
      const now = at(m.clientX, m.clientY); if (now !== target) { target = now; setOver(now); }
    };
    const stop = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); document.body.style.cursor = ''; lift.current = null; };
    const land = (to: DOMRect | undefined, after: () => void) => { const g = ghost; if (!g) return; const end = () => { g.remove(); after(); }; if (reduced() || !to) return end(); gsap.to(g, { x: to.left, y: to.top, scale: 1, rotate: 0, duration: 0.24, ease: 'power3.out', onComplete: end }); };
    const cancel = () => { stop(); setOver(null); land(r, () => setHold(null)); };
    const up = () => {
      stop();
      if (!ghost) return;
      setTimeout(() => { dragged.current = false; });
      const to = target === FREE ? null : target;
      if (target === null || to === h.from) { cancel(); return; }
      land(box.current?.querySelector(`[data-destino="${target}"]`)?.getBoundingClientRect(), () => { void join(h, to); });
    };
    lift.current = () => { stop(); ghost?.remove(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', cancel);
  };

  const chip = (d: Driver, from: string | null) => {
    const on = hold?.driverId === d.id && hold.from === from;
    return (
      <span className={cx('group/chip flex items-center rounded-xl bg-white shadow-e1 ring-1 transition', on ? 'opacity-60 ring-2 ring-brand-500' : 'ring-ink-200', canEdit && 'cursor-grab hover:ring-brand-300')} onPointerDown={drag({ driverId: d.id, from })}>
        <button type="button" disabled={!canEdit} aria-pressed={on} onClick={() => tapDriver({ driverId: d.id, from })} className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 py-1.5 pl-2 text-left enabled:cursor-[inherit]"><span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-linear-to-br from-brand-400 to-brand-700 text-caption font-bold text-white">{initials(d.fullName)}</span><span className="min-w-0 pr-1"><b className="block truncate text-body font-semibold text-ink-900">{d.fullName}</b>{d.phone && <span className="block truncate text-caption tabular-nums text-ink-500">{d.phone}</span>}</span></button>
        {canEdit && (from ? <IconButton data-quitar="" label={`Soltar a ${d.fullName}`} disabled={busy} onClick={() => { void join({ driverId: d.id, from }, null); }} className="mr-1 !h-8 !w-8 text-ink-400"><X size={15} aria-hidden /></IconButton>
          : <IconButton data-quitar="" label={`Editar ${d.fullName}`} onClick={() => edit({ kind: 'driver', row: d })} className="mr-1 !h-8 !w-8 text-ink-400"><Pencil size={14} aria-hidden /></IconButton>)}
      </span>
    );
  };
  return (
    <section ref={box} aria-label={provider.legalName} className="card flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" onKeyDown={(e) => { if (e.key === 'Escape') { setHold(null); setWaiting(null); } }}>
      <header className="dialogo-cabeza flex shrink-0 flex-wrap items-center gap-x-4 gap-y-3 px-6 pb-4 pt-5 max-md:px-4">
        <span className="min-w-0 flex-1 basis-52"><h3 className="flex items-center gap-1.5"><b className="title truncate text-[22px]">{provider.legalName}</b>{canEdit && <IconButton label={`Editar ${provider.legalName}`} onClick={() => edit({ kind: 'provider', row: provider })}><Pencil size={15} aria-hidden /></IconButton>}</h3>
          <span className="flex flex-wrap items-center gap-x-3 text-meta tabular-nums text-ink-500">{provider.ruc ? `RUC ${provider.ruc}` : <Badge tone="amber">Falta RUC</Badge>}{provider.phone && <span className="flex items-center gap-1"><Phone size={12} aria-hidden />{provider.phone}</span>}{!provider.active && <Badge>Inactivo</Badge>}</span></span>
        <div className="flex gap-1.5">{([['Camiones', b.trucks.length, 'camiones'], ['Conductores', b.drivers.length, 'conductores']] as const).map(([k, n, to]) => <button key={k} type="button" title={`Ver ${to}`} onClick={() => show(to, provider.legalName)} className={cx(TILE, 'bg-white/80 text-ink-900 shadow-e1 transition hover:-translate-y-0.5 hover:shadow-e2 active:scale-95')}><b className={TILE_N}>{n}</b><span className={TILE_K}>{k}</span></button>)}
          <p className={cx(TILE, b.trucks.length > 0 && joined === b.trucks.length ? 'bg-emerald-50 text-emerald-800' : 'bg-white/80 text-ink-900 shadow-e1')}><b className={TILE_N}>{joined}<span className="text-body text-ink-500">/{b.trucks.length}</span></b><span className={TILE_K}>Unidos</span></p></div>
        {canEdit && provider.active && <Button icon={<Layers size={16} aria-hidden />} onClick={() => edit({ kind: 'more', provider })}>Añadir varios</Button>}
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto border-t border-ink-100">
        <div data-destino={FREE} className={cx('sticky top-0 z-[2] shrink-0 border-b border-ink-100 px-6 py-3 transition-colors max-md:px-4', over === FREE ? 'bg-brand-100' : 'bg-ink-50')}>
          <h4 className="mb-2 flex items-center gap-2 text-meta font-semibold text-ink-700"><UserRound size={14} aria-hidden className="text-brand-600" />Conductores sin camión<span className="tabular-nums text-ink-500">{b.free.length}</span>
            {hold && !over && <button type="button" onClick={() => (hold.from ? void join(hold, null) : setHold(null))} className="ml-auto rounded-lg px-2 py-0.5 font-semibold text-brand-700 hover:bg-brand-50">{hold.from ? 'Dejar libre' : 'Cancelar'}</button>}</h4>
          {b.free.length ? <ul className="flex flex-wrap gap-2 max-md:-mx-4 max-md:flex-nowrap max-md:overflow-x-auto max-md:px-4 max-md:pb-1">{b.free.map((d) => <li key={d.id} data-ficha={d.id} className="w-52 shrink-0">{chip(d, null)}</li>)}</ul>
            : <p className="flex min-h-11 items-center text-body text-ink-500">{b.drivers.length ? 'Todos tienen camión' : 'Sin conductores cargados'}</p>}
        </div>
        {b.trucks.length ? <ul className="grid grid-cols-[repeat(auto-fill,minmax(232px,1fr))] gap-3.5 p-6 max-md:p-4">{units.map((t) => {
          const d = t.driverId ? byId.get(t.driverId) : undefined, hot = over === t.id && hold?.from !== t.id, open = !!hold && hold.from !== t.id;
          return (
            <li key={t.id} data-ficha={t.id} data-destino={t.id} className={cx('flex flex-col rounded-2xl p-3 ring-1 transition-[box-shadow,background-color] duration-200', hot ? 'bg-brand-50 shadow-e2 ring-2 ring-brand-500' : waiting === t.id ? 'bg-brand-50 ring-2 ring-brand-400' : open ? 'bg-white ring-brand-300' : 'bg-white ring-ink-200')}>
              <div className="flex items-start gap-1 pl-1"><b title={nameOf(named(t))} className="line-clamp-2 min-w-0 flex-1 pt-1 text-sm font-semibold leading-[18px] text-ink-900">{nameOf(named(t))}</b>{canEdit && <IconButton label={`Editar ${nameOf(named(t))}`} onClick={() => edit({ kind: 'truck', row: t })} className="-mr-1 !h-8 !w-8 text-ink-400"><Pencil size={14} aria-hidden /></IconButton>}</div>
              <div className="mt-1 flex items-center justify-between gap-2 pl-1"><span className="min-w-0"><Plate>{plateOf(named(t))}</Plate><span className="mt-1 block truncate text-meta text-ink-500">{VEHICLE[t.vehicleType]}</span>{t.status !== 'ACTIVO' && <span className="text-meta font-semibold text-amber-800">{TRUCK_STATE[t.status].label}</span>}</span>
                <span aria-hidden className="w-[88px] shrink-0"><TruckPreview size={sizeOf(t)} className="w-full" /></span></div>
              <PriceTag truck={t} onEdit={canEdit ? (row) => edit({ kind: 'price', row }) : undefined} className={cx('mb-2.5 mt-1 self-start', canEdit ? '-ml-1.5' : 'pl-1')} />
              <div className="mt-auto">{d ? <div onClickCapture={(e) => { if (hold && hold.driverId !== d.id && !dragged.current && !(e.target as Element).closest('[data-quitar]')) { e.stopPropagation(); tapSlot(t.id); } }}>{chip(d, t.id)}</div>
                : t.driverId ? <p className="flex min-h-11 items-center rounded-xl bg-ink-100 px-3 text-body text-ink-700">{t.driverName}</p>
                  : canEdit ? <button type="button" onClick={() => tapSlot(t.id)} className={cx('flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border-[1.5px] border-dashed text-body font-semibold transition-colors', open || waiting === t.id ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-ink-300 text-ink-500 hover:border-brand-400 hover:text-brand-700')}><Link2 size={15} aria-hidden />{hold ? 'Unir acá' : waiting === t.id ? 'Elegí el conductor' : 'Unir conductor'}</button>
                    : <p className="flex min-h-11 items-center justify-center rounded-xl border-[1.5px] border-dashed border-ink-300 text-body text-ink-500">Sin conductor</p>}</div>
            </li>);
        })}</ul> : <Empty title="Sin camiones" icon={<TruckIcon size={20} />}>{canEdit && provider.active && <Button kind="primary" icon={<Plus size={16} aria-hidden />} onClick={() => edit({ kind: 'newTruck' })}>Añadir camión</Button>}</Empty>}
      </div>
    </section>
  );
}
const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

function Stepper({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <div data-field role="group" aria-label={label} className="flex items-center justify-between gap-2 rounded-2xl bg-tint py-1.5 pl-4 pr-1.5"><span className="text-body font-semibold text-ink-800">{label}</span>
      <span className="flex items-center gap-1"><IconButton label={`Menos ${label.toLowerCase()}`} disabled={value <= 0} onClick={() => onChange(value - 1)} className="bg-white shadow-e1"><Minus size={16} aria-hidden /></IconButton><output className="w-9 text-center text-xl font-light tabular-nums">{value}</output><IconButton label={`Más ${label.toLowerCase()}`} disabled={value >= 40} onClick={() => onChange(value + 1)} className="bg-white shadow-e1"><Plus size={16} aria-hidden /></IconButton></span></div>
  );
}
/** Un proveedor nuevo, o más camiones y conductores para uno. Cada fila es un camión con su conductor: ya quedan unidos. */
function SetupForm({ provider, onClose, onDone }: { provider?: Provider; onClose: () => void; onDone?: (name: string) => void }) {
  const save = useKeep(), [f, setF] = useState({ legalName: '', ruc: '', phone: '' }), [trucks, setTrucks] = useState(1), [drivers, setDrivers] = useState(1), [all, setAll] = useState<Unit[]>([UNIT]), [tried, setTried] = useState(false), box = useRef<HTMLUListElement>(null);
  const count = Math.max(trucks, drivers), rows = Array.from({ length: count }, (_, i) => all[i] ?? UNIT), errors = tried ? unitErrors(rows, trucks, drivers) : [], bad = !provider && !f.legalName.trim();
  useAppear(box, { from: { y: 14 }, each: 0.05 });
  const put = (i: number, k: keyof Unit) => (e: { target: { value: string } }) => setAll((old) => Array.from({ length: Math.max(old.length, i + 1) }, (_, j) => ({ ...(old[j] ?? UNIT), ...(j === i ? { [k]: e.target.value } : {}) })));
  return (
    <FormDialog title={provider ? `Agregar a ${provider.legalName}` : 'Nuevo proveedor'} icon={provider ? <Plus size={20} /> : <Building2 size={20} />} size="lg" submit={provider ? 'Agregar' : 'Crear proveedor'} disabled={!!provider && !count} onClose={onClose} onSubmit={async () => {
      setTried(true);
      if (bad || unitErrors(rows, trucks, drivers).some((e) => e.plate || e.driverName)) return false;
      const name = provider?.legalName ?? f.legalName.trim();
      await save({ method: 'post', path: '/providers/setup', body: { ...(provider ? { providerId: provider.id } : { provider: { legalName: name, ruc: f.ruc.trim() || null, phone: f.phone.trim() || null } }), units: unitsBody(rows, trucks, drivers) }, label: `Proveedor ${name}` }, provider ? 'Agregado' : 'Proveedor creado', 'catalog', 'live');
      onDone?.(name);
    }}>
      {!provider && <div className="grid gap-3 md:grid-cols-[2fr_1fr_1fr]">
        <Field label="Razón social" required error={tried && !f.legalName.trim() ? 'Completá este dato.' : null}><Input autoFocus maxLength={200} value={f.legalName} onChange={(e) => setF({ ...f, legalName: e.target.value })} /></Field>
        <Field label="RUC"><Input maxLength={20} value={f.ruc} onChange={(e) => setF({ ...f, ruc: e.target.value })} /></Field>
        <Field label="Teléfono"><Input type="tel" maxLength={40} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
      </div>}
      <div className="grid gap-3 md:grid-cols-2"><Stepper label="Camiones" value={trucks} onChange={setTrucks} /><Stepper label="Conductores" value={drivers} onChange={setDrivers} /></div>
      <ul ref={box} className="space-y-2">{rows.map((r, i) => { const both = i < trucks && i < drivers; return (
        <li key={i} className="grid items-center gap-2 md:grid-cols-[minmax(0,1.25fr)_28px_minmax(0,1fr)]">
          {i < trucks ? <div className="flex gap-2 rounded-2xl p-2 ring-1 ring-ink-200"><span aria-hidden className="grid w-7 shrink-0 place-items-center text-meta font-bold tabular-nums text-ink-400">{i + 1}</span>
            <Input aria-label={`Chapa del camión ${i + 1}`} aria-invalid={!!errors[i]?.plate || undefined} title={errors[i]?.plate} placeholder="Chapa" maxLength={12} value={r.plate} onChange={put(i, 'plate')} className="min-w-0 !flex-1 font-semibold uppercase placeholder:font-normal placeholder:normal-case" />
            <Select aria-label={`Tipo del camión ${i + 1}`} value={r.vehicleType} onChange={put(i, 'vehicleType')} options={options(VEHICLE)} className="min-w-0 !flex-1" /></div> : <span className="max-md:hidden" />}
          <span aria-hidden className="grid place-items-center max-md:hidden">{both && <Link2 size={17} className="text-brand-500" />}</span>
          {i < drivers ? <div className={cx('flex gap-2 rounded-2xl p-2 ring-1 ring-ink-200', both && 'max-md:-mt-3 max-md:rounded-t-none max-md:border-t-0')}><span aria-hidden className="grid w-7 shrink-0 place-items-center text-ink-400"><UserRound size={16} /></span>
            <Input aria-label={`Nombre del conductor ${i + 1}`} aria-invalid={!!errors[i]?.driverName || undefined} title={errors[i]?.driverName} placeholder={both ? 'Conductor de este camión' : 'Conductor'} maxLength={200} value={r.driverName} onChange={put(i, 'driverName')} className="min-w-0 !flex-1" /></div> : <span className="max-md:hidden" />}
        </li>); })}</ul>
      {errors.some((e) => e.plate || e.driverName) && <p role="alert" className="text-meta font-semibold text-red-700">{errors.some((e) => e.plate === 'Repetida.') ? 'Hay una chapa repetida.' : 'Completá lo marcado en rojo.'}</p>}
    </FormDialog>
  );
}
