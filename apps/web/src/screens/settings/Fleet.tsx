import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ArrowLeft, Building2, IdCard, Pencil, Plus, Truck as TruckIcon, UserRound, ArrowLeftRight } from 'lucide-react';
import { boardOf, lacks } from '../../lib/board.ts';
import { nameOf, named } from '../../lib/fleet.ts';
import { useCatalog, useOptions } from '../../lib/queries.ts';
import { useMe } from '../../lib/session.tsx';
import type { Driver, Provider, Truck } from '../../lib/types.ts';
import { Button, cx, ErrorState, IconButton, Loading, useMedia } from '../../ui/kit.tsx';
import { EASE, glide, reduced, reveal, useAppear } from '../../ui/motion.tsx';
import { CatalogForm, FindBox, SectionHead } from './Catalog.tsx';
import { Drivers } from './Drivers.tsx';
import { driverFields, PROVIDER_FIELDS, truckFields } from './fields.ts';
import { AddMany, DriverAccess, NewDriver, NewProvider, NewTruck } from './FleetForms.tsx';
import { FleetSearch, type FleetHit } from './FleetSearch.tsx';
import { PriceDialog } from './Price.tsx';
import { Monogram, NoProvider, plural, ProviderCard, type Editing } from './ProviderCard.tsx';
import { Assign, Trucks } from './Trucks.tsx';

/** Proveedores: de un lado quiénes son; del otro, la ficha del elegido con sus camiones y sus conductores. En pantallas chicas, primero uno y después el otro. */
export function Fleet() {
  const me = useMe(), canEdit = me.can('catalog.edit'), wide = useMedia('(min-width: 1180px)'), go = useNavigate();
  const providers = useCatalog('providers'), trucks = useCatalog('trucks'), drivers = useCatalog('drivers'), users = useCatalog('users', me.can('users.view')).data;
  const [params, setParams] = useSearchParams(), ver = params.get('ver'), all = ver === 'camiones' || ver === 'conductores' ? ver : null, picked = params.get('p');
  const [editing, setEditing] = useState<Editing | null>(null), [wanted, setWanted] = useState(''), [spot, setSpot] = useState<{ id: string } | null>(null), [text, setText] = useState(''), [find, setFind] = useState(''), stepped = useRef(false), close = () => setEditing(null);
  const list = useMemo(() => [...(providers.data ?? [])].sort((a, b) => Number(b.active) - Number(a.active)), [providers.data]), current = list.find((p) => p.id === picked) ?? (wide ? list[0] : undefined);
  const pick = (id: string, ficha: string | null = null) => { setSpot(ficha ? { id: ficha } : null); if (id !== current?.id) { stepped.current = !wide; setParams({ p: id }, { replace: wide }); } };
  const back = () => { setSpot(null); if (stepped.current) { stepped.current = false; void go(-1); } else setParams({}, { replace: true }); };
  // El recién creado queda elegido en cuanto llega la lista nueva.
  useEffect(() => { const p = wanted && list.find((x) => x.legalName === wanted); if (p) { setText(''); setWanted(''); pick(p.id); } }, [list, wanted]); // eslint-disable-line react-hooks/exhaustive-deps
  const active = useOptions(providers.data?.filter((p) => p.active), (p) => p.legalName), accounts = useOptions(users?.filter((u) => u.role === 'CONDUCTOR'), (u) => `${u.fullName} (${u.username})`);
  const error = providers.error ?? trucks.error ?? drivers.error, ready = providers.data && trucks.data && drivers.data;
  const see = (v: 'camiones' | 'conductores' | null) => { setFind(''); setParams(v ? { ver: v } : {}, { replace: !v }); };

  if (all) return <AllOf what={all} find={find} onFind={setFind} onBack={() => see(null)} canEdit={canEdit} providers={active} accounts={accounts} count={(all === 'camiones' ? trucks : drivers).data?.length} />;
  if (!ready) return <div className="card">{error ? <ErrorState error={error} retry={() => { void providers.refetch(); void trucks.refetch(); void drivers.refetch(); }} /> : <Loading rows={8} />}</div>;
  const add = canEdit && <Button kind="primary" icon={<Plus size={16} aria-hidden />} onClick={() => setEditing({ kind: 'new' })}>Proveedor</Button>, board = current && boardOf(current.id, trucks.data!, drivers.data!), of = current && board && { provider: current, board, onClose: close };
  const rail = <Rail list={list} trucks={trucks.data!} drivers={drivers.data!} current={current?.id} add={add} text={text} onText={setText} onPick={pick} see={see} wide={wide} />;
  return (
    <>
      <h2 className="sr-only">Proveedores</h2>
      {!list.length ? <NoProvider>{add}</NoProvider> : (
        <div className={cx('min-h-0 flex-1', wide ? 'grid grid-cols-[304px_minmax(0,1fr)] gap-4' : 'flex flex-col')}>
          {(wide || !current) && rail}
          {current && <ProviderCard key={current.id} provider={current} trucks={trucks.data!} drivers={drivers.data!} canEdit={canEdit} edit={setEditing} spot={spot} onSpot={(id) => setSpot({ id })} onBack={wide ? undefined : back} />}
        </div>)}
      {editing?.kind === 'new' && <NewProvider onClose={close} onDone={setWanted} />}
      {of && editing?.kind === 'newTruck' && <NewTruck {...of} />}
      {of && editing?.kind === 'newDriver' && <NewDriver {...of} />}
      {of && editing?.kind === 'access' && <DriverAccess {...of} driver={editing.row} />}
      {current && editing?.kind === 'many' && <AddMany provider={current} onClose={close} />}
      {editing?.kind === 'price' && <PriceDialog truck={editing.row} onClose={close} />}
      {editing?.kind === 'assign' && <Assign truck={editing.row} onClose={close} />}
      {current && editing?.kind === 'provider' && <CatalogForm name="providers" title={`Editar ${current.legalName}`} icon={<Building2 size={19} />} row={current} fields={PROVIDER_FIELDS} focus={editing.focus} onClose={close} />}
      {editing?.kind === 'truck' && <CatalogForm key="camion" name="trucks" title={`Editar ${nameOf(named(editing.row))}`} icon={<Pencil size={19} />} row={editing.row} fields={truckFields(active, !!me.odometer, trucks.data!)} onClose={close} extra={<Button kind="ghost" icon={<ArrowLeftRight size={15} aria-hidden />} onClick={() => setEditing({ kind: 'assign', row: editing.row })} className="-ml-2 !px-2 !text-brand-700">Pasar a otro proveedor o ver historial</Button>} />}
      {editing?.kind === 'driver' && <CatalogForm name="drivers" title={`Editar ${editing.row.fullName}`} icon={<UserRound size={19} />} row={editing.row} fields={driverFields(active, accounts)} onClose={close} />}
    </>
  );
}

