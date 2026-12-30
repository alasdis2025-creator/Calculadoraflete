import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus, Wallet } from 'lucide-react';
import type { Currency } from '@alas/core/types';
import { addMonths, date, dayPy, int, km, money, monthName, monthRange } from '../lib/format.ts';
import { CURRENCY, options } from '../lib/labels.ts';
import { canApproveSettlement } from '../lib/perms.ts';
import { refresh, useCatalog, useOptions, usePaged } from '../lib/queries.ts';
import { api, useMe } from '../lib/session.tsx';
import type { MonthlyRow, Settlement, SettlementDetail, SettlementStatus, SettlementSummary, Trip } from '../lib/types.ts';
import { Button, cx, Empty, ErrorState, Field, IconButton, Input, Loading, Notice, Page, Segmented, Select, Val } from '../ui/kit.tsx';
import { FormDialog } from '../ui/dialog.tsx';
import { Num } from '../ui/motion.tsx';
import { StepStrip } from '../ui/StepStrip.tsx';
import { DataTable, type Column } from '../ui/table.tsx';
import { toast } from '../ui/toast.tsx';
import { StepBar } from './PaymentSteps.tsx';

type Step = 'armar' | 'aprobar' | 'pagar' | 'pagado';
const STATUS: Record<Exclude<Step, 'armar'>, SettlementStatus> = { aprobar: 'BORRADOR', pagar: 'APROBADA', pagado: 'PAGADA' };
const isStep = (v: string | null): v is Step => v === 'armar' || (!!v && v in STATUS);
interface Prefill { providerId: string; from: string; to: string }

/** Viajes aprobados que todavía no entraron en ningún pago. Un viaje en uno sin aprobar sigue "aprobado", por eso se descuentan. */
const useUnsettled = () => useQuery({
  queryKey: ['/settlements', 'sin-liquidar'],
  queryFn: async ({ signal }) => {
    const [trips, drafts] = await Promise.all([api.all<Trip>('/trips', { status: 'APROBADO' }, signal), api.all<Settlement>('/settlements', { status: 'BORRADOR' }, signal)]);
    const details = await Promise.all(drafts.map((d) => api.get<SettlementDetail>(`/settlements/${d.id}`, undefined, signal)));
    const taken = new Set(details.flatMap((d) => d.items.filter((i) => !i.voided).map((i) => i.tripId)));
    return trips.filter((t) => !taken.has(t.id));
  },
});

const thisMonth = () => dayPy(api.now()).slice(0, 7);

export function Settlements() {
  const [params, setParams] = useSearchParams(), see = params.get('ver'), monthly = see === 'mensual', step = isStep(see) ? see : null, [creating, setCreating] = useState<Partial<Prefill> | null>(null);
  return (
    <Page title="Pagos" right={<>
      <Segmented label="Ver" value={monthly ? 'mensual' : 'pagos'} onChange={(v) => setParams(v === 'mensual' ? { ver: v } : {})} options={[{ value: 'pagos', label: 'Pagos' }, { value: 'mensual', label: 'Por mes' }]} />
      <Button kind="primary" icon={<Plus size={16} aria-hidden />} onClick={() => setCreating({})}>Nuevo pago</Button></>}>
      {monthly ? <Monthly /> : <Steps value={step} onChange={(v) => setParams(v ? { ver: v } : {})} />}
      {!monthly && (step === 'armar' ? <ToBuild onCreate={setCreating} /> : <List key={step ?? 'todos'} step={step} />)}
      {creating && <NewSettlement initial={creating} onClose={() => setCreating(null)} />}
    </Page>
  );
}

const guaranies = (v: number | null | undefined) => money(v, 'PYG'), trips = (v: number | null | undefined) => (v == null ? money(null, 'PYG') : `${int(v)} ${v === 1 ? 'viaje' : 'viajes'}`);
/** El camino de un pago. Cada paso dice cuánto hay ahí. */
function Steps({ value, onChange }: { value: Step | null; onChange: (v: Step | null) => void }) {
  const month = thisMonth();
  const q = useQuery({ queryKey: ['/settlements', 'resumen', month], queryFn: ({ signal }) => api.get<{ items: SettlementSummary[] }>('/settlements/summary', { month }, signal).then((r) => r.items) });
  const unsettled = useUnsettled(), error = q.error ?? unsettled.error;
  const at = (s: Exclude<Step, 'armar'>, c: Currency) => q.data?.find((x) => x.status === STATUS[s] && x.currency === c);
  const pay = (id: Exclude<Step, 'armar'>, label: string) => {
    const n = (at(id, 'PYG')?.count ?? 0) + (at(id, 'USD')?.count ?? 0), usd = at(id, 'USD')?.totalMinor;
    return { id, label, n: q.data && n, figure: <Num intro value={q.data && Number(at(id, 'PYG')?.totalMinor ?? 0)} format={guaranies} />, note: q.data && [`${int(n)} ${n === 1 ? 'pago' : 'pagos'}`, usd && money(usd, 'USD')].filter(Boolean).join(' · ') };
  };
  const loose = unsettled.data;
  const steps = [
    { id: 'armar' as const, label: 'Por armar', n: loose?.length, figure: <Num intro value={loose?.length} format={trips} />, note: loose && km(loose.reduce((a, t) => a + (t.recognizedM ?? 0), 0)) },
    pay('aprobar', 'Falta aprobar'), pay('pagar', 'Falta pagar'), pay('pagado', 'Pagado este mes'),
  ];
  return <>
    <StepStrip label="Pasos del pago" steps={steps} value={value} onChange={onChange} />
    {!!error && <ErrorState compact error={error} retry={() => Promise.all([q.refetch(), unsettled.refetch()])} />}
  </>;
}

