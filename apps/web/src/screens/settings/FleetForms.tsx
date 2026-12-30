// Altas desde la ficha del proveedor: el proveedor ya viene puesto y se pide lo justo.
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Building2, IdCard, Layers, Link2, Minus, Plus, Smartphone, Truck as TruckIcon, UserRound } from 'lucide-react';
import { ApiError } from '../../lib/api.ts';
import { UNIT, unitErrors, unitsBody, usernameFor, type Board, type Unit } from '../../lib/board.ts';
import type { FieldDef } from '../../lib/form.ts';
import { byName, fullName, named } from '../../lib/fleet.ts';
import { dayPy } from '../../lib/format.ts';
import { options, VEHICLE } from '../../lib/labels.ts';
import { useKeep } from '../../lib/pending.ts';
import { refresh, useCatalog } from '../../lib/queries.ts';
import { plain } from '../../lib/search.ts';
import { api, useMe } from '../../lib/session.tsx';
import type { Driver, Provider, Truck, UserRow } from '../../lib/types.ts';
import { cx, IconButton, Input, Select } from '../../ui/kit.tsx';
import { FormDialog } from '../../ui/dialog.tsx';
import { useAppear } from '../../ui/motion.tsx';
import { toast } from '../../ui/toast.tsx';
import { CatalogForm } from './Catalog.tsx';
import { PROVIDER_FIELDS, truckFields } from './fields.ts';

type Body = Record<string, unknown>;
interface Of { provider: Provider; board: Board; onClose: () => void }
const without = (fields: FieldDef[], key: string) => fields.filter((f) => f.key !== key);
const priceCheck = (v: string) => (/^[\d.]+(,\d{1,4})?$/.test(v) && /[1-9]/.test(v) ? null : 'Ejemplo: 4.800');
export const longPassword = (v: string) => (v.length >= 10 ? null : 'Mínimo 10 caracteres.');
/** Lo que lleva varios pedidos: si uno falla, reintentar sigue desde ahí y no repite lo hecho. */
function useSteps() {
  const qc = useQueryClient(), done = useRef<Record<string, string>>({});
  return {
    once: async (key: string, run: () => Promise<{ id: string }>) => (done.current[key] ??= (await run()).id),
    finish: async (run: () => Promise<void>, text: string) => { try { await run(); toast(text); } finally { await refresh(qc, 'catalog'); void refresh(qc, 'live', 'dashboard'); } },
  };
}

export function NewProvider({ onClose, onDone }: { onClose: () => void; onDone: (name: string) => void }) {
  const save = useKeep();
  return <CatalogForm name="providers" title="Nuevo proveedor" icon={<Building2 size={19} />} submit="Crear proveedor" row={null} fields={PROVIDER_FIELDS} onClose={onClose} send={async (body) => {
    await save({ method: 'post', path: '/providers/setup', body: { provider: body, units: [] }, label: `Proveedor ${String(body['legalName'])}` }, 'Proveedor creado', 'catalog', 'live');
    onDone(String(body['legalName']));
  }} />;
}

export function NewTruck({ provider, board, onClose }: Of) {
  const me = useMe(), save = useKeep(), all = useCatalog('trucks').data ?? [], { once, finish } = useSteps(), base = without(truckFields([], !!me.odometer, all), 'providerId'), at = base.findIndex((f) => f.key === 'size');
  const fields: FieldDef[] = [...base.slice(0, at), { key: 'pricePerKm', label: 'Precio por km (Gs.)', type: 'number', tip: 'Vale desde hoy. Vacío: usa el del proveedor o el general', check: priceCheck }, ...base.slice(at),
    ...(board.drivers.length ? [{ key: 'driverId', label: 'Conductor habitual', type: 'select', none: 'Ninguno', more: true, options: board.drivers.map((d) => ({ value: d.id, label: d.fullName })) } satisfies FieldDef] : [])];
  return <CatalogForm name="trucks" title={`Camión para ${provider.legalName}`} icon={<TruckIcon size={19} />} submit="Agregar camión" row={null} fields={fields} onClose={onClose} send={async ({ pricePerKm, driverId, ...rest }: Body) => {
    const body = { ...rest, providerId: provider.id };
    if (!pricePerKm && !driverId) { await save({ method: 'post', path: '/trucks', body, label: `Camión ${String(rest['model'])}` }, 'Camión agregado', 'catalog', 'live', 'dashboard'); return; }
    await finish(async () => {
      const id = await once('camión', () => api.post('/trucks', body));
      if (pricePerKm) await api.post(`/trucks/${id}/price`, { pricePerKm: String(pricePerKm), currency: 'PYG', validFrom: dayPy(api.now()) });
      if (driverId) await api.post(`/trucks/${id}/assign`, { driverId, providerId: provider.id });
    }, 'Camión agregado');
  }} />;
}