/** Los proveedores, con cuántos camiones y conductores tiene cada uno. Al escribir busca también adentro de cada flota. */
function Rail({ list, trucks, drivers, current, add, text, onText, onPick, see, wide }: { list: Provider[]; trucks: Truck[]; drivers: Driver[]; current: string | undefined; add: React.ReactNode; text: string; onText: (s: string) => void; onPick: (id: string, ficha?: string | null) => void; see: (v: 'camiones' | 'conductores') => void; wide: boolean }) {
  const box = useRef<HTMLElement>(null), ul = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => { if (!wide && box.current && !reduced()) glide(box.current, { x: -18 }, { ms: 380, ease: EASE.out }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAppear(ul, { from: { x: -12 }, each: 0.025, during: 600 });
  // El elegido queda a la vista en la lista, venga de donde venga.
  useEffect(() => { reveal(ul.current?.querySelector('[aria-pressed=true]')); }, [current, text]);
  const rows = useMemo(() => list.map((p) => { const b = boardOf(p.id, trucks, drivers), l = lacks(b); return { p, trucks: b.trucks.length, drivers: b.drivers.length, note: [l.plates.length && plural(l.plates.length, 'chapa', 'chapas'), l.users.length && plural(l.users.length, 'usuario', 'usuarios')].filter(Boolean).join(' y ') }; }), [list, trucks, drivers]);
  return (
    <section ref={box} aria-label="Lista de proveedores" className="card flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="dialogo-cabeza flex shrink-0 items-center gap-3 px-4 pb-3 pt-4"><p className="title min-w-0 flex-1 truncate text-[20px]">Proveedores<span className="ml-2 text-body tabular-nums text-ink-500">{list.length}</span></p>{add}</header>
      <FleetSearch providers={list} trucks={trucks} drivers={drivers} text={text} onText={onText} onPick={(h: FleetHit) => onPick(h.providerId, h.ficha)}>
        <ul ref={ul} className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">{rows.map(({ p, note, ...n }) => { const on = p.id === current; return (
          <li key={p.id}><button type="button" aria-pressed={on} onClick={() => onPick(p.id)} className={cx('flex min-h-15 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition duration-200 active:scale-[.985]', on ? 'bg-brand-50 ring-1 ring-inset ring-brand-200' : 'hover:bg-tint', !p.active && 'opacity-55')}>
            <Monogram name={p.legalName} on={on} /><span className="min-w-0 flex-1"><b title={p.legalName} className="block truncate font-semibold text-ink-900">{p.legalName}</b>
              {p.active ? <span className="mt-0.5 flex items-center gap-3 text-meta tabular-nums text-ink-600"><Count icon={TruckIcon} n={n.trucks} one="camión" many="camiones" /><Count icon={IdCard} n={n.drivers} one="conductor" many="conductores" /></span> : <span className="block text-meta text-ink-500">Inactivo</span>}</span>
            {p.active && note && <span title={`Falta: ${note}`} className="mr-1 h-2 w-2 shrink-0 rounded-full bg-amber-500"><span className="sr-only">Falta: {note}</span></span>}</button></li>); })}</ul>
      </FleetSearch>
      <footer className="flex shrink-0 gap-1 border-t border-ink-100 p-2">{([['camiones', trucks.length, TruckIcon], ['conductores', drivers.length, IdCard]] as const).map(([v, n, Icon]) => <Button key={v} small kind="ghost" icon={<Icon size={14} aria-hidden />} onClick={() => see(v)} className="min-w-0 flex-1 !px-1">Ver {n} {v}</Button>)}</footer>
    </section>
  );
}
const Count = ({ icon: Icon, n, one, many }: { icon: typeof TruckIcon; n: number; one: string; many: string }) => <span title={plural(n, one, many)} className={cx('flex items-center gap-1.5', !n && 'text-ink-400')}><Icon size={14} aria-hidden />{n}<span className="sr-only"> {n === 1 ? one : many}</span></span>;