const COLUMNS: Column<Settlement>[] = [
  { key: 'prov', head: 'Proveedor', w: 'minmax(190px,1.6fr)', cell: (s) => <><Link to={`/pagos/${s.id}`} className="block truncate font-semibold text-ink-900 hover:text-brand-700">{s.providerName}</Link><span className="block text-meta text-ink-500">{s.code}</span></> },
  { key: 'status', head: 'Estado', w: 'minmax(170px,1fr)', cell: (s) => <StepBar status={s.status} /> },
  { key: 'period', head: 'Período', w: '180px', cell: (s) => <span className="tabular-nums">{date(s.periodFrom)} a {date(s.periodTo)}</span> },
  { key: 'n', head: 'Viajes', w: '56px', right: true, cell: (s) => <Val>{int(s.itemCount)}</Val> },
  { key: 'total', head: 'Total', w: 'minmax(140px,.9fr)', right: true, cell: (s) => <span className="text-[15px] font-semibold">{money(s.totalMinor, s.currency)}</span> },
];
const EMPTY = { aprobar: 'Nada para aprobar', pagar: 'Nada para pagar', pagado: 'Sin pagos este mes' };
function List({ step }: { step: Exclude<Step, 'armar'> | null }) {
  const me = useMe(), navigate = useNavigate(), [providerId, setProvider] = useState('');
  const { rows, ...list } = usePaged<Settlement>('/settlements', { status: step ? STATUS[step] : '', providerId, paidIn: step === 'pagado' ? thisMonth() : '' }), providers = useOptions(useCatalog('providers').data, (p) => p.legalName);
  const columns = useMemo<Column<Settlement>[]>(() => {
    const go = (s: Settlement, open: 'approve' | 'pay', text: string) => <Button small kind="primary" aria-label={`${text} ${s.code}`} onClick={() => { void navigate(`/pagos/${s.id}`, { state: { open } }); }}>{text}</Button>;
    return [...COLUMNS, { key: 'do', head: '', w: '92px', right: true, cell: (s) => (canApproveSettlement(me, s) ? go(s, 'approve', 'Aprobar') : s.status === 'APROBADA' && me.can('settlements.pay') ? go(s, 'pay', 'Pagar') : <ChevronRight size={16} aria-hidden className="ml-auto text-ink-400" />) }];
  }, [me, navigate]);
  return <>
    <Select className="max-w-72 shrink-0" aria-label="Proveedor" placeholder="Todos los proveedores" value={providerId} onChange={(e) => setProvider(e.target.value)} options={providers} />
    <DataTable label="Pagos" rows={rows} columns={columns} rowKey={(s) => s.id} rowHeight={64} minHeight={240} onRow={(s) => { void navigate(`/pagos/${s.id}`); }} dim={(s) => s.status === 'ANULADA'} {...list}
      empty={<Empty icon={<Wallet size={20} />} title={providerId ? 'Ningún pago coincide' : step ? EMPTY[step] : 'Sin pagos'} />} />
  </>;
}