/** Usuario y contraseña con los que entra a la app. El usuario se propone solo con el nombre. */
const access = (users: UserRow[], from: string | null, when?: FieldDef['when']): FieldDef[] => {
  const taken = users.map((u) => u.username), extra = when ? { when } : {};
  return [{ key: 'username', label: 'Usuario', type: 'text', required: true, max: 40, tip: 'Con esto entra a la app. Después no se cambia', check: (v) => (/\s/.test(v) ? 'Sin espacios.' : taken.includes(v.toLowerCase()) ? 'Ya está en uso.' : null), ...(from === null ? { suggest: (v) => usernameFor(String(v['fullName'] ?? ''), taken) } : { initial: usernameFor(from, taken) }), ...extra },
    { key: 'password', label: 'Contraseña', type: 'password', required: true, tip: 'Mínimo 10 caracteres', check: longPassword, ...extra }];
};
const same = (a: string, b: string) => plain(a).trim().replace(/\s+/g, ' ') === plain(b).trim().replace(/\s+/g, ' ');
const driverOf = async (userId: string): Promise<{ id: string }> => { const d = (await api.all<Driver>('/drivers')).find((x) => x.userId === userId); if (!d) throw new ApiError(0, 'SIN_FICHA', 'El usuario quedó creado, pero falta su ficha de conductor.'); return d; };

export function NewDriver({ provider, board, onClose }: Of) {
  const users = useCatalog('users').data ?? [], save = useKeep(), { once, finish } = useSteps(), withApp = (v: Record<string, string | boolean>) => v['app'] === true;
  const fields: FieldDef[] = [{ key: 'fullName', label: 'Nombre completo', type: 'text', required: true }, { key: 'phone', label: 'Teléfono', type: 'tel', max: 40 }, { key: 'app', label: 'Usa la app', type: 'bool', wide: true }, ...access(users, null, withApp),
    ...(board.trucks.length ? [{ key: 'truckId', label: 'Camión habitual', type: 'select', none: 'Ninguno', more: true, wide: true, tip: 'Le aparece primero en la app', options: truckOptions(board) } satisfies FieldDef] : [])];
  return <CatalogForm name="drivers" title={`Conductor para ${provider.legalName}`} icon={<IdCard size={19} />} submit="Agregar conductor" row={null} fields={fields} onClose={onClose} send={async ({ app, username, password, truckId, ...rest }: Body) => {
    const name = String(rest['fullName']), known = board.drivers.find((d) => same(d.fullName, name));
    if (known && (!app || known.userId)) throw new ApiError(0, 'REPETIDO', `${known.fullName} ya está en ${provider.legalName}.`);
    if (!app && !truckId) { await save({ method: 'post', path: '/drivers', body: { ...rest, providerId: provider.id }, label: `Conductor ${name}` }, 'Conductor agregado', 'catalog', 'live'); return; }
    await finish(async () => {
      let id: string;
      if (app) {
        const userId = await once('usuario', () => api.post('/users', { username, password, fullName: name, role: 'CONDUCTOR', providerId: provider.id }));
        id = await once('ficha', () => driverOf(userId));
        if (rest['phone']) await api.patch(`/drivers/${id}`, { phone: rest['phone'] });
      } else id = await once('ficha', () => api.post('/drivers', { ...rest, providerId: provider.id }));
      if (truckId) await api.post(`/trucks/${String(truckId)}/assign`, { driverId: id, providerId: provider.id });
    }, 'Conductor agregado');
  }} />;
}
/** Sus camiones para elegir el habitual, con quién lo tiene ahora. */
export const truckOptions = (b: Board, driverId?: string) => {
  const names = new Map(b.drivers.map((d) => [d.id, d.fullName]));
  return [...b.trucks].sort((x, y) => byName(named(x), named(y))).map((t: Truck) => ({ value: t.id, label: fullName(named(t)), ...(t.driverId && t.driverId !== driverId ? { note: `Habitual de ${names.get(t.driverId) ?? t.driverName ?? 'otro'}` } : {}) }));
};

