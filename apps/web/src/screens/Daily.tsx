// El día en una mirada: qué se hizo, qué falta revisar y quién lo hizo.
import { useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Building2, ChevronLeft, ChevronRight, CircleCheck, ClipboardCheck, Gauge, Route, Truck, Wallet, type LucideIcon } from 'lucide-react';
import { dayLabel, shiftDay, weekday } from '../lib/daily.ts';
import { nameOf, under } from '../lib/fleet.ts';
import { date, dayPy, int, km, money, time } from '../lib/format.ts';
import { ALERT_KIND, reviewText, type Meta } from '../lib/labels.ts';
import { api, useMe } from '../lib/session.tsx';
import type { DailyItem, DailySummary } from '../lib/types.ts';
import { cx, Empty, ErrorState, IconButton, Loading, StateBadge } from '../ui/kit.tsx';
import { Num, useAppear, useCascade } from '../ui/motion.tsx';

const EXTRA: Record<string, Meta> = { REVISAR: { label: 'Revisar km', tone: 'violet' }, SIN_CERRAR: { label: 'Viaje sin cerrar', tone: 'brand' } };
const amounts = (a: DailySummary['amountMinor']) => (a ? (['PYG', 'USD'] as const).filter((c) => a[c] !== '0').map((c) => money(a[c], c)).join(' + ') || money('0', 'PYG') : null);

export function Daily() {
  const [params, setParams] = useSearchParams(), today = dayPy(api.now()), asked = params.get('dia') ?? '', day = /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked < today ? asked : today;
  const go = (d: string) => setParams((p) => { if (d >= today) p.delete('dia'); else p.set('dia', d); return p; }, { replace: true });
  const q = useQuery({ queryKey: ['/trips', 'dia', day], placeholderData: keepPreviousData, refetchInterval: day === today ? 60_000 : false, queryFn: ({ signal }) => api.get<DailySummary>('/reports/daily', { day }, signal) }), d = q.data;
  const box = useRef<HTMLDivElement>(null); useCascade(box, d !== undefined);
  if (!d) return <section className="card">{q.error ? <ErrorState error={q.error} retry={q.refetch} /> : <Loading rows={8} />}</section>;
  return (
    <div ref={box} className={cx('flex min-h-0 flex-1 flex-col gap-4 transition-opacity duration-200 max-xl:overflow-y-auto max-xl:pb-2', q.isPlaceholderData && 'opacity-60')}>
      <section data-a aria-label="El día" className="card grid shrink-0 gap-x-10 gap-y-5 p-6 max-md:p-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-w-0 flex-col justify-between gap-5">
          <div className="-ml-2 flex items-center gap-1"><IconButton label="Día anterior" onClick={() => go(shiftDay(day, -1))}><ChevronLeft size={18} aria-hidden /></IconButton>
            <h2 aria-live="polite" className="min-w-0 text-center"><b className="text-[17px] font-semibold text-ink-900">{dayLabel(day, today)}</b><span className="ml-2 text-body tabular-nums text-ink-500">{date(day)}</span></h2>
            <IconButton label="Día siguiente" disabled={day === today} onClick={() => go(shiftDay(day, 1))}><ChevronRight size={18} aria-hidden /></IconButton></div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4">
            <Figure icon={Route} label="Viajes" note={d.onRoad ? `${int(d.onRoad)} en camino` : null}><Num intro value={d.trips} format={int} /></Figure>
            <Figure icon={Gauge} label="Recorrido"><Num intro value={d.distanceM} format={km} /></Figure>
            <Figure icon={Truck} label="Camiones"><Num intro value={d.trucks} format={int} /></Figure>
            {d.amountMinor && <Figure icon={Wallet} label="Estimado" note={d.unpriced ? `${int(d.unpriced)} sin precio` : null}>{amounts(d.amountMinor)}</Figure>}
          </dl>
        </div>
        <Week d={d} go={go} />
      </section>
      <div className="grid min-h-0 flex-1 gap-4 max-xl:flex-none xl:grid-cols-2"><Attention items={d.attention} key={`a${d.day}`} /><Groups d={d} key={`g${d.day}`} /></div>
    </div>
  );
}

const Figure = ({ icon: Icon, label, note, children }: { icon: LucideIcon; label: string; note?: string | null; children: React.ReactNode }) => (
  <div className="min-w-0"><dt className="flex items-center gap-1.5 text-meta text-ink-500"><Icon size={14} aria-hidden className="shrink-0 text-brand-600" />{label}</dt>
    <dd className="mt-0.5 truncate text-[24px] font-light leading-tight tabular-nums text-ink-900 max-md:text-[20px]">{children}</dd><dd className="min-h-[18px] text-meta text-ink-500">{note}</dd></div>
);

