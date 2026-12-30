import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarX2, Plus, Tag } from 'lucide-react';
import type { Currency, TariffLevel } from '@alas/core/types';
import { fullName, named } from '../../lib/fleet.ts';
import { date, dayPy, money, NO_DATA, parseDecimal, parseMinor, price } from '../../lib/format.ts';
import { CURRENCY, options, TARIFF_LEVEL, VEHICLE, type Tone } from '../../lib/labels.ts';
import { refresh, useCatalog, useOptions } from '../../lib/queries.ts';
import { api, useMe } from '../../lib/session.tsx';
import { LEVELS, levelOf, NEEDS, priceText, validity, type Validity } from '../../lib/tariffs.ts';
import type { TariffRow } from '../../lib/types.ts';
import { Button, Empty, Field, Input, Segmented, Select, StateBadge, Textarea, Val } from '../../ui/kit.tsx';
import { Changes, FormDialog } from '../../ui/dialog.tsx';
import { DataTable, type Column } from '../../ui/table.tsx';
import { toast } from '../../ui/toast.tsx';
import { SectionHead, Who } from './Catalog.tsx';

type Row = TariffRow & { providerName?: string | null; plate?: string | null; truckName?: string | null; routeName?: string | null };
const STATE: Record<Validity, { label: string; tone: Tone }> = { VIGENTE: { label: 'Vigente', tone: 'green' }, FUTURA: { label: 'Futura', tone: 'brand' }, CERRADA: { label: 'Cerrada', tone: 'slate' } };
const scopeText = (t: Row) => [fullName(t), t.providerName, t.routeName, t.vehicleType && VEHICLE[t.vehicleType]].filter(Boolean).join(', ') || 'Todos los viajes';

