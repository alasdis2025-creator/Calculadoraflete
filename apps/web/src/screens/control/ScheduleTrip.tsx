import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Check } from 'lucide-react';
import { sizeOf } from '../../lib/fleet.ts';
import { countdown, dayPy, duration, localToIso, time } from '../../lib/format.ts';
import { refresh, useCatalog } from '../../lib/queries.ts';
import { api } from '../../lib/session.tsx';
import type { TripDetail } from '../../lib/types.ts';
import { cx, ErrorState, Field, Input, Loading, Notice, Select, useNow } from '../../ui/kit.tsx';
import { FormDialog } from '../../ui/dialog.tsx';
import { toast } from '../../ui/toast.tsx';
import { TruckGlyph } from '../../ui/TruckGlyph.tsx';

const MIN = 60_000, stamp = (ms: number) => ({ day: dayPy(ms), hour: time(ms) });
/** Salidas de un toque. */
const QUICK: { label: string; at: (now: number) => { day: string; hour: string } }[] = [
  { label: 'En 30 min', at: (now) => stamp(now + 30 * MIN) }, { label: 'En 1 h', at: (now) => stamp(now + 60 * MIN) }, { label: 'En 2 h', at: (now) => stamp(now + 120 * MIN) }, { label: 'Mañana 07:00', at: (now) => ({ day: dayPy(now + 1440 * MIN), hour: '07:00' }) },
];
/** Deja un viaje listo para más adelante: quién, con qué camión y cuándo sale. */
export function ScheduleTrip({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient(), now = useNow(5_000), all = useCatalog('trucks');
  const [f, setF] = useState(() => ({ providerId: '', truckId: '', ...stamp(Math.ceil((api.now() + 30 * MIN) / (30 * MIN)) * 30 * MIN) })), [tried, setTried] = useState(false);
  const ready = useMemo(() => all.data?.filter((t) => t.status === 'ACTIVO' && t.driverId), [all.data]);
  const providers = useMemo(() => [...new Map(ready?.map((t) => [t.providerId, t.providerName ?? ''])).entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)), [ready]);
  // Con un solo proveedor o un solo camión no hay nada que elegir.
  const providerId = f.providerId || (providers.length === 1 ? providers[0]!.value : ''), trucks = ready?.filter((t) => t.providerId === providerId) ?? [], truck = trucks.find((t) => t.id === f.truckId) ?? (trucks.length === 1 ? trucks[0] : undefined);
  const iso = f.day && f.hour ? localToIso(`${f.day}T${f.hour}`) : null, left = iso ? Date.parse(iso) - now : null, past = left !== null && left < -MIN;
  return (
    <FormDialog title="Programar viaje" icon={<CalendarClock size={19} />} submit="Programar" onClose={onClose} onSubmit={async () => {
      setTried(true);
      if (!truck?.driverId || !iso || past) return false;
      await api.post<TripDetail>('/trips', { truckId: truck.id, driverId: truck.driverId, scheduledFor: iso });
      await refresh(qc, '/trips', 'dashboard', 'start-options');
      toast(`${truck.plate} programado`);
    }}>
      {!ready ? (all.error ? <ErrorState compact error={all.error} retry={all.refetch} /> : <Loading rows={3} flush />) : !ready.length ? <Notice>Ningún camión tiene conductor. <Link to="/ajustes/camiones" className="font-semibold underline">Asignar</Link></Notice> : <>
        <Field label="Proveedor" required error={tried && !providerId ? 'Elegí un proveedor.' : null}><Select placeholder="Elegí un proveedor" value={providerId} onChange={(e) => setF({ ...f, providerId: e.target.value, truckId: '' })} options={providers} /></Field>
        {providerId && <div data-field role="group" aria-label="Camión">
          <p className="mb-1 text-meta font-semibold text-ink-700">Camión</p>
          <ul className="grid max-h-[196px] grid-cols-2 gap-2 overflow-y-auto p-0.5 max-[359px]:grid-cols-1">{trucks.map((t) => { const on = t.id === truck?.id; return (
            <li key={t.id}><button type="button" aria-pressed={on} onClick={() => setF({ ...f, providerId, truckId: t.id })} className={cx('relative flex min-h-[58px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left ring-1 ring-inset transition duration-150 active:scale-[.98]', on ? 'bg-brand-50 ring-brand-600' : 'ring-ink-200 hover:ring-brand-300')}>
              <TruckGlyph size={sizeOf(t)} className={on ? 'text-brand-700' : 'text-ink-500'} /><span className="min-w-0"><b className="block text-body font-semibold text-ink-900">{t.plate}</b><span className="block truncate text-meta text-ink-500">{t.driverName}</span></span>
              {on && <span aria-hidden className="absolute right-1.5 top-1.5 grid h-4 w-4 place-items-center rounded-full bg-brand-600 text-white"><Check size={11} strokeWidth={3} /></span>}
            </button></li>); })}</ul>
          {tried && !truck && <p className="mt-1 text-meta font-semibold text-red-700">Elegí un camión.</p>}
        </div>}
        <div className="grid grid-cols-[1.35fr_1fr] gap-3">
          <Field label="Fecha" required error={tried && !f.day ? 'Falta la fecha.' : null}><Input type="date" min={dayPy(now)} value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} /></Field>
          <Field label="Hora" required error={tried && !f.hour ? 'Falta la hora.' : null}><Input type="time" value={f.hour} onChange={(e) => setF({ ...f, hour: e.target.value })} /></Field>
        </div>
        <div data-field className="flex flex-wrap gap-1.5">{QUICK.map((x) => { const v = x.at(now), on = v.day === f.day && v.hour === f.hour; return <button key={x.label} type="button" aria-pressed={on} onClick={() => setF({ ...f, ...x.at(api.now()) })} className={cx('min-h-8 rounded-full px-3 text-meta font-semibold transition duration-150 active:scale-95 max-md:min-h-10', on ? 'bg-brand-600 text-white' : 'bg-tint text-ink-700 hover:bg-brand-50 hover:text-brand-700')}>{x.label}</button>; })}</div>
        {left !== null && <p data-field role="status" className={cx('text-body', past ? 'font-semibold text-red-700' : 'text-ink-600')}>{past ? 'Esa hora ya pasó.' : <>Sale en <b className="font-semibold tabular-nums text-brand-700">{left < MIN ? 'menos de 1 min' : left >= 1440 * MIN ? countdown(left) : duration(Math.ceil(left / MIN) * 60)}</b></>}</p>}
      </>}
    </FormDialog>
  );
}