/** Viajes de cada día; tocar una barra lleva a ese día. */
function Week({ d, go }: { d: DailySummary; go: (day: string) => void }) {
  const max = Math.max(1, ...d.week.map((w) => w.trips));
  return (
    <div role="group" aria-label="Viajes por día" className="flex h-32 items-stretch gap-0.5 border-ink-100 xl:border-l xl:pl-8">
      {d.week.map((w) => { const on = w.day === d.day; return (
        <button key={w.day} type="button" aria-pressed={on} aria-label={`${date(w.day)}: ${int(w.trips)} viajes, ${km(w.distanceM)}`} data-tip={`${date(w.day)} · ${km(w.distanceM)}`} onClick={() => go(w.day)} className="group flex min-w-0 flex-1 flex-col items-center rounded-xl px-1 pb-1.5 pt-1 transition-colors hover:bg-tint">
          <span className="flex w-full flex-1 flex-col items-center justify-end"><span className={cx('text-meta tabular-nums', on ? 'font-semibold text-ink-900' : 'text-ink-500')}>{int(w.trips)}</span>
            <i aria-hidden className={cx('mt-1 block w-full max-w-6 rounded-t transition-[height,background-color] duration-500 ease-out', on ? 'bg-brand-600' : 'bg-brand-300 group-hover:bg-brand-400')} style={{ height: w.trips ? Math.max(4, Math.round((w.trips / max) * 64)) : 2 }} /></span>
          <span className={cx('mt-1 text-caption capitalize', on ? 'font-semibold text-brand-700' : 'text-ink-500')}>{weekday(w.day)}</span>
        </button>); })}
    </div>
  );
}

const Panel = ({ icon: Icon, title, count, children }: { icon: LucideIcon; title: string; count?: number; children: React.ReactNode }) => (
  <section data-a aria-label={title} className="card flex min-h-0 min-w-0 flex-col max-xl:min-h-48"><header className="flex shrink-0 items-center gap-2.5 px-6 pb-2 pt-4 max-md:px-4"><Icon size={16} aria-hidden className="text-brand-600" /><h2 className="text-body font-semibold text-ink-900">{title}</h2>{!!count && <span className="rounded-full bg-brand-50 px-2 text-meta font-semibold tabular-nums text-brand-700">{int(count)}</span>}</header>{children}</section>
);
const LIST = 'min-h-0 flex-1 overflow-y-auto px-3 pb-3 max-xl:overflow-visible max-md:px-1';

function Attention({ items }: { items: DailyItem[] }) {
  const me = useMe(), list = useRef<HTMLUListElement>(null); useAppear(list, { from: { y: 10 }, each: 0.03, during: 600 });
  const to = (a: DailyItem) => (a.tripId && me.can('trips.view') ? `/viajes/${a.tripId}` : a.kind === 'SIN_CERRAR' && a.truckId ? `/?camion=${a.truckId}` : me.can('alerts.view') ? '/alertas?ver=abiertas' : null);
  return (
    <Panel icon={ClipboardCheck} title="Para revisar" count={items.length}>
      {!items.length ? <Empty icon={<CircleCheck size={20} />} title="Todo en orden" /> : <ul ref={list} className={LIST}>{items.map((a) => {
        const link = to(a), meta = EXTRA[a.kind] ?? ALERT_KIND[a.kind as keyof typeof ALERT_KIND] ?? { label: 'Alerta', tone: 'slate' as const }, why = a.reasons.map(reviewText).join(' · ') || a.detail;
        const inside = <><span className="min-w-0 flex-1"><b className="block truncate font-semibold text-ink-900">{nameOf(a) || a.providerName}</b><span title={why ?? undefined} className="block truncate text-meta text-ink-500">{why ?? under(a, a.providerName)}</span></span><StateBadge chip meta={meta} /><time dateTime={a.at} className="w-10 shrink-0 text-right text-meta tabular-nums text-ink-500 max-md:hidden">{time(a.at)}</time></>;
        const cls = 'flex min-h-14 items-center gap-3 rounded-xl px-3 py-2 transition-colors';
        return <li key={a.id}>{link ? <Link to={link} className={cx(cls, 'hover:bg-tint')}>{inside}</Link> : <div className={cls}>{inside}</div>}</li>; })}</ul>}
    </Panel>
  );
}

function Groups({ d }: { d: DailySummary }) {
  const list = useRef<HTMLUListElement>(null), own = d.by === 'CAMION', max = Math.max(1, ...d.groups.map((g) => g.distanceM)); useAppear(list, { from: { y: 10 }, each: 0.03, during: 600 }); useCascade(list, d.day);
  return (
    <Panel icon={own ? Truck : Building2} title={own ? 'Por camión' : 'Por proveedor'}>
      {!d.groups.length ? <Empty icon={<Route size={20} />} title="Sin viajes terminados" /> : <ul ref={list} className={LIST}>{d.groups.map((g) => (
        <li key={g.id} className="px-3 py-2.5"><div className="flex items-baseline justify-between gap-3"><b className="min-w-0 truncate font-semibold text-ink-900">{own ? nameOf({ plate: g.plate, truckName: g.name }) : g.name}</b><span className="shrink-0 font-semibold tabular-nums text-ink-900">{km(g.distanceM)}</span></div>
          <span aria-hidden className="mt-1.5 block h-1.5 rounded-full bg-ink-100"><i data-grow className="block h-full rounded-full bg-brand-500" style={{ width: `${Math.max(1, (g.distanceM / max) * 100)}%` }} /></span>
          <p className="mt-1 flex justify-between gap-3 text-meta tabular-nums text-ink-500"><span>{int(g.trips)} {g.trips === 1 ? 'viaje' : 'viajes'}{!own && ` · ${int(g.trucks)} ${g.trucks === 1 ? 'camión' : 'camiones'}`}</span>{g.amountMinor && (g.amountMinor.PYG !== '0' || g.amountMinor.USD !== '0') && <span>{amounts(g.amountMinor)}</span>}</p></li>))}</ul>}
    </Panel>
  );
}