/** Todos juntos, de cualquier proveedor: para buscar, comparar o corregir de corrido. */
function AllOf({ what, find, onFind, onBack, canEdit, providers, accounts, count }: { what: 'camiones' | 'conductores'; find: string; onFind: (s: string) => void; onBack: () => void; canEdit: boolean; providers: { value: string; label: string }[]; accounts: { value: string; label: string }[]; count: number | undefined }) {
  const me = useMe(), trucks = useCatalog('trucks').data, [adding, setAdding] = useState(false), truck = what === 'camiones', close = () => setAdding(false);
  return <>
    <div className="flex items-start gap-1.5"><IconButton label="Volver a proveedores" onClick={onBack} className="bg-white shadow-e1"><ArrowLeft size={18} aria-hidden /></IconButton><div className="min-w-0 flex-1 pl-1.5"><SectionHead title={truck ? 'Camiones' : 'Conductores'} count={count} right={canEdit && <Button kind="primary" disabled={!providers.length} icon={<Plus size={16} aria-hidden />} onClick={() => setAdding(true)}>{truck ? 'Camión' : 'Conductor'}</Button>}><FindBox label={`Buscar en ${what}`} value={find} onChange={onFind} /></SectionHead></div></div>
    {truck ? <Trucks find={find} /> : <Drivers find={find} />}
    {adding && (truck ? <CatalogForm name="trucks" title="Nuevo camión" icon={<TruckIcon size={19} />} row={null} fields={truckFields(providers, !!me.odometer, trucks ?? [])} onClose={close} /> : <CatalogForm name="drivers" title="Nuevo conductor" icon={<IdCard size={19} />} row={null} fields={driverFields(providers, accounts)} onClose={close} />)}
  </>;
}