export function Tariffs() {
  const me = useMe(), canEdit = me.can('catalog.edit'), q = useCatalog('tariffs'), today = dayPy(api.now());
  const [show, setShow] = useState<'vigentes' | 'todas'>('vigentes'), [creating, setCreating] = useState(false), [closing, setClosing] = useState<Row | null>(null);
  const rows = useMemo(() => (q.data as Row[] | undefined)?.filter((t) => show === 'todas' || validity(t, today) !== 'CERRADA').sort((a, b) => LEVELS.indexOf(levelOf(a)) - LEVELS.indexOf(levelOf(b)) || b.validFrom.localeCompare(a.validFrom)), [q.data, show, today]);
  const columns: Column<Row>[] = [
    { key: 'l', head: 'Se aplica a', w: 'minmax(240px,2fr)', cell: (t) => { const l = levelOf(t); return <Who icon={<span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 font-bold tabular-nums text-brand-700">{LEVELS.indexOf(l) + 1}</span>} name={scopeText(t)} note={TARIFF_LEVEL[l]} />; } },
    { key: 'p', head: 'Precio', w: '176px', right: true, cell: (t) => <Val strong>{priceText(t, t.currency)}</Val> },
    { key: 'v', head: 'Vigencia', w: '176px', cell: (t) => <span className="tabular-nums">{date(t.validFrom)} {t.validTo ? `a ${date(t.validTo)}` : 'en adelante'}</span> },
    { key: 'e', head: 'Estado', w: '130px', cell: (t) => <StateBadge chip meta={STATE[validity(t, today)]} /> },
    ...(canEdit ? [{ key: 'a', head: '', w: '78px', right: true, cell: (t: Row) => validity(t, today) !== 'CERRADA' && <Button small onClick={() => setClosing(t)}>Cerrar</Button> }] : []),
  ];
  const add = canEdit && <Button kind="primary" icon={<Plus size={16} aria-hidden />} onClick={() => setCreating(true)}>Nueva tarifa</Button>;
  return <>
    <SectionHead title="Tarifas" count={rows?.length} right={add}><Segmented label="Mostrar" value={show} onChange={setShow} options={[{ value: 'vigentes', label: 'Vigentes' }, { value: 'todas', label: 'Todas' }]} /></SectionHead>
    <DataTable label="Tarifas" rowHeight={60} rows={rows} columns={columns} rowKey={(t) => t.id} error={q.error} retry={q.refetch} dim={(t) => validity(t, today) === 'CERRADA'} empty={<Empty title={q.data?.length ? 'Sin tarifas vigentes' : 'Sin tarifas'} />} />
    {creating && <NewTariff onClose={() => setCreating(false)} />}
    {closing && <Close t={closing} today={today} onClose={() => setClosing(null)} />}
  </>;
}

function NewTariff({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient(), [level, setLevel] = useState<TariffLevel>('PROVEEDOR'), [mode, setMode] = useState<'km' | 'viaje'>('km'), [tried, setTried] = useState(false);
  const [f, setF] = useState({ truckId: '', providerId: '', vehicleType: '', routeId: '', price: '', currency: 'PYG', validFrom: dayPy(api.now()), validTo: '', notes: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const lists = {
    truckId: { label: 'Camión', options: useOptions(useCatalog('trucks').data, (t) => fullName(named(t))) }, providerId: { label: 'Proveedor', options: useOptions(useCatalog('providers').data?.filter((p) => p.active), (p) => p.legalName) },
    vehicleType: { label: 'Tipo de vehículo', options: options(VEHICLE) }, routeId: { label: 'Ruta', options: useOptions(useCatalog('routes').data?.filter((r) => r.active), (r) => r.name) },
  };
  const cur = f.currency as Currency, amount = mode === 'km' ? parseDecimal(f.price) : parseMinor(f.price, cur);
  const badPrice = amount === null || Number(amount) <= 0 || (mode === 'km' ? (amount.split('.')[1]?.length ?? 0) > 4 : amount.length > 15), badDates = !f.validFrom || (!!f.validTo && f.validTo < f.validFrom), needs = NEEDS[level];
  return (
    <FormDialog title="Nueva tarifa" icon={<Tag size={19} />} submit="Crear tarifa" size="md" onClose={onClose} onSubmit={async () => {
      setTried(true);
      if (badPrice || badDates || needs.some((k) => !f[k])) return false;
      await api.post('/tariffs', { ...Object.fromEntries(needs.map((k) => [k, f[k]])), ...(mode === 'km' ? { pricePerKm: amount } : { fixedMinor: amount }), currency: f.currency, validFrom: f.validFrom, validTo: f.validTo || null, notes: f.notes.trim() || null });
      await refresh(qc, 'catalog');
      void refresh(qc, 'dashboard');
      toast('Tarifa creada');
    }}>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Alcance" required className={needs.length === 1 ? '' : 'col-span-full'}><Select value={level} onChange={(e) => setLevel(e.target.value as TariffLevel)} options={LEVELS.map((l) => ({ value: l, label: TARIFF_LEVEL[l] }))} /></Field>
        {needs.map((k) => <Field key={k} label={lists[k].label} required error={tried && !f[k] ? 'Elegí una opción.' : null}><Select placeholder="Elegí una opción" value={f[k]} onChange={set(k)} options={lists[k].options} /></Field>)}
        <Field label="Cobro" required className="col-span-full"><Segmented grid label="Cobro" value={mode} onChange={setMode} options={[{ value: 'km', label: 'Por km' }, { value: 'viaje', label: 'Precio fijo por viaje' }]} /></Field>
        <Field label={mode === 'km' ? 'Precio por km' : 'Precio por viaje'} required hint={badPrice ? undefined : mode === 'km' ? price(amount, cur) : money(amount, cur)} error={badPrice && (tried || f.price) ? `Precio no válido. Ejemplo: ${mode === 'km' ? '3500,5' : '600000'}` : null}><Input inputMode="decimal" value={f.price} onChange={set('price')} /></Field>
        <Field label="Moneda" required><Select value={f.currency} onChange={set('currency')} options={options(CURRENCY)} /></Field>
        <Field label="Vigente desde" required><Input type="date" value={f.validFrom} onChange={set('validFrom')} /></Field>
        <Field label="Vigente hasta" error={badDates ? 'Revisá las fechas.' : null} tip="Vacío: sin fecha de cierre"><Input type="date" value={f.validTo} onChange={set('validTo')} /></Field>
        <Field label="Notas" className="col-span-full"><Textarea rows={2} maxLength={1000} value={f.notes} onChange={set('notes')} /></Field>
      </div>
    </FormDialog>
  );
}

function Close({ t, today, onClose }: { t: Row; today: string; onClose: () => void }) {
  const qc = useQueryClient(), [validTo, setTo] = useState(today < t.validFrom ? t.validFrom : t.validTo && t.validTo < today ? t.validTo : today);
  const bad = !validTo || validTo < t.validFrom || (t.validTo !== null && validTo > t.validTo);
  return (
    <FormDialog title="Cerrar tarifa" icon={<CalendarX2 size={19} />} submit="Cerrar tarifa" danger onClose={onClose} disabled={bad} onSubmit={async () => { await api.post(`/tariffs/${t.id}/close`, { validTo }); await refresh(qc, 'catalog'); void refresh(qc, 'dashboard'); toast('Tarifa cerrada'); }}>
      <Field label="Último día de vigencia" required error={bad ? `Desde el ${date(t.validFrom)}${t.validTo ? ` hasta el ${date(t.validTo)}` : ''}.` : null}><Input type="date" min={t.validFrom} max={t.validTo ?? undefined} value={validTo} onChange={(e) => setTo(e.target.value)} /></Field>
      <Changes items={[{ label: 'Se aplica a', to: scopeText(t) }, { label: 'Precio', to: priceText(t, t.currency), strong: true }, { label: 'Vigente hasta', from: t.validTo ? date(t.validTo) : 'Sin fecha', to: bad ? NO_DATA : date(validTo) }]} />
    </FormDialog>
  );
}
