// Ajustes del proveedor: sus camiones, sus conductores, avisos, mapa y cuenta.
import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, ChevronRight, IdCard, Lock, LogOut, Map as MapIcon, MessageCircle, Pencil, Phone, Truck as TruckIcon, Volume2, type LucideIcon } from 'lucide-react';
import { nameOf, fullName, under, named } from '../../lib/fleet.ts';
import { openChat } from '../../lib/chat.ts';
import { buildBody, toValues, validate, type FieldDef } from '../../lib/form.ts';
import { dec } from '../../lib/format.ts';
import { TRUCK_STATE, VEHICLE } from '../../lib/labels.ts';
import { refresh } from '../../lib/queries.ts';
import { api, useMe } from '../../lib/session.tsx';
import type { VehicleType } from '@alas/core/types';
import type { TruckSize } from '../../lib/types.ts';
import { TruckPreview } from '../../map/TruckPreview.tsx';
import { signOut } from '../../shell/menu.ts';
import { PushSettings } from '../../shell/PushSettings.tsx';
import { FormDialog } from '../../ui/dialog.tsx';
import { Badge, Button, cx, Empty, ErrorState, Fact, Field, IconButton, Input, Loading, Page, Select, Switch } from '../../ui/kit.tsx';
import { MapOptions } from '../../ui/MapOptions.tsx';
import { SoundSwitch } from '../../ui/SoundSwitch.tsx';
import { SizePicker } from '../../ui/SizePicker.tsx';
import { keep, KEPT } from '../../lib/pending.ts';
import { toast } from '../../ui/toast.tsx';

interface OwnTruck { id: string; plate: string; brand: string | null; model: string | null; year: number | null; vehicleType: VehicleType; size: TruckSize; capacityKg: number | null; odometerRefKm: number | null; status: 'ACTIVO' | 'MANTENIMIENTO'; driverId: string | null; driverName: string | null; inTrip: boolean }
interface OwnDriver { id: string; fullName: string; phone: string | null }
interface OwnProvider { id: string; legalName: string; ruc: string | null; contact: string | null; phone: string | null; email: string | null }
interface AccountData { provider: OwnProvider; trucks: OwnTruck[]; drivers: OwnDriver[] }

/** Guarda y refresca lo que se ve en otras pantallas. */
function useSave() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ path, body }: { path: string; body: object }) => keep({ method: 'patch', path, body: body as Record<string, unknown>, label: path === '/account' ? 'Contacto' : path.includes('trucks') ? 'Camión' : 'Conductor' }), onSuccess: async (r) => { toast(r === 'ENVIADO' ? 'Guardado' : KEPT); if (r === 'ENVIADO') await refresh(qc, 'account', 'live', 'start-options'); } });
}

const TRUCK_FIELDS: FieldDef[] = [
  { key: 'model', label: 'Descripción', type: 'text', max: 60 }, { key: 'brand', label: 'Marca', type: 'text', max: 60 },
  { key: 'year', label: 'Año', type: 'integer', max: 4, check: (v) => (/^\d{4}$/.test(v) && Number(v) >= 1950 && Number(v) <= 2100 ? null : 'Ejemplo: 2019') }, { key: 'capacityKg', label: 'Carga (kg)', type: 'number', max: 10, check: (v) => (Number(v.replace(/\./g, '').replace(',', '.')) > 0 ? null : 'Mayor que cero.') },
];
const CONTACT_FIELDS: FieldDef[] = [{ key: 'contact', label: 'Contacto', type: 'text', max: 200 }, { key: 'phone', label: 'Teléfono', type: 'tel', max: 40 }, { key: 'email', label: 'Correo', type: 'email', max: 200 }];
const PHONE_FIELDS: FieldDef[] = [{ key: 'phone', label: 'Teléfono', type: 'tel', max: 40 }];

function useValues(fields: FieldDef[], row: object) {
  const r = row as Record<string, unknown>, [values, set] = useState(() => toValues(fields, r)), [tried, setTried] = useState(false), errors = validate(fields, values, r);
  return { body: () => buildBody(fields, values, r), ok: () => { setTried(true); return !Object.keys(errors).length; }, inputs: fields.map((f) => (
    <Field key={f.key} label={f.label} error={tried ? errors[f.key] : null}><Input type={f.type === 'email' || f.type === 'tel' ? f.type : 'text'} inputMode={f.type === 'integer' ? 'numeric' : f.type === 'number' ? 'decimal' : undefined} maxLength={f.max} value={String(values[f.key] ?? '')} onChange={(e) => set((x) => ({ ...x, [f.key]: e.target.value }))} /></Field>)) };
}

