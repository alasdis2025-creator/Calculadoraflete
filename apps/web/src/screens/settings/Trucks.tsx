import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Truck as TruckIcon } from 'lucide-react';
import { dateTime, kmFromKm, NO_DATA } from '../../lib/format.ts';
import { TRUCK_STATE, VEHICLE } from '../../lib/labels.ts';
import { sizeOf, nameOf, under, named } from '../../lib/fleet.ts';
import { useCatalog, useOptions } from '../../lib/queries.ts';
import { useKeep } from '../../lib/pending.ts';
import { api, useMe } from '../../lib/session.tsx';
import type { Assignment, Truck } from '../../lib/types.ts';
import { Button, ErrorState, Field, Loading, Select, StateBadge, Val } from '../../ui/kit.tsx';
import { SIZE } from '../../ui/SizePicker.tsx';
import { Changes, FormDialog } from '../../ui/dialog.tsx';
import type { Column } from '../../ui/table.tsx';
import { TruckGlyph } from '../../ui/TruckGlyph.tsx';
import { CatalogScreen, Who } from './Catalog.tsx';
import { truckFields } from './fields.ts';
import { PriceDialog, PriceTag } from './Price.tsx';

const NO_DRIVER = 'Sin conductor';
const COLUMNS: Column<Truck>[] = [
  { key: 'p', head: 'Camión', w: 'minmax(230px,2fr)', cell: (t) => <Who icon={<span aria-hidden className="grid h-9 w-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 transition-colors duration-200 group-hover/row:bg-brand-600 group-hover/row:text-white"><TruckGlyph size={sizeOf(t)} height={15} /></span>} name={nameOf(named(t))} note={under(named(t), VEHICLE[t.vehicleType], [t.brand, t.year].filter(Boolean).join(' ') || SIZE[sizeOf(t)])} /> },
  { key: 'v', head: 'Proveedor', w: 'minmax(110px,1.3fr)', cell: (t) => <Val>{t.providerName}</Val> },
  { key: 'd', head: 'Conductor habitual', w: 'minmax(110px,1.1fr)', cell: (t) => t.driverName ?? <span className="text-ink-500">Ninguno</span> },
  { key: 'precio', head: 'Precio', w: 'minmax(160px,1.2fr)', cell: (t) => <PriceTag truck={t} /> },
  { key: 'o', head: 'Odómetro', w: '86px', right: true, cell: (t) => <Val>{kmFromKm(t.odometerRefKm)}</Val> },
  { key: 's', head: 'Estado', w: '142px', cell: (t) => <StateBadge chip meta={TRUCK_STATE[t.status]} /> },
];
export function Trucks({ find }: { find: string }) {
  const { odometer, can } = useMe(), [pricing, setPricing] = useState<Truck | null>(null), edit = can('catalog.edit') ? setPricing : undefined;
  const [assigning, setAssigning] = useState<Truck | null>(null), all = useCatalog('trucks').data, providers = useOptions(useCatalog('providers').data?.filter((p) => p.active), (p) => p.legalName);
  return <>
    <CatalogScreen<Truck> find={find} name="trucks" icon={TruckIcon} title="Camiones" one="camión" columns={COLUMNS.filter((c) => c.key !== 'o' || odometer).map((c) => (c.key === 'precio' ? { ...c, cell: (t: Truck) => <PriceTag truck={t} onEdit={edit} className="-ml-2.5" /> } : c))} nameOf={(t) => nameOf(named(t))} search={(t) => [t.plate, t.brand, t.model, t.providerName, t.driverName]} dim={(t) => t.status === 'INACTIVO'}
      actionsWidth={96} actions={(t) => <Button small icon={<ArrowLeftRight size={14} aria-hidden />} onClick={() => setAssigning(t)}>Asignar</Button>}
      fields={truckFields(providers, !!odometer, all ?? [])} />
    {pricing && <PriceDialog truck={pricing} onClose={() => setPricing(null)} />}
    {assigning && <Assign truck={assigning} onClose={() => setAssigning(null)} />}
  </>;
}

