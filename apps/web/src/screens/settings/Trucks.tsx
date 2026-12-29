import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Truck as TruckIcon } from 'lucide-react';
import { dateTime, dec, kmFromKm, NO_DATA } from '../../lib/format.ts';
import { options, TRUCK_STATE, VEHICLE } from '../../lib/labels.ts';
import { sizeOf } from '../../lib/fleet.ts';
import { refresh, useCatalog, useOptions } from '../../lib/queries.ts';
import { api } from '../../lib/session.tsx';
import type { Assignment, Truck } from '../../lib/types.ts';
import { Button, ErrorState, Field, Loading, Select, StateBadge, Val } from '../../ui/kit.tsx';
import { SIZE } from '../../ui/SizePicker.tsx';
import { Changes, FormDialog } from '../../ui/dialog.tsx';
import type { Column } from '../../ui/table.tsx';
import { toast } from '../../ui/toast.tsx';
import { TruckGlyph } from '../../ui/TruckGlyph.tsx';
import { CatalogScreen, Who } from './Catalog.tsx';

const NO_DRIVER = 'Sin conductor';
const COLUMNS: Column<Truck>[] = [
  { key: 'p', head: 'Camión', w: 'minmax(210px,1.5fr)', cell: (t) => <Who icon={<span aria-hidden className="grid h-9 w-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 transition-colors duration-200 group-hover/row:bg-brand-600 group-hover/row:text-white"><TruckGlyph size={sizeOf(t)} height={15} /></span>} name={t.plate} note={[VEHICLE[t.vehicleType], [t.brand, t.model, t.year].filter(Boolean).join(' ') || SIZE[sizeOf(t)]].join(' · ')} /> },
  { key: 'v', head: 'Proveedor', w: 'minmax(120px,1.3fr)', cell: (t) => <Val>{t.providerName}</Val> },
  { key: 'd', head: 'Conductor', w: 'minmax(120px,1.1fr)', cell: (t) => t.driverName ?? <span className="text-amber-800">{NO_DRIVER}</span> },
  { key: 'c', head: 'Carga máxima', w: '84px', right: true, cell: (t) => <Val>{t.capacityKg === null ? null : `${dec(Number(t.capacityKg))} kg`}</Val> },
  { key: 'o', head: 'Odómetro', w: '86px', right: true, cell: (t) => <Val>{kmFromKm(t.odometerRefKm)}</Val> },
  { key: 's', head: 'Estado', w: '142px', cell: (t) => <StateBadge chip meta={TRUCK_STATE[t.status]} /> },
];
export function Trucks() {
  const [assigning, setAssigning] = useState<Truck | null>(null), providers = useOptions(useCatalog('providers').data?.filter((p) => p.active), (p) => p.legalName);
  return <>
    <CatalogScreen<Truck> name="trucks" icon={TruckIcon} title="Camiones" one="camión" columns={COLUMNS} nameOf={(t) => t.plate} search={(t) => [t.plate, t.brand, t.model, t.providerName, t.driverName]} dim={(t) => t.status === 'INACTIVO'}
      actionsWidth={96} actions={(t) => <Button small icon={<ArrowLeftRight size={14} aria-hidden />} onClick={() => setAssigning(t)}>Asignar</Button>}
      fields={[
        { key: 'plate', label: 'Chapa', type: 'text', required: true, max: 12 }, { key: 'vehicleType', label: 'Tipo', type: 'select', required: true, options: options(VEHICLE) }, { key: 'size', label: 'Tamaño', type: 'size' },
        { key: 'providerId', label: 'Proveedor', type: 'select', required: true, only: 'create', options: providers }, { key: 'brand', label: 'Marca', type: 'text', max: 60 }, { key: 'model', label: 'Modelo', type: 'text', max: 60 },
        { key: 'year', label: 'Año', type: 'integer', max: 4, check: (v) => (/^\d{4}$/.test(v) && Number(v) >= 1950 && Number(v) <= 2100 ? null : 'Ejemplo: 2019') }, { key: 'capacityKg', label: 'Carga máxima (kg)', type: 'number' }, { key: 'odometerRefKm', label: 'Odómetro (km)', type: 'number' },
        { key: 'status', label: 'Estado', type: 'select', required: true, initial: 'ACTIVO', options: options(TRUCK_STATE) },
      ]} />
    {assigning && <Assign truck={assigning} onClose={() => setAssigning(null)} />}
  </>;
}

function Assign({ truck, onClose }: { truck: Truck; onClose: () => void }) {
  const qc = useQueryClient(), [providerId, setProvider] = useState(truck.providerId), [driverId, setDriver] = useState(truck.driverId ?? '');
  const providers = useCatalog('providers').data, drivers = useCatalog('drivers').data;
  const providerOptions = useOptions(providers?.filter((p) => p.active || p.id === truck.providerId), (p) => p.legalName), driverOptions = useOptions(drivers?.filter((d) => d.active && d.providerId === providerId), (d) => d.fullName);
  const history = useQuery({ queryKey: ['catalog', 'assignments', truck.id], queryFn: ({ signal }) => api.get<{ items: Assignment[] }>(`/trucks/${truck.id}/assignments`, undefined, signal).then((r) => r.items) });
  const changed = providerId !== truck.providerId || driverId !== (truck.driverId ?? '');
  const providerName = providers?.find((p) => p.id === providerId)?.legalName ?? NO_DATA, driverName = driverId ? drivers?.find((d) => d.id === driverId)?.fullName ?? NO_DATA : NO_DRIVER;
  return (
    <FormDialog title={`Asignar ${truck.plate}`} icon={<ArrowLeftRight size={19} />} submit="Guardar asignación" size="md" disabled={!changed} onClose={onClose} onSubmit={async () => {
      await api.post(`/trucks/${truck.id}/assign`, { driverId: driverId || null, providerId });
      await refresh(qc, 'catalog');
      void refresh(qc, 'live');
      toast('Asignación guardada');
    }}>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Proveedor" required><Select value={providerId} onChange={(e) => { setProvider(e.target.value); setDriver(e.target.value === truck.providerId ? truck.driverId ?? '' : ''); }} options={providerOptions} /></Field>
        <Field label="Conductor" hint={drivers && !driverOptions.length ? 'Sin conductores activos' : undefined}><Select placeholder={NO_DRIVER} value={driverId} onChange={(e) => setDriver(e.target.value)} options={driverOptions} /></Field>
      </div>
      {changed && <Changes items={[...(providerId !== truck.providerId ? [{ label: 'Proveedor', from: truck.providerName ?? NO_DATA, to: providerName }] : []), ...(driverId !== (truck.driverId ?? '') ? [{ label: 'Conductor', from: truck.driverName ?? NO_DRIVER, to: driverName }] : [])]} />}
      <section><h3 className="mb-1 text-body font-bold">Historial</h3>
        {history.error ? <ErrorState compact error={history.error} retry={history.refetch} /> : !history.data ? <Loading rows={2} flush /> : !history.data.length ? <p className="text-ink-500">Sin historial</p> : (
          <ol className="divide-y divide-ink-100">{history.data.map((a) => <li key={a.id} className="py-2"><p><b>{a.driverName ?? NO_DRIVER}</b>, {a.providerName ?? NO_DATA}</p><p className="text-meta tabular-nums text-ink-500">Desde {dateTime(a.validFrom)}{a.validTo ? ` hasta ${dateTime(a.validTo)}` : ', vigente'}{a.assignedByName ? ` · ${a.assignedByName}` : ''}</p></li>)}</ol>)}
      </section>
    </FormDialog>
  );
}
