import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Building2, ChevronDown, IdCard, Layers, Pencil, Plus, Smartphone, Truck as TruckIcon, UserRound, type LucideIcon } from 'lucide-react';
import { boardOf, lacks, movesFor } from '../../lib/board.ts';
import { errorText } from '../../lib/api.ts';
import { byName, nameOf, named, noPlate, plateOf, sizeOf } from '../../lib/fleet.ts';
import { TRUCK_STATE, VEHICLE } from '../../lib/labels.ts';
import { useKeep } from '../../lib/pending.ts';
import { refresh } from '../../lib/queries.ts';
import type { Driver, Provider, Truck } from '../../lib/types.ts';
import { TruckPreview } from '../../map/TruckPreview.tsx';
import { Badge, Button, cx, IconButton, Select, StateBadge } from '../../ui/kit.tsx';
import { reveal, useAppear, useLeave } from '../../ui/motion.tsx';
import { toast } from '../../ui/toast.tsx';
import { Plate } from '../../ui/TruckGlyph.tsx';
import { truckOptions } from './FleetForms.tsx';
import { PriceTag } from './Price.tsx';

export type DriverRow = Driver & { username?: string | null };
export type Editing = { kind: 'new' } | { kind: 'provider'; focus?: string } | { kind: 'newTruck' | 'newDriver' | 'many' } | { kind: 'truck' | 'price' | 'assign'; row: Truck } | { kind: 'driver' | 'access'; row: DriverRow };

/** Dos letras para reconocerlo en la lista. */
export const Monogram = ({ name, on, big }: { name: string; on?: boolean; big?: boolean }) => {
  const w = name.split(/[\s.]+/).filter(Boolean), text = (w.length > 1 ? w[0]![0]! + w[1]![0]! : name.slice(0, 2)).toUpperCase();
  return <span aria-hidden className={cx('grid shrink-0 place-items-center font-bold tracking-tight transition-colors duration-200', big ? 'h-14 w-14 rounded-2xl text-xl' : 'h-10 w-10 rounded-xl text-body', on || big ? 'bg-linear-to-br from-brand-500 to-brand-700 text-white' : 'bg-brand-50 text-brand-700')}>{text}</span>;
};
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Uno de los bloques de la ficha: qué es, cuántos hay y cómo sumar otro. */
function Part({ icon: Icon, title, count, note, right, children }: { icon: LucideIcon; title: string; count: number; note?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="border-t border-ink-100 px-6 pb-6 pt-5 max-md:px-4 max-md:pb-5">
      <header className="mb-3.5 flex min-h-10 items-center gap-3"><span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700"><Icon size={19} /></span>
        <div className="min-w-0 flex-1"><h4 className="text-base font-semibold leading-tight text-ink-900">{title}<span className="ml-2 font-normal tabular-nums text-ink-500">{count}</span></h4></div>{right}</header>
      {note}
      {children}
    </section>
  );
}
const None = ({ children }: { children: ReactNode }) => <p className="rounded-2xl border-[1.5px] border-dashed border-ink-200 px-4 py-5 text-center text-body text-ink-500">{children}</p>;
const Old = ({ n, one, many, open, onClick }: { n: number; one: string; many: string; open: boolean; onClick: () => void }) => (n ? <Button small kind="ghost" aria-expanded={open} icon={<ChevronDown size={14} aria-hidden className={cx('transition-transform duration-200', open && 'rotate-180')} />} onClick={onClick} className="mt-2.5">{open ? 'Ocultar inactivos' : plural(n, one, many)}</Button> : null);
const FEW = 6;