function TruckForm({ t, drivers, onClose }: { t: OwnTruck; drivers: OwnDriver[]; onClose: () => void }) {
  const me = useMe(), save = useSave(), form = useValues(TRUCK_FIELDS, t), [size, setSize] = useState(t.size), [driver, setDriver] = useState(t.driverId ?? ''), [rest, setRest] = useState(t.status === 'MANTENIMIENTO');
  const submit = async () => {
    if (!form.ok()) return false;
    const body = { ...form.body(), ...(size !== t.size && { size }), ...(driver !== (t.driverId ?? '') && { driverId: driver || null }), ...(rest !== (t.status === 'MANTENIMIENTO') && { status: rest ? 'MANTENIMIENTO' : 'ACTIVO' }) };
    if (Object.keys(body).length) await save.mutateAsync({ path: `/account/trucks/${t.id}`, body });
  };
  return (
    <FormDialog title={fullName(named(t))} submit="Guardar" icon={<TruckIcon size={19} />} onClose={onClose} onSubmit={submit}>
      <div data-field><SizePicker value={size} onChange={setSize} /></div>
      <Field label="Conductor" hint={t.inTrip ? 'En viaje: se cambia al terminar.' : null}><Select value={driver} disabled={t.inTrip} placeholder="Sin conductor" onChange={(e) => setDriver(e.target.value)} options={drivers.map((d) => ({ value: d.id, label: d.fullName }))} /></Field>
      <div className="grid grid-cols-2 gap-x-3 gap-y-4">{form.inputs}</div>
      <div data-field><Switch label="En mantenimiento" on={rest} busy={t.inTrip} onChange={setRest} className="rounded-xl bg-tint px-3.5" /></div>
      <div data-field className="flex items-center gap-3 rounded-xl px-3.5 py-2.5 ring-1 ring-inset ring-ink-200"><Lock size={15} aria-hidden className="shrink-0 text-ink-500" /><dl className="grid min-w-0 flex-1 grid-cols-2 gap-3"><Fact label="Tipo">{VEHICLE[t.vehicleType]}</Fact>{me.odometer && <Fact label="Odómetro">{t.odometerRefKm === null ? null : `${dec(t.odometerRefKm)} km`}</Fact>}</dl>
        <IconButton label="Pedir un cambio a la oficina" onClick={() => { onClose(); openChat(); }} className="-mr-2 text-brand-700"><MessageCircle size={18} aria-hidden /></IconButton></div>
    </FormDialog>
  );
}
function DriverForm({ d, onClose }: { d: OwnDriver; onClose: () => void }) {
  const save = useSave(), form = useValues(PHONE_FIELDS, d);
  return <FormDialog title={d.fullName} submit="Guardar" icon={<IdCard size={19} />} onClose={onClose} onSubmit={async () => { if (!form.ok()) return false; const body = form.body(); if (Object.keys(body).length) await save.mutateAsync({ path: `/account/drivers/${d.id}`, body }); }}>{form.inputs}</FormDialog>;
}
function ContactForm({ p, onClose }: { p: OwnProvider; onClose: () => void }) {
  const save = useSave(), form = useValues(CONTACT_FIELDS, p);
  return <FormDialog title="Contacto" submit="Guardar" icon={<Phone size={19} />} onClose={onClose} onSubmit={async () => { if (!form.ok()) return false; const body = form.body(); if (Object.keys(body).length) await save.mutateAsync({ path: '/account', body }); }}>{form.inputs}</FormDialog>;
}

function Section({ icon: Icon, title, count, children }: { icon: LucideIcon; title: string; count?: number | undefined; children: ReactNode }) {
  return <section aria-label={title} className="card overflow-hidden"><header className="flex h-14 items-center gap-3 px-4"><span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700"><Icon size={17} /></span><h2 className="flex-1 text-sm font-semibold text-ink-900">{title}</h2>{count !== undefined && <span className="text-body tabular-nums text-ink-500">{count}</span>}</header>{children}</section>;
}
const ROW = 'group flex w-full touch-manipulation items-center gap-3 border-t border-ink-100 px-4 text-left -outline-offset-2 transition-colors hover:bg-tint active:bg-brand-50';
const Go = () => <ChevronRight size={17} aria-hidden className="shrink-0 text-ink-400 transition-transform duration-200 group-hover:translate-x-0.5 group-active:translate-x-1" />;

