import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Building2, Search, UserRound, X } from 'lucide-react';
import { nameOf, named, sizeOf, under } from '../../lib/fleet.ts';
import { closeness, finds } from '../../lib/search.ts';
import type { Driver, Provider, Truck } from '../../lib/types.ts';
import { cx, IconButton } from '../../ui/kit.tsx';
import { Appear } from '../../ui/motion.tsx';
import { TruckGlyph } from '../../ui/TruckGlyph.tsx';

/** `ficha`: el camión o el conductor que hay que señalar dentro de su proveedor. */
export interface FleetHit { id: string; group: 'Proveedores' | 'Camiones' | 'Conductores'; title: string; note: string; icon: ReactNode; providerId: string; ficha: string | null }
const EACH = 6;

/** Busca en toda la flota. Entiende también lo que falta: "sin ruc", "sin conductor", "sin camion". */
export function fleetHits(query: string, providers: Provider[], trucks: Truck[], drivers: Driver[]): FleetHit[] {
  if (!query.trim()) return [];
  const names = new Map(providers.map((p) => [p.id, p.legalName])), rides = new Map(trucks.flatMap((t) => (t.driverId ? [[t.driverId, t] as const] : [])));
  const best = (hits: FleetHit[]) => hits.map((h, i) => ({ h, i, n: closeness(query, h.title) })).sort((a, b) => a.n - b.n || a.i - b.i).slice(0, EACH).map((x) => x.h);
  const count = (id: string) => { const n = trucks.filter((t) => t.providerId === id && t.status !== 'INACTIVO').length; return `${n} ${n === 1 ? 'camión' : 'camiones'}`; };
  return [
    ...best(providers.filter((p) => finds(query, p.legalName, p.ruc, p.phone, p.ruc ? null : 'sin ruc', p.active ? null : 'inactivo')).map((p) => ({ id: p.id, group: 'Proveedores', title: p.legalName, note: [count(p.id), !p.ruc && 'Falta RUC', !p.active && 'Inactivo'].filter(Boolean).join(' · '), icon: <Building2 size={17} />, providerId: p.id, ficha: null }))),
    // Los dados de baja no están en el tablero: no hay a dónde llevar.
    ...best(trucks.filter((t) => t.status !== 'INACTIVO' && names.has(t.providerId) && finds(query, t.model, t.plate, t.brand, names.get(t.providerId), t.driverName, t.driverId ? null : 'sin conductor')).map((t) => ({ id: t.id, group: 'Camiones', title: nameOf(named(t)), note: under(named(t), names.get(t.providerId), t.driverName), icon: <TruckGlyph size={sizeOf(t)} height={14} />, providerId: t.providerId, ficha: t.id }))),
    ...best(drivers.filter((d) => d.active && names.has(d.providerId) && finds(query, d.fullName, d.phone, names.get(d.providerId), rides.has(d.id) ? null : 'sin camion')).map((d) => { const t = rides.get(d.id); return { id: d.id, group: 'Conductores', title: d.fullName, note: [t ? nameOf(named(t)) : 'Sin camión', names.get(d.providerId)].filter(Boolean).join(' · '), icon: <UserRound size={17} />, providerId: d.providerId, ficha: t?.providerId === d.providerId ? t.id : d.id }; })),
  ];
}

export function FleetSearch({ providers, trucks, drivers, onPick }: { providers: Provider[]; trucks: Truck[]; drivers: Driver[]; onPick: (h: FleetHit) => void }) {
  const [text, setText] = useState(''), [open, setOpen] = useState(false), [at, setAt] = useState(0), input = useRef<HTMLInputElement>(null), list = useRef<HTMLUListElement>(null), id = useId();
  const hits = useMemo(() => fleetHits(text, providers, trucks, drivers), [text, providers, trucks, drivers]), shown = open && !!text.trim(), now = Math.min(at, hits.length - 1);
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !document.querySelector('dialog[open]') && !(e.target as HTMLElement).closest?.('input,textarea,select,[contenteditable]')) { e.preventDefault(); input.current?.focus(); } };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key);
  }, []);
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [now]);
  const pick = (h: FleetHit) => { onPick(h); setText(''); setOpen(false); input.current?.blur(); };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); if (text) setText(''); else input.current?.blur(); }
    if (!shown || !hits.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((now + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length); }
    if (e.key === 'Enter') { e.preventDefault(); pick(hits[now]!); }
  };
  return (
    <div className="relative min-w-[200px] flex-1 max-md:order-last max-md:w-full max-md:basis-full md:max-w-[420px]" onKeyDown={key} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <label className="group flex h-10 items-center gap-2.5 rounded-xl bg-white pl-3 pr-1.5 text-ink-500 shadow-e1 transition-shadow duration-200 focus-within:shadow-[0_0_0_2px_#17729E,var(--e2)] max-md:h-11">
        <Search size={16} aria-hidden className="shrink-0 transition-colors group-focus-within:text-brand-600" />
        <input ref={input} type="text" role="combobox" aria-label="Buscar proveedor, camión o conductor" aria-expanded={shown} aria-controls={`${id}-lista`} aria-autocomplete="list" aria-activedescendant={shown && hits.length ? `${id}-${now}` : undefined} autoComplete="off" spellCheck={false} placeholder="Proveedor, camión, chapa o conductor" value={text}
          onFocus={() => setOpen(true)} onChange={(e) => { setText(e.target.value); setAt(0); setOpen(true); }} className="h-full min-w-0 flex-1 bg-transparent text-body text-ink-900 outline-none placeholder:text-ink-500 max-md:text-base" />
        {text ? <IconButton label="Borrar búsqueda" onClick={() => { setText(''); input.current?.focus(); }} className="!h-7 !w-7"><X size={14} aria-hidden /></IconButton> : <kbd aria-hidden className="mr-1 grid h-6 w-6 place-items-center rounded-lg bg-ink-100 text-caption font-semibold text-ink-500 max-md:hidden">/</kbd>}
      </label>
      {shown && <Appear from={{ y: -8, scale: 0.98 }} origin="50% 0%" className="absolute inset-x-0 top-full z-30 mt-2 overflow-hidden rounded-2xl bg-white shadow-e3 ring-1 ring-ink-200 md:min-w-[360px]">
        {!hits.length ? <p role="status" className="px-4 py-5 text-center text-body text-ink-500">Nada coincide</p>
          : <ul ref={list} id={`${id}-lista`} role="listbox" aria-label="Resultados" className="max-h-[min(440px,60vh)] overflow-y-auto p-1.5">{hits.map((h, i) => (
            <li key={h.group + h.id} role="presentation">
              {h.group !== hits[i - 1]?.group && <p aria-hidden className="eyebrow px-2.5 pb-1 pt-2">{h.group}</p>}
              <button type="button" role="option" id={`${id}-${i}`} aria-selected={i === now} tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (i !== now) setAt(i); }} onClick={() => pick(h)} className={cx('flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors duration-150', i === now && 'bg-brand-50')}>
                <span aria-hidden className={cx('grid h-9 w-10 shrink-0 place-items-center rounded-xl transition-colors duration-150', i === now ? 'bg-brand-600 text-white' : 'bg-brand-50 text-brand-700')}>{h.icon}</span>
                <span className="min-w-0 flex-1"><b className="block truncate text-body font-semibold text-ink-900">{h.title}</b><span className="block truncate text-meta text-ink-500">{h.note}</span></span>
              </button>
            </li>))}</ul>}
      </Appear>}
    </div>
  );
}