/** El usuario de la app de un conductor: crearle uno, darle uno que ya existe o cambiarle la contraseña. */
export function DriverAccess({ driver, provider, board, onClose }: Of & { driver: Driver & { username?: string | null } }) {
  const users = useCatalog('users').data ?? [], drivers = useCatalog('drivers').data ?? [], { once, finish } = useSteps();
  if (driver.userId) return <CatalogForm name="users" title={driver.fullName} icon={<Smartphone size={19} />} submit="Cambiar contraseña" row={null} onClose={onClose}
    fields={[{ key: 'password', label: `Nueva contraseña de ${driver.username ?? 'su usuario'}`, type: 'password', required: true, wide: true, tip: 'Mínimo 10 caracteres. Se cierran sus sesiones', check: longPassword }]}
    send={({ password }) => finish(async () => { await api.patch(`/users/${driver.userId}`, { password }); }, 'Contraseña cambiada')} />;
  const used = new Set(drivers.map((d) => d.userId)), free = users.filter((u) => u.role === 'CONDUCTOR' && u.active && !used.has(u.id));
  const fields: FieldDef[] = [...(free.length ? [{ key: 'userId', label: 'Cuenta', type: 'select', none: 'Crear una nueva', wide: true, options: free.map((u) => ({ value: u.id, label: `${u.fullName} (${u.username})` })) } satisfies FieldDef] : []), ...access(users, driver.fullName, (v) => !v['userId'])];
  return <CatalogForm name="users" title={`Usuario de ${driver.fullName}`} icon={<Smartphone size={19} />} submit="Darle acceso" row={null} fields={fields} onClose={onClose} send={({ userId, username, password }) => finish(async () => {
    const account = { username, password, fullName: driver.fullName, role: 'CONDUCTOR' };
    // Con el proveedor puesto, el servidor lo une a su ficha por el nombre. Si hay dos iguales, se une a mano a esta.
    if (!userId && board.drivers.filter((d) => same(d.fullName, driver.fullName)).length === 1) { await once('usuario', () => api.post('/users', { ...account, providerId: provider.id })); return; }
    await api.patch(`/drivers/${driver.id}`, { userId: userId ?? await once('usuario', () => api.post('/users', account)) });
  }, 'Ya puede entrar a la app')} />;
}