export function Account() {
  const me = useMe(), q = useQuery({ queryKey: ['account'], queryFn: ({ signal }) => api.get<AccountData>('/account', undefined, signal) }), d = q.data;
  const [edit, setEdit] = useState<{ truck: OwnTruck } | { driver: OwnDriver } | 'contacto' | null>(null), close = () => setEdit(null);
  return (
    <Page title="Ajustes" scroll>
      <section aria-label="Tu cuenta" className="relative overflow-hidden rounded-[20px] bg-linear-to-br from-brand-500 to-brand-800 p-5 text-white shadow-e2">
        <img src="/marca-alas.png" alt="" width={256} height={201} className="pointer-events-none absolute -right-3 top-1/2 h-[92%] w-auto max-w-none -translate-y-1/2 select-none opacity-[.14]" />
        <p className="relative break-words text-[22px] font-light leading-tight tracking-[-.01em]">{d?.provider.legalName ?? me.fullName}</p>
        <p className="relative mt-0.5 text-meta text-white/80">{d ? (d.provider.ruc ? `RUC ${d.provider.ruc}` : 'Falta el RUC') : ' '}</p>
        <div className="relative mt-4 flex items-end justify-between gap-3"><p className="min-w-0 truncate text-body text-white/90">{d ? [d.provider.contact, d.provider.phone].filter(Boolean).join(' · ') || 'Sin contacto' : ' '}</p>
          <button type="button" disabled={!d} onClick={() => setEdit('contacto')} className="inline-flex h-10 shrink-0 items-center gap-2 rounded-full bg-white/15 px-4 text-body font-semibold transition enabled:hover:bg-white/25 enabled:active:scale-95"><Pencil size={14} aria-hidden />Editar</button></div>
      </section>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <div className="space-y-4">
          <Section icon={TruckIcon} title="Mis camiones" count={d?.trucks.length}>
            {!d ? (q.error ? <ErrorState error={q.error} retry={q.refetch} /> : <Loading rows={4} />) : !d.trucks.length ? <Empty title="Sin camiones" icon={<TruckIcon size={20} />} /> : <ul>{d.trucks.map((t) => (
              <li key={t.id}><button type="button" onClick={() => setEdit({ truck: t })} className={cx(ROW, 'h-[76px]')}>
                <TruckPreview size={t.size} className={cx('h-14 w-[72px] shrink-0 object-contain transition-transform duration-300 group-hover:scale-105 group-active:scale-95', t.status === 'MANTENIMIENTO' && 'opacity-45 grayscale')} />
                <span className="min-w-0 flex-1"><b className="block truncate text-[15px] font-semibold leading-5 text-ink-900">{nameOf(named(t))}</b><span className="block truncate text-meta text-ink-500">{under(named(t), [t.brand, t.year].filter(Boolean).join(' ') || VEHICLE[t.vehicleType])}</span><span className="block truncate text-meta text-ink-500">{t.driverName ?? 'Sin conductor'}</span></span>
                {t.inTrip ? <Badge tone="green" live>En viaje</Badge> : t.status !== 'ACTIVO' && <Badge tone={TRUCK_STATE[t.status].tone}>Mantenimiento</Badge>}<Go />
              </button></li>))}</ul>}
          </Section>
          <Section icon={IdCard} title="Conductores" count={d?.drivers.length}>
            {d && (!d.drivers.length ? <Empty title="Sin conductores" icon={<IdCard size={20} />} /> : <ul>{d.drivers.map((x) => (
              <li key={x.id}><button type="button" onClick={() => setEdit({ driver: x })} className={cx(ROW, 'h-[60px]')}><span className="min-w-0 flex-1"><b className="block truncate text-body font-semibold text-ink-900">{x.fullName}</b><span className="block truncate text-meta tabular-nums text-ink-500">{x.phone ?? 'Sin teléfono'}</span></span><Go /></button></li>))}</ul>)}
          </Section>
        </div>
        <div className="space-y-4">
          <Section icon={Bell} title="Notificaciones"><div className="border-t border-ink-100 px-4 py-1"><PushSettings fallback={<p className="py-3 text-body text-ink-600">No disponibles en este navegador.</p>} /></div></Section>
          <Section icon={Volume2} title="Sonidos"><div className="border-t border-ink-100 px-4 py-1"><SoundSwitch /></div></Section>
          <Section icon={MapIcon} title="Mapa"><div className="px-4 pb-2"><MapOptions /></div></Section>
          <Button className="w-full !min-h-12" icon={<LogOut size={16} aria-hidden />} onClick={signOut}>Salir</Button>
        </div>
      </div>
      {edit === 'contacto' ? d && <ContactForm p={d.provider} onClose={close} /> : edit && ('truck' in edit ? <TruckForm key={edit.truck.id} t={edit.truck} drivers={d?.drivers ?? []} onClose={close} /> : <DriverForm key={edit.driver.id} d={edit.driver} onClose={close} />)}
    </Page>
  );
}
