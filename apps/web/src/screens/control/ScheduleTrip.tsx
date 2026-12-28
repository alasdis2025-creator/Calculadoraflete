import { useState } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { dayPy, localToIso } from '../../lib/format.ts';
import { refresh, useCatalog, useOptions } from '../../lib/queries.ts';
import { api } from '../../lib/session.tsx';
import type { TripDetail } from '../../lib/types.ts';
import { Field, Input, Notice, Select } from '../../ui/kit.tsx';
import { FormDialog } from '../../ui/dialog.tsx';
import { toast } from '../../ui/toast.tsx';

/** Deja un viaje listo para más adelante. */
export function ScheduleTrip({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const trucks = useCatalog('trucks'), routes = useCatalog('routes').data, places = useCatalog('places').data;
  const [f, setF] = useState({ truckId: '', routeId: '', originPlaceId: '', destinationPlaceId: '', when: `${dayPy(api.now())}T08:00` }), [tried, setTried] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const ready = trucks.data?.filter((t) => t.status === 'ACTIVO' && t.driverId), truck = ready?.find((t) => t.id === f.truckId), iso = localToIso(f.when);
  const placeOptions = useOptions(places?.filter((p) => p.active), (p) => p.name), routeOptions = useOptions(routes?.filter((r) => r.active), (r) => r.name);
  const missing = tried && 'Elegí una opción.';
  return (
    <FormDialog title="Programar viaje" submit="Programar" size="md" onClose={onClose} onSubmit={async () => {
      setTried(true);
      if (!truck?.driverId || !iso || (!f.routeId && !(f.originPlaceId && f.destinationPlaceId))) return false;
      const t = await api.post<TripDetail>('/trips', { truckId: truck.id, driverId: truck.driverId, routeId: f.routeId || null, originPlaceId: f.routeId ? null : f.originPlaceId, destinationPlaceId: f.routeId ? null : f.destinationPlaceId, scheduledFor: iso });
      await refresh(qc, '/trips', 'dashboard', 'start-options');
      toast(`Viaje ${t.code} programado`);
    }}>
      {ready && !ready.length && <Notice>Ningún camión tiene conductor. <Link to="/ajustes/camiones" className="font-semibold underline">Asignar</Link></Notice>}
      <div className="grid grid-cols-2 gap-3.5 max-md:grid-cols-1">
        <Field label="Camión" required error={!truck ? missing || null : null}><Select placeholder="Elegí un camión" value={f.truckId} onChange={set('truckId')} options={(ready ?? []).map((t) => ({ value: t.id, label: `${t.plate} · ${t.driverName ?? ''}` }))} /></Field>
        <Field label="Salida prevista" required error={tried && !iso ? 'Falta fecha y hora.' : null}><Input type="datetime-local" value={f.when} onChange={set('when')} /></Field>
        <Field label="Ruta" className="col-span-full"><Select placeholder="Sin ruta" value={f.routeId} onChange={set('routeId')} options={routeOptions} /></Field>
        {!f.routeId && <><Field label="Origen" required error={!f.originPlaceId ? missing || null : null}><Select placeholder="Elegí un lugar" value={f.originPlaceId} onChange={set('originPlaceId')} options={placeOptions} /></Field>
          <Field label="Destino" required error={!f.destinationPlaceId ? missing || null : null}><Select placeholder="Elegí un lugar" value={f.destinationPlaceId} onChange={set('destinationPlaceId')} options={placeOptions} /></Field></>}
      </div>
    </FormDialog>
  );
}
