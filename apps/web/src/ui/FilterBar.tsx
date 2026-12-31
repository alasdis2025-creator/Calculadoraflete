import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { ArrowRight, CalendarDays, Check, ChevronDown, Search, X, type LucideIcon } from 'lucide-react';
import { date } from '../lib/format.ts';
import { PERIODS, periodRange, type Period } from '../lib/report.ts';
import { api } from '../lib/session.tsx';
import { cx, FilterField, IconButton, Input, Popover, useDebounced, type Option } from './kit.tsx';
import { useMarker } from './motion.tsx';

/** Filtros en la dirección: se pueden compartir y sobreviven al botón Atrás. */
export function useFilters(period: Period) {
  const [params, setParams] = useSearchParams(), get = (k: string) => params.get(k) ?? '';
  const set = (change: Record<string, string>) => setParams((p) => { for (const [k, v] of Object.entries(change)) if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true });
  const [text, setText] = useState(get('q')), q = useDebounced(text.trim());
  const from = get('from'), to = get('to'), kind: Period = from || to ? 'fechas' : ([...PERIODS.map((p) => p.value)] as string[]).includes(get('periodo')) ? (get('periodo') as Period) : period;
  const range = kind === 'fechas' ? { from, to } : periodRange(kind, api.now());
  const values = { q, providerId: get('proveedor'), truckId: get('camion'), status: get('estado'), userId: get('usuario'), ...range };
  const count = [q, values.providerId, values.truckId, values.status, values.userId, kind !== period].filter(Boolean).length;
  return { values, kind, text, setText, set, count, /** La vista elegida (`ver`) no es un filtro: queda. */ clear: () => { setText(''); setParams((p) => { const ver = p.get('ver'); return new URLSearchParams(ver ? { ver } : {}); }, { replace: true }); } };
}
export type Filters = ReturnType<typeof useFilters>;

export const FilterBar = ({ f, placeholder, children, below }: { f: Filters; placeholder: string; children: ReactNode; /** Segunda fila de la misma tarjeta. */ below?: ReactNode }) => (
  <div role="search" className="panel relative z-20 shrink-0 p-2.5"><div className="flex flex-wrap items-center gap-2">
    <label className="group flex h-10 min-w-52 flex-1 max-md:basis-full items-center gap-2.5 rounded-full bg-tint px-4 text-ink-500 ring-1 ring-inset ring-transparent transition-shadow focus-within:ring-brand-300"><Search size={17} aria-hidden className="shrink-0 transition-colors group-focus-within:text-brand-600" /><input type="search" aria-label="Buscar" placeholder={placeholder} value={f.text} onChange={(e) => f.setText(e.target.value)} className="h-full min-w-0 flex-1 bg-transparent text-body max-md:text-base text-ink-900 outline-none placeholder:text-ink-500" /></label>
    {children}
    {f.count > 0 && <IconButton label="Limpiar filtros" onClick={f.clear}><X size={17} aria-hidden /></IconButton>}
  </div>{below && <div className="mt-2.5 flex items-center gap-3 border-t border-ink-100 pt-2.5">{below}</div>}</div>
);