/** La ficha de un proveedor, de arriba hacia abajo: sus datos, sus camiones y los conductores que los manejan. */
export function ProviderCard({ provider, trucks, drivers, canEdit, edit, spot, onSpot, onBack }: { provider: Provider; trucks: Truck[]; drivers: DriverRow[]; canEdit: boolean; edit: (e: Editing) => void; /** Lo que se buscó: se muestra y se señala un momento. */ spot: { id: string } | null; onSpot: (id: string) => void; onBack?: (() => void) | undefined }) {
  const qc = useQueryClient(), save = useKeep(), box = useRef<HTMLElement>(null), [busy, setBusy] = useState(false), [all, setAll] = useState(false), [oldTrucks, setOldTrucks] = useState(false), [oldDrivers, setOldDrivers] = useState(false);
  const b = useMemo(() => boardOf(provider.id, trucks, drivers), [provider.id, trucks, drivers]), units = useMemo(() => [...b.trucks].sort((x, y) => byName(named(x), named(y))), [b]), people = b.drivers as DriverRow[], missing = useMemo(() => lacks(b), [b]);
  const gone = { trucks: trucks.filter((t) => t.providerId === provider.id && t.status === 'INACTIVO'), drivers: drivers.filter((d) => d.providerId === provider.id && !d.active) };
  const folds = units.length > FEW + 2, open = all || !folds || (!!spot && units.findIndex((t) => t.id === spot.id) >= FEW), shown = [...(open ? units : units.slice(0, FEW)), ...(oldTrucks ? gone.trucks : [])];
  const rides = useMemo(() => new Map(b.trucks.flatMap((t) => (t.driverId ? [[t.driverId, t.id] as const] : []))), [b]), choices = b.trucks.filter((t) => t.status === 'ACTIVO').length, add = canEdit && provider.active;
  useAppear(box, { select: '[data-ficha]', from: { y: 14, scale: 0.98 }, each: 0.03 }); useLeave(box);
  useEffect(() => {
    const el = spot && box.current?.querySelector<HTMLElement>(`[data-ficha="${spot.id}"]`);
    if (!el) return;
    // Los precios llegan un instante después y agrandan las tarjetas: se vuelve a acomodar.
    const grown = new ResizeObserver(() => reveal(el, true)), stop = setTimeout(() => grown.disconnect(), 1500);
    grown.observe(el.parentElement!);
    el.animate([{ outline: '3px solid #17729E', outlineOffset: '2px' }, { outline: '3px solid #17729E', outlineOffset: '2px', offset: 0.6 }, { outline: '3px solid transparent', outlineOffset: '8px' }], { duration: 2600, easing: 'ease-out' });
    return () => { clearTimeout(stop); grown.disconnect(); };
  }, [spot]);

  const setUsual = async (d: DriverRow, to: string | null) => {
    const moves = movesFor(d.id, rides.get(d.id) ?? null, to), before = new Map(trucks.map((t) => [t.id, t]));
    if (!moves.length || busy) return;
    setBusy(true);
    // Se ve al instante; si el servidor no lo acepta, vuelve a como estaba.
    qc.setQueryData<Truck[]>(['catalog', 'trucks'], (old) => old?.map((t) => { const m = moves.find((x) => x.truckId === t.id); return m ? { ...t, driverId: m.driverId, driverName: m.driverId ? d.fullName : null } : t; }));
    try {
      for (const m of moves) { const t = before.get(m.truckId)!; await save({ method: 'post', path: `/trucks/${t.id}/assign`, body: { driverId: m.driverId, providerId: provider.id }, label: `Asignar ${nameOf(named(t))}`, was: { list: '/trucks', id: t.id, values: { driverId: t.driverId, providerId: t.providerId } } }, 'Guardado', ...(m === moves.at(-1) ? ['catalog', 'live'] : [])); }
    } catch (e) { toast(errorText(e), true); await refresh(qc, 'catalog'); } finally { setBusy(false); }
  };

  const facts = [['ruc', 'RUC', provider.ruc], ['phone', 'Teléfono', provider.phone], ['contact', 'Contacto', provider.contact], ['email', 'Correo', provider.email]] as const, long = ([['Condiciones de pago', provider.paymentTerms], ['Notas', provider.notes]] as const).filter(([, v]) => v);
  const warn = provider.active ? [...(provider.ruc ? [] : [{ label: 'RUC', go: () => edit({ kind: 'provider', focus: 'ruc' }), off: !canEdit }]), ...(missing.plates.length ? [{ label: plural(missing.plates.length, 'chapa', 'chapas'), go: () => onSpot(byFirst(units, missing.plates)), off: false }] : []), ...(missing.users.length ? [{ label: plural(missing.users.length, 'usuario', 'usuarios'), go: () => onSpot(missing.users[0]!.id), off: false }] : [])] : [];
  return (
    <section ref={box} aria-label={provider.legalName} className="card flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <header className="dialogo-cabeza px-6 pb-5 pt-5 max-md:px-4 max-md:pt-4">
          <div className="flex items-center gap-4 max-md:gap-3">{onBack ? <IconButton label="Volver a los proveedores" onClick={onBack} className="-ml-1.5 bg-white shadow-e1"><ArrowLeft size={18} aria-hidden /></IconButton> : <Monogram big name={provider.legalName} />}
            <div className="min-w-0 flex-1"><h3 title={provider.legalName} className="title truncate text-[24px] leading-tight max-md:text-[22px]">{provider.legalName}</h3>
              {!provider.active ? <span className="mt-1 block"><Badge>Inactivo</Badge></span> : warn.length > 0 && <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-meta text-ink-500">Falta{warn.map((w) => <button key={w.label} type="button" disabled={w.off} onClick={w.go} className="rounded-full bg-amber-50 px-2.5 py-0.5 text-caption font-bold tabular-nums text-amber-800 ring-1 ring-inset ring-amber-200 transition enabled:hover:bg-amber-100 enabled:active:scale-95 max-md:py-1.5">{w.label}</button>)}</p>}</div>
            {canEdit && <Button icon={<Pencil size={15} aria-hidden />} aria-label={`Editar ${provider.legalName}`} onClick={() => edit({ kind: 'provider' })} className="max-md:!px-3">Editar</Button>}</div>
          <dl className="mt-4 grid grid-cols-4 gap-2 max-xl:grid-cols-2">{facts.map(([key, label, value]) => (
            <div key={key} className="relative min-w-0 rounded-xl bg-white/80 px-3.5 py-2 shadow-e1 transition-colors has-enabled:hover:bg-white"><dt className="label">{label}</dt><dd title={value ?? undefined} className={cx('truncate text-body', value ? 'font-semibold tabular-nums text-ink-900' : 'text-ink-500')}>{value ?? (canEdit ? 'Agregar' : 'Sin dato')}</dd>
              {canEdit && <button type="button" aria-label={`${value ? 'Editar' : 'Agregar'} ${label.toLowerCase()}`} onClick={() => edit({ kind: 'provider', focus: key })} className="absolute inset-0 rounded-xl" />}</div>))}
            {long.map(([label, value]) => <div key={label} className="col-span-2 min-w-0 px-3.5 pt-1"><dt className="label">{label}</dt><dd className="line-clamp-3 whitespace-pre-line break-words text-body text-ink-800">{value}</dd></div>)}</dl>
        </header>

        <Part icon={TruckIcon} title="Camiones" count={units.length} right={add && <span className="flex gap-2"><IconButton label="Agregar varios de una vez" onClick={() => edit({ kind: 'many' })}><Layers size={17} aria-hidden /></IconButton><Button kind="primary" icon={<Plus size={16} aria-hidden />} onClick={() => edit({ kind: 'newTruck' })}>Camión</Button></span>}>
          {shown.length ? <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,330px),1fr))] gap-2.5">{shown.map((t) => <TruckTile key={t.id} truck={t} canEdit={canEdit} edit={edit} />)}</ul> : <None>Sin camiones</None>}
          <div className="flex flex-wrap items-center gap-1">{folds && <Button small kind="ghost" aria-expanded={open} icon={<ChevronDown size={14} aria-hidden className={cx('transition-transform duration-200', open && 'rotate-180')} />} onClick={() => setAll(!open)} className="mt-2.5">{open ? 'Ver menos' : `Ver los ${units.length}`}</Button>}
            <Old n={gone.trucks.length} one="inactivo" many="inactivos" open={oldTrucks} onClick={() => setOldTrucks(!oldTrucks)} /></div>
        </Part>

        <Part icon={IdCard} title="Conductores" count={people.length} right={add && <Button kind="primary" icon={<Plus size={16} aria-hidden />} onClick={() => edit({ kind: 'newDriver' })}>Conductor</Button>}
          note={<p className={cx('mb-3 flex items-center gap-2 rounded-xl px-3.5 py-2 text-body', choices ? 'bg-brand-50 text-brand-800' : 'bg-amber-50 text-amber-800')}><Smartphone size={15} aria-hidden className="shrink-0" />{choices > 1 ? `En la app eligen entre ${choices} camiones` : choices ? 'En la app usan este camión' : 'Sin camiones para elegir en la app'}</p>}>
          {people.length || oldDrivers ? <div className="overflow-hidden rounded-2xl ring-1 ring-ink-200">
            <p aria-hidden className={cx(ROW, 'eyebrow bg-tint !py-2 max-md:hidden')}><span>Conductor</span><span>Usuario de la app</span><span>Camión habitual</span><span /></p>
            <ul className="divide-y divide-ink-100">{[...people, ...(oldDrivers ? gone.drivers : [])].map((d) => (
              <li key={d.id} data-ficha={d.id} className={cx(ROW, 'py-2.5', !d.active && 'opacity-60')}>
                <span className="flex min-w-0 items-center gap-3 max-md:col-start-1 max-md:row-start-1"><span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-linear-to-br from-brand-400 to-brand-700 text-meta font-bold text-white">{initials(d.fullName)}</span>
                  <span className="min-w-0"><b title={d.fullName} className="block truncate text-body font-semibold text-ink-900">{d.fullName}</b><span className="block truncate text-meta tabular-nums text-ink-500">{d.active ? d.phone ?? 'Sin teléfono' : 'Inactivo'}</span></span></span>
                <span className="min-w-0 max-md:col-span-2"><i className="label mb-1 not-italic md:hidden max-md:block">Usuario de la app</i>{d.userId ? <Access name={d.username ?? 'Tiene usuario'} onClick={canEdit ? () => edit({ kind: 'access', row: d }) : undefined} />
                  : canEdit && d.active ? <button type="button" onClick={() => edit({ kind: 'access', row: d })} className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-amber-50 px-2.5 text-meta font-bold text-amber-800 ring-1 ring-inset ring-amber-200 transition hover:bg-amber-100 active:scale-[.97] max-md:min-h-10"><Plus size={14} aria-hidden />Crear usuario</button> : <span className="text-body text-amber-800">Sin usuario</span>}</span>
                <span className="min-w-0 max-md:col-span-2">{d.active && <><i className="label mb-1 not-italic md:hidden max-md:block">Camión habitual</i>{canEdit ? <Select aria-label={`Camión habitual de ${d.fullName}`} disabled={busy || !b.trucks.length} placeholder="Ninguno" value={rides.get(d.id) ?? ''} onChange={(e) => { void setUsual(d, e.target.value || null); }} options={truckOptions(b, d.id)} />
                  : <span className="block truncate text-body text-ink-800">{units.filter((t) => t.driverId === d.id).map((t) => nameOf(named(t)))[0] ?? 'Ninguno'}</span>}</>}</span>
                {canEdit && <IconButton label={`Editar ${d.fullName}`} onClick={() => edit({ kind: 'driver', row: d })} className="text-ink-400 max-md:col-start-2 max-md:row-start-1"><Pencil size={15} aria-hidden /></IconButton>}
              </li>))}</ul></div> : <None>Sin conductores</None>}
          <Old n={gone.drivers.length} one="inactivo" many="inactivos" open={oldDrivers} onClick={() => setOldDrivers(!oldDrivers)} />
        </Part>
      </div>
    </section>
  );
}
const ROW = 'grid grid-cols-[minmax(0,1.15fr)_minmax(0,.9fr)_minmax(0,1.25fr)_36px] items-center gap-x-4 gap-y-2.5 px-4 max-md:grid-cols-[minmax(0,1fr)_44px] max-md:px-3.5';
const byFirst = (units: Truck[], some: Truck[]) => (units.find((t) => some.some((x) => x.id === t.id)) ?? some[0]!).id;
const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
const Access = ({ name, onClick }: { name: string; onClick: (() => void) | undefined }) => { const body = <><Smartphone size={14} aria-hidden className="shrink-0" /><span className="truncate">{name}</span></>, cls = 'inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 text-meta font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-200 max-md:min-h-10';
  return onClick ? <button type="button" title="Cambiar su contraseña" onClick={onClick} className={cx(cls, 'transition hover:bg-emerald-100 active:scale-[.97]')}>{body}</button> : <span className={cls}>{body}</span>; };