interface Group { id: string; name: string; n: number; m: number; from: string; to: string }
function ToBuild({ onCreate }: { onCreate: (p: Prefill) => void }) {
  const q = useUnsettled(), review = useQuery({ queryKey: ['/trips', 'sin-aprobar'], queryFn: ({ signal }) => api.all<Trip>('/trips', { status: 'FINALIZADO,EN_REVISION' }, signal) });
  const groups = useMemo(() => {
    if (!q.data) return undefined;
    const by = new Map<string, Group>();
    for (const t of q.data) {
      const day = dayPy(t.startedAt ?? ''), g = by.get(t.providerId) ?? { id: t.providerId, name: t.providerName, n: 0, m: 0, from: day, to: day };
      g.n++; g.m += t.recognizedM ?? 0;
      if (day && day < g.from) g.from = day;
      if (day > g.to) g.to = day;
      by.set(t.providerId, g);
    }
    return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [q.data]);
  const columns: Column<Group>[] = [
    { key: 'p', head: 'Proveedor', w: 'minmax(190px,1.6fr)', cell: (g) => <b className="font-semibold">{g.name}</b> },
    { key: 'd', head: 'Período', w: '180px', cell: (g) => <span className="tabular-nums">{date(g.from)} a {date(g.to)}</span> },
    { key: 'n', head: 'Viajes', w: '56px', right: true, cell: (g) => int(g.n) },
    { key: 'k', head: 'Km reconocidos', w: 'minmax(110px,.9fr)', right: true, cell: (g) => <Val strong>{measured(g.m)}</Val> },
    { key: 'do', head: '', w: '112px', right: true, cell: (g) => <Button small kind="primary" aria-label={`Armar pago de ${g.name}`} onClick={() => onCreate({ providerId: g.id, from: g.from, to: g.to })}>Armar pago</Button> },
  ];
  return <>
    {!!review.data?.length && <Link to="/viajes?estado=EN_REVISION" className="flex shrink-0 items-center gap-1 self-start text-body font-semibold text-brand-700 hover:underline">{int(review.data.length)} {review.data.length === 1 ? 'viaje' : 'viajes'} sin aprobar<ChevronRight size={15} aria-hidden /></Link>}
    <DataTable label="Viajes por armar" rows={groups} columns={columns} rowKey={(g) => g.id} rowHeight={64} minHeight={240} error={q.error} retry={q.refetch} empty={<Empty icon={<Wallet size={20} />} title="Sin viajes por armar" />} />
  </>;
}

type Both = Record<Currency, string>;
const both = (m: Both) => (m.USD !== '0' ? [...(m.PYG !== '0' ? [money(m.PYG, 'PYG')] : []), money(m.USD, 'USD')].join(' + ') : money(m.PYG, 'PYG'));
const minus = (a: Both, b: Both): Both => ({ PYG: String(BigInt(a.PYG) - BigInt(b.PYG)), USD: String(BigInt(a.USD) - BigInt(b.USD)) });
/** Un proveedor con viajes en el mes y 0 m en total no midió nada: es un dato que falta. */
const measured = (m: number | null) => km(m || null);
/** Parte ya pagada. Con dos monedas no hay una sola proporción: van solo los importes. */
function Paid({ r }: { r: MonthlyRow }) {
  const used = (['PYG', 'USD'] as const).filter((c) => r.settledMinor[c] !== '0'), c = used[0];
  if (!c) return <Val>{null}</Val>;
  const part = used.length === 1 ? Number(r.paidMinor[c]) / Number(r.settledMinor[c]) : null;
  return <span className="block"><span className="block truncate tabular-nums">{both(r.paidMinor)}</span>{part !== null && <span aria-hidden className="mt-1.5 block h-1 overflow-hidden rounded-full bg-ink-100"><i className={cx('block h-full rounded-full', part >= 1 ? 'bg-emerald-500' : 'bg-brand-500')} style={{ width: `${Math.min(100, part * 100)}%` }} /></span>}</span>;
}
const bare = (m: number | null) => measured(m).replace(' km', '');
const monthly = (odo: boolean): Column<MonthlyRow>[] => [
  { key: 'p', head: 'Proveedor', w: 'minmax(160px,1.5fr)', cell: (r) => <b className="font-semibold">{r.providerName}</b> },
  { key: 'n', head: 'Viajes', w: '52px', right: true, cell: (r) => int(r.trips) },
  !odo ? { key: 'g', head: 'Km GPS', w: '84px', right: true, cell: (r) => <Val>{measured(r.gpsM)}</Val> } : { key: 'g', head: 'Km GPS / odómetro', w: '126px', right: true, cell: (r) => (!r.gpsM && !r.odometerM ? <Val>{null}</Val> : `${bare(r.gpsM)} / ${bare(r.odometerM)}`) },
  { key: 'r', head: 'Km reconocidos', w: '96px', right: true, cell: (r) => <Val strong>{measured(r.recognizedM)}</Val> },
  { key: 's', head: 'Total', w: 'minmax(116px,1fr)', right: true, cell: (r) => both(r.settledMinor) },
  { key: 'd', head: 'Pagado', w: 'minmax(130px,1fr)', cell: (r) => <Paid r={r} /> },
  { key: 'f', head: 'Falta pagar', w: 'minmax(116px,1fr)', right: true, cell: (r) => <b>{both(minus(r.settledMinor, r.paidMinor))}</b> },
  { key: 'l', head: 'Por armar', w: '64px', right: true, cell: (r) => int(r.pendingTrips) },
  { key: 'v', head: 'A revisar', w: '62px', right: true, cell: (r) => int(r.reviewTrips) },
];
function Monthly() {
  const now = thisMonth(), [month, setMonth] = useState(now);
  const q = useQuery({ queryKey: ['monthly', month], queryFn: ({ signal }) => api.get<{ items: MonthlyRow[] }>('/reports/monthly', { month }, signal).then((r) => r.items) });
  const rows = q.data ?? [], sum = (f: (r: MonthlyRow) => number | null) => rows.reduce((a, r) => a + (f(r) ?? 0), 0);
  const sumBoth = (f: (r: MonthlyRow) => Both): Both => ({ PYG: String(rows.reduce((a, r) => a + BigInt(f(r).PYG), 0n)), USD: String(rows.reduce((a, r) => a + BigInt(f(r).USD), 0n)) });
  const settled = sumBoth((r) => r.settledMinor), paid = sumBoth((r) => r.paidMinor);
  return <>
    <div className="flex shrink-0 items-center gap-1">
      <IconButton label="Mes anterior" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft size={18} aria-hidden /></IconButton>
      <h2 aria-live="polite" className="w-44 text-center text-base font-medium text-ink-800">{monthName(month)}</h2>
      <IconButton label="Mes siguiente" disabled={month >= now} onClick={() => setMonth(addMonths(month, 1))}><ChevronRight size={18} aria-hidden /></IconButton>
    </div>
    <DataTable label={`Resumen de ${monthName(month)}`} rows={q.data} rowHeight={64} columns={monthly(!!q.data?.some((r) => r.odometerM))} rowKey={(r) => r.providerId} error={q.error} retry={q.refetch} empty={<Empty title="Sin viajes en el mes" />}
      foot={<><b>Total</b><span>{int(sum((r) => r.trips))} viajes</span><span>{measured(sum((r) => r.recognizedM))} reconocidos</span><span>A pagar {both(settled)}</span><span>Pagado {both(paid)}</span><b className="text-brand-800">Falta pagar {both(minus(settled, paid))}</b></>} />
  </>;
}

function NewSettlement({ initial, onClose }: { initial: Partial<Prefill>; onClose: () => void }) {
  const qc = useQueryClient(), navigate = useNavigate(), range = monthRange(dayPy(api.now()).slice(0, 7));
  const [f, setF] = useState({ providerId: '', from: range.from, to: range.to, currency: 'PYG', ...initial }), [tried, setTried] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const providers = useOptions(useCatalog('providers').data, (p) => p.legalName), unsettled = useUnsettled();
  const badDates = !f.from || !f.to || f.to < f.from;
  const trips = useMemo(() => unsettled.data?.filter((t) => { const d = dayPy(t.startedAt ?? ''); return t.providerId === f.providerId && d >= f.from && d <= f.to; }), [unsettled.data, f.providerId, f.from, f.to]);
  return (
    <FormDialog title="Nuevo pago" submit="Crear" size="md" onClose={onClose} disabled={!!f.providerId && !badDates && trips?.length === 0} onSubmit={async () => {
      setTried(true);
      if (!f.providerId || badDates) return false;
      const s = await api.post<SettlementDetail>('/settlements', { providerId: f.providerId, from: f.from, to: f.to, currency: f.currency });
      await refresh(qc, '/settlements', 'dashboard', 'monthly');
      toast(`Pago ${s.code} creado`);
      void navigate(`/pagos/${s.id}`, { state: { skipped: s.skipped ?? [] } });
    }}>
      <Field label="Proveedor" required error={tried && !f.providerId ? 'Elegí un proveedor.' : null}><Select placeholder="Elegí un proveedor" value={f.providerId} onChange={set('providerId')} options={providers} /></Field>
      <div className="grid grid-cols-3 gap-3 max-md:grid-cols-1">
        <Field label="Desde" required><Input type="date" value={f.from} onChange={set('from')} /></Field>
        <Field label="Hasta" required error={badDates ? 'Revisá las fechas.' : null}><Input type="date" value={f.to} onChange={set('to')} /></Field>
        <Field label="Moneda" required tip="Entran solo los viajes con tarifa en esa moneda"><Select value={f.currency} onChange={set('currency')} options={options(CURRENCY)} /></Field>
      </div>
      {f.providerId && !badDates && (unsettled.error ? <ErrorState compact error={unsettled.error} retry={unsettled.refetch} /> : !trips ? <Loading rows={1} flush />
        : trips.length ? <Notice tone="brand"><b>{int(trips.length)} {trips.length === 1 ? 'viaje aprobado' : 'viajes aprobados'}</b>{trips.some((t) => t.recognizedM !== null) && <> · {km(trips.reduce((a, t) => a + (t.recognizedM ?? 0), 0))}</>}</Notice>
          : <Notice>Sin viajes por armar en esas fechas.</Notice>)}
    </FormDialog>
  );
}
