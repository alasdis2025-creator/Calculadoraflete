import { useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { CalendarDays, Check, ChevronDown, Search, X, type LucideIcon } from 'lucide-react';
import { date } from '../lib/format.ts';
import { PERIODS, periodRange, type Period } from '../lib/report.ts';
import { api } from '../lib/session.tsx';
import { cx, FilterField, IconButton, Input, Popover, useDebounced, type Option } from './kit.tsx';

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

export const FilterBar = ({ f, placeholder, children }: { f: Filters; placeholder: string; children: ReactNode }) => (
  <div role="search" className="panel relative z-20 flex shrink-0 flex-wrap items-center gap-1 p-1.5">
    <label className="flex h-10 min-w-52 flex-1 items-center gap-2.5 rounded-xl px-3 text-ink-500 transition-colors focus-within:bg-tint"><Search size={17} aria-hidden /><input type="search" aria-label="Buscar" placeholder={placeholder} value={f.text} onChange={(e) => f.setText(e.target.value)} className="h-full min-w-0 flex-1 bg-transparent text-body max-md:text-base text-ink-900 outline-none placeholder:text-ink-500" /></label>
    {children}
    {f.count > 0 && <IconButton label="Limpiar filtros" onClick={f.clear}><X size={17} aria-hidden /></IconButton>}
  </div>
);

const PillButton = ({ icon: Icon, text, on, ...props }: { icon: LucideIcon; text: string; on: boolean; 'aria-expanded': boolean; 'aria-haspopup': 'dialog'; onClick: () => void }) => (
  <button type="button" {...props} className={cx('group flex h-10 max-w-60 items-center gap-2 rounded-xl px-3 text-body font-semibold transition-colors', on ? 'bg-brand-50 text-brand-700' : 'text-ink-600 hover:bg-tint hover:text-brand-700')}><Icon size={16} aria-hidden className="shrink-0" /><span className="truncate">{text}</span><ChevronDown size={14} aria-hidden className="shrink-0 opacity-60 transition-transform group-aria-expanded:rotate-180" /></button>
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