function Stepper({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <div data-field role="group" aria-label={label} className="flex items-center justify-between gap-2 rounded-2xl bg-tint py-1.5 pl-4 pr-1.5"><span className="text-body font-semibold text-ink-800">{label}</span>
      <span className="flex items-center gap-1"><IconButton label={`Menos ${label.toLowerCase()}`} disabled={value <= 0} onClick={() => onChange(value - 1)} className="bg-white shadow-e1"><Minus size={16} aria-hidden /></IconButton><output className="w-9 text-center text-xl font-light tabular-nums">{value}</output><IconButton label={`Más ${label.toLowerCase()}`} disabled={value >= 40} onClick={() => onChange(value + 1)} className="bg-white shadow-e1"><Plus size={16} aria-hidden /></IconButton></span></div>
  );
}
/** Varios camiones y conductores de una vez. Cada fila es un camión con su conductor habitual. */
export function AddMany({ provider, onClose }: { provider: Provider; onClose: () => void }) {
  const save = useKeep(), [trucks, setTrucks] = useState(2), [drivers, setDrivers] = useState(0), [all, setAll] = useState<Unit[]>([UNIT]), [tried, setTried] = useState(false), box = useRef<HTMLUListElement>(null);
  const count = Math.max(trucks, drivers), rows = Array.from({ length: count }, (_, i) => all[i] ?? UNIT), errors = tried ? unitErrors(rows, trucks, drivers) : [];
  useAppear(box, { from: { y: 14 }, each: 0.05 });
  const put = (i: number, k: keyof Unit) => (e: { target: { value: string } }) => setAll((old) => Array.from({ length: Math.max(old.length, i + 1) }, (_, j) => ({ ...(old[j] ?? UNIT), ...(j === i ? { [k]: e.target.value } : {}) })));
  return (
    <FormDialog title={`Varios para ${provider.legalName}`} icon={<Layers size={19} />} size="lg" submit="Agregar" disabled={!count} onClose={onClose} onSubmit={async () => {
      setTried(true);
      if (unitErrors(rows, trucks, drivers).some((e) => e.plate || e.driverName)) return false;
      await save({ method: 'post', path: '/providers/setup', body: { providerId: provider.id, units: unitsBody(rows, trucks, drivers) }, label: `Proveedor ${provider.legalName}` }, 'Agregado', 'catalog', 'live');
    }}>
      <div className="grid gap-3 md:grid-cols-2"><Stepper label="Camiones" value={trucks} onChange={setTrucks} /><Stepper label="Conductores" value={drivers} onChange={setDrivers} /></div>
      <ul ref={box} className="space-y-2">{rows.map((r, i) => { const both = i < trucks && i < drivers; return (
        <li key={i} className={cx('grid items-center gap-2', drivers > 0 && 'md:grid-cols-[minmax(0,1.25fr)_28px_minmax(0,1fr)]')}>
          {i < trucks ? <div className="flex gap-2 rounded-2xl p-2 ring-1 ring-ink-200"><span aria-hidden className="grid w-7 shrink-0 place-items-center text-meta font-bold tabular-nums text-ink-400">{i + 1}</span>
            <Input aria-label={`Chapa del camión ${i + 1}`} aria-invalid={!!errors[i]?.plate || undefined} title={errors[i]?.plate} placeholder="Chapa" maxLength={12} value={r.plate} onChange={put(i, 'plate')} className="min-w-0 !flex-1 font-semibold uppercase placeholder:font-normal placeholder:normal-case" />
            <Select aria-label={`Tipo del camión ${i + 1}`} value={r.vehicleType} onChange={put(i, 'vehicleType')} options={options(VEHICLE)} className="min-w-0 !flex-1" /></div> : <span className="max-md:hidden" />}
          {drivers > 0 && <span aria-hidden className="grid place-items-center max-md:hidden">{both && <Link2 size={17} className="text-brand-500" />}</span>}
          {i < drivers && <div className={cx('flex gap-2 rounded-2xl p-2 ring-1 ring-ink-200', both && 'max-md:-mt-3 max-md:rounded-t-none max-md:border-t-0')}><span aria-hidden className="grid w-7 shrink-0 place-items-center text-ink-400"><UserRound size={16} /></span>
            <Input aria-label={`Nombre del conductor ${i + 1}`} aria-invalid={!!errors[i]?.driverName || undefined} title={errors[i]?.driverName} placeholder={both ? 'Su conductor habitual' : 'Conductor'} maxLength={200} value={r.driverName} onChange={put(i, 'driverName')} className="min-w-0 !flex-1" /></div>}
        </li>); })}</ul>
      {errors.some((e) => e.plate || e.driverName) && <p role="alert" className="text-meta font-semibold text-red-700">{errors.some((e) => e.plate === 'Repetida.') ? 'Hay una chapa repetida.' : 'Completá lo marcado en rojo.'}</p>}
    </FormDialog>
  );
}