const PillButton = ({ icon: Icon, text, on, ...props }: { icon: LucideIcon; text: string; on: boolean; 'aria-expanded': boolean; 'aria-haspopup': 'dialog'; onClick: () => void }) => (
  <button type="button" {...props} className={cx('group flex h-10 max-w-60 items-center gap-2 rounded-full pl-3.5 pr-3 text-body font-semibold ring-1 ring-inset transition-[color,background-color,box-shadow,scale] duration-200 active:scale-95', on ? 'bg-brand-50 text-brand-700 ring-brand-300' : 'text-ink-700 ring-ink-200 hover:text-brand-700 hover:ring-brand-300 aria-expanded:text-brand-700 aria-expanded:ring-brand-400')}><Icon size={16} aria-hidden className="shrink-0 text-brand-600" /><span className="truncate">{text}</span><ChevronDown size={14} aria-hidden className="shrink-0 opacity-60 max-md:hidden transition-transform group-aria-expanded:rotate-180" /></button>
);
const Choice = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) => (
  <li><button type="button" aria-pressed={on} onClick={onClick} className={cx('flex min-h-9 w-full items-center justify-between gap-3 rounded-lg px-3 py-1.5 text-left text-body transition-colors', on ? 'bg-brand-50 font-semibold text-brand-700' : 'text-ink-800 hover:bg-tint')}><span className="min-w-0 truncate">{children}</span>{on && <Check size={15} aria-hidden className="shrink-0" />}</button></li>
);
/** Elige uno de una lista; con muchos, se puede buscar. */
export function Pick({ label, all, icon, value, options, onChange }: { label: string; all: string; icon: LucideIcon; value: string; options: Option[]; onChange: (v: string) => void }) {
  const [find, setFind] = useState(''), current = options.find((o) => o.value === value), word = find.trim().toLowerCase();
  return (
    <Popover sheet label={label} align="right" className="w-64 p-1.5" button={({ props }) => <PillButton {...props} icon={icon} text={current?.label ?? label} on={!!value} />}>
      {(close) => { const choose = (v: string) => { onChange(v); setFind(''); close(); }; return <>
        {options.length > 8 && <input type="search" autoFocus aria-label={`Buscar en ${label}`} placeholder="Buscar" className="control mb-1.5 max-md:!text-base" value={find} onChange={(e) => setFind(e.target.value)} />}
        <ul className="max-h-72 overflow-y-auto">{!word && <Choice on={!value} onClick={() => choose('')}>{all}</Choice>}{options.filter((o) => o.label.toLowerCase().includes(word)).map((o) => <Choice key={o.value} on={o.value === value} onClick={() => choose(o.value)}>{o.label}</Choice>)}</ul>
      </>; }}
    </Popover>
  );
}
/** Las opciones a la vista, en una sola línea: se elige con un toque y otro la saca. */
export function PickRow({ label, all, value, options, onChange }: { label: string; all: string; value: string; options: Option[]; onChange: (v: string) => void }) {
  const box = useRef<HTMLDivElement>(null), mark = useRef<HTMLSpanElement>(null);
  useMarker(box, mark, `${value} ${options.length}`);
  useEffect(() => { box.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [value]);
  return (
    <div className="flex min-w-0 flex-1"><div ref={box} role="group" aria-label={label} className="relative flex min-w-0 max-w-full gap-0.5 overflow-x-auto rounded-full bg-tint p-1 [scrollbar-width:none]">
      <span ref={mark} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 rounded-full bg-linear-to-b from-brand-500 to-brand-700 shadow-pill" />
      {[{ value: '', label: all } as Option, ...options].map(({ value: v, label: text, icon }) => { const on = v === value; return (
        <button key={v || 'todo'} type="button" aria-pressed={on} onClick={() => onChange(on ? '' : v)} className={cx('relative flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 text-body font-semibold transition-[color,scale] duration-200 active:scale-95 max-md:h-10', on ? 'text-white' : 'text-ink-600 hover:text-brand-700')}>{icon}{text}</button>); })}
    </div></div>
  );
}
/** Períodos de un toque o fechas a mano. `initial`: el que rige si no se eligió ninguno. */
export function PickPeriod({ f, initial }: { f: Filters; initial: Period }) {
  const { from, to } = f.values, custom = f.kind === 'fechas', first = useRef<HTMLInputElement>(null);
  const text = custom ? [from && date(from), to && date(to)].filter(Boolean).join(' al ') : PERIODS.find((p) => p.value === f.kind)!.label;
  return (
    <Popover sheet label="Fechas" align="right" className="w-72 p-1.5" button={({ props }) => <PillButton {...props} icon={CalendarDays} text={text} on={f.kind !== initial} />}>
      {(close) => <>
        <ul>{PERIODS.map((p) => <Choice key={p.value} on={p.value === f.kind} onClick={() => { f.set({ from: '', to: '', periodo: p.value === initial ? '' : p.value }); close(); }}>{p.label}</Choice>)}</ul>
        <div className="mt-1.5 grid grid-cols-2 gap-2 border-t border-ink-100 px-1.5 pb-1.5 pt-3">
          <FilterField label="Desde"><Input ref={first} type="date" value={from} max={to || undefined} onChange={(e) => f.set({ from: e.target.value, to, periodo: '' })} /></FilterField>
          <FilterField label="Hasta"><Input type="date" value={to} min={from || undefined} onChange={(e) => f.set({ from, to: e.target.value, periodo: '' })} /></FilterField>
        </div>
      </>}
    </Popover>
  );
}
/** Desde y hasta a la vista, siempre con las fechas que rigen. En el teléfono están adentro de `PickPeriod`. */
export function DateRange({ f }: { f: Filters }) {
  const { from, to } = f.values, box = 'fecha h-8 w-[104px] min-w-0 rounded-full px-2.5 text-body font-semibold tabular-nums text-ink-900 outline-none transition-colors hover:bg-brand-50 hover:text-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500';
  return (
    <div role="group" aria-label="Fechas" className="flex h-10 shrink-0 items-center gap-1 rounded-full pl-3.5 pr-1 text-ink-500 ring-1 ring-inset ring-ink-200 max-md:hidden">
      <CalendarDays size={16} aria-hidden className="mr-0.5 text-brand-600" />
      <input type="date" aria-label="Desde" className={box} value={from} max={to || undefined} onChange={(e) => f.set({ from: e.target.value, to, periodo: '' })} /><ArrowRight size={14} aria-hidden />
      <input type="date" aria-label="Hasta" className={box} value={to} min={from || undefined} onChange={(e) => f.set({ from, to: e.target.value, periodo: '' })} />
    </div>
  );
}