/** Pasarlo a otro proveedor o a otro conductor, con su historial. */
export function Assign({ truck, onClose }: { truck: Truck; onClose: () => void }) {
  const save = useKeep(), [providerId, setProvider] = useState(truck.providerId), [driverId, setDriver] = useState(truck.driverId ?? '');
  const providers = useCatalog('providers').data, drivers = useCatalog('drivers').data;
  const providerOptions = useOptions(providers?.filter((p) => p.active || p.id === truck.providerId), (p) => p.legalName), trucks = useCatalog('trucks').data, at = new Map(trucks?.flatMap((t) => (t.driverId && t.id !== truck.id ? [[t.driverId, nameOf(named(t))] as const] : [])));
  const driverOptions = (drivers ?? []).filter((d) => d.active && d.providerId === providerId).map((d) => ({ value: d.id, label: d.fullName, note: at.has(d.id) ? `Ahora en ${at.get(d.id)}` : d.id === truck.driverId ? 'En este camión' : 'Libre' })), leaves = at.get(driverId);
  const history = useQuery({ queryKey: ['catalog', 'assignments', truck.id], queryFn: ({ signal }) => api.get<{ items: Assignment[] }>(`/trucks/${truck.id}/assignments`, undefined, signal).then((r) => r.items) });
  const changed = providerId !== truck.providerId || driverId !== (truck.driverId ?? '');
  const providerName = providers?.find((p) => p.id === providerId)?.legalName ?? NO_DATA, driverName = driverId ? drivers?.find((d) => d.id === driverId)?.fullName ?? NO_DATA : NO_DRIVER;
  return (
    <FormDialog title={`Asignar ${nameOf(named(truck))}`} icon={<ArrowLeftRight size={19} />} submit="Guardar asignación" size="md" disabled={!changed} onClose={onClose} onSubmit={async () => {
      await save({ method: 'post', path: `/trucks/${truck.id}/assign`, body: { driverId: driverId || null, providerId }, label: `Asignar ${truck.plate}`, was: { list: '/trucks', id: truck.id, values: { driverId: truck.driverId, providerId: truck.providerId } } }, 'Asignación guardada', 'catalog', 'live');
    }}>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Proveedor" required><Select value={providerId} onChange={(e) => { setProvider(e.target.value); setDriver(e.target.value === truck.providerId ? truck.driverId ?? '' : ''); }} options={providerOptions} /></Field>
        <Field label="Conductor" hint={drivers && !driverOptions.length ? 'Sin conductores activos' : undefined}><Select placeholder={NO_DRIVER} value={driverId} onChange={(e) => setDriver(e.target.value)} options={driverOptions} /></Field>
      </div>
      {changed && <Changes items={[...(providerId !== truck.providerId ? [{ label: 'Proveedor', from: truck.providerName ?? NO_DATA, to: providerName }] : []), ...(driverId !== (truck.driverId ?? '') ? [{ label: 'Conductor', from: truck.driverName ?? NO_DRIVER, to: driverName }] : []), ...(leaves ? [{ label: leaves, from: driverName, to: NO_DRIVER }] : [])]} />}
      <section><h3 className="mb-1 text-body font-bold">Historial</h3>
        {history.error ? <ErrorState compact error={history.error} retry={history.refetch} /> : !history.data ? <Loading rows={2} flush /> : !history.data.length ? <p className="text-ink-500">Sin historial</p> : (
          <ol className="divide-y divide-ink-100">{history.data.map((a) => <li key={a.id} className="py-2"><p><b>{a.driverName ?? NO_DRIVER}</b>, {a.providerName ?? NO_DATA}</p><p className="text-meta tabular-nums text-ink-500">Desde {dateTime(a.validFrom)}{a.validTo ? ` hasta ${dateTime(a.validTo)}` : ', vigente'}{a.assignedByName ? ` · ${a.assignedByName}` : ''}</p></li>)}</ol>)}
      </section>
    </FormDialog>
  );
}