/** Un camión: cómo es, cómo se llama y cuánto cobra. Se toca para editarlo. */
function TruckTile({ truck: t, canEdit, edit }: { truck: Truck; canEdit: boolean; edit: (e: Editing) => void }) {
  const name = nameOf(named(t));
  return (
    <li data-ficha={t.id} className={cx('group/camion relative flex items-center gap-3 rounded-2xl bg-white py-2.5 pl-2.5 pr-2 ring-1 ring-ink-200 transition-shadow duration-200', canEdit && 'hover:shadow-e2 hover:ring-brand-300', t.status === 'INACTIVO' && 'opacity-60')}>
      {canEdit && <button type="button" aria-label={`Editar ${name}`} onClick={() => edit({ kind: 'truck', row: t })} className="absolute inset-0 rounded-2xl" />}
      <span aria-hidden className="grid h-14 w-[84px] shrink-0 place-items-center rounded-xl bg-tint"><TruckPreview size={sizeOf(t)} className="w-[78px] transition-transform duration-300 group-hover/camion:scale-105" /></span>
      <span className="min-w-0 flex-1"><b title={name} className="line-clamp-2 text-sm font-semibold leading-[18px] text-ink-900">{noPlate(name) ? VEHICLE[t.vehicleType] : name}</b>
        <span className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1"><Plate className={noPlate(t.plate) ? '!bg-amber-50 !text-amber-800 !ring-amber-200' : ''}>{noPlate(t.plate) ? 'Sin chapa' : plateOf(named(t))}</Plate><span className="[&>span]:!gap-1.5 [&_span]:!text-meta"><StateBadge meta={TRUCK_STATE[t.status]} /></span></span>
        {t.driverName && <span title={`Habitual de ${t.driverName}`} className="mt-1 flex items-center gap-1 text-meta text-ink-500"><UserRound size={12} aria-hidden className="shrink-0" /><span className="truncate">{t.driverName}</span></span>}</span>
      <PriceTag short truck={t} onEdit={canEdit ? (row) => edit({ kind: 'price', row }) : undefined} className="relative z-[1] !max-w-[45%] shrink-0 !text-right" />
    </li>
  );
}
export const NoProvider = ({ children }: { children?: ReactNode }) => <div className="card grid min-h-0 flex-1 place-items-center"><div className="text-center"><span aria-hidden className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-brand-700"><Building2 size={24} /></span><p className="mb-4 text-base font-semibold text-ink-900">Sin proveedores</p>{children}</div></div>;
