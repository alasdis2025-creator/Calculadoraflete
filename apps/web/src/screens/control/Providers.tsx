import { useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { byName, nameOf, sizeOf, under } from '../../lib/fleet.ts';
import { int, km } from '../../lib/format.ts';
import { findProviders, type ProviderRow, type ProviderUse } from '../../lib/providers.ts';
import type { LiveTruck } from '../../lib/types.ts';
import { statusText, TRUCK_STATUS, truckStatus } from '../../map/truck-status.ts';
import { TruckFront } from '../../map/TruckPreview.tsx';
import { cx, IconButton, useNow } from '../../ui/kit.tsx';
import { useCascade } from '../../ui/motion.tsx';
import { IDLE, truckColor, TruckGlyph } from '../../ui/TruckGlyph.tsx';

const USES: { use: ProviderUse; label: string }[] = [{ use: 'EN_USO', label: 'En uso' }, { use: 'DISPONIBLE', label: 'Libres' }, { use: 'INACTIVO', label: 'Inactivos' }];

function Row({ t, on, now, onSelect }: { now: number } & { t: LiveTruck; on: boolean; onSelect: (id: string) => void }) {
  const s = truckStatus(t);
  return (
    <li><button type="button" aria-pressed={on} onClick={() => onSelect(t.truckId)} className={cx('flex h-12 w-full items-center gap-3 rounded-xl px-2.5 text-left -outline-offset-2 transition-colors', on ? 'bg-brand-50' : 'hover:bg-tint')}>
      <span className="grid w-9 shrink-0 place-items-center"><TruckGlyph size={sizeOf(t)} color={truckColor(t)} height={15} /></span>
      <span className="min-w-0 flex-1"><b className="block truncate text-body font-semibold leading-tight text-ink-900" title={nameOf(t)}>{nameOf(t)}</b><span className="block truncate text-meta leading-tight text-ink-500">{under(t, t.driverName ?? 'Sin conductor')}</span></span>
      <span className="shrink-0 text-right leading-tight">{t.tripId && <b className="block text-meta font-semibold tabular-nums text-ink-900">{km(t.distanceM)}</b>}<span className="flex items-center justify-end gap-1.5 text-caption text-ink-500"><i aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: t.tripId ? TRUCK_STATUS[s].color : IDLE }} />{t.tripId ? statusText(t, now) : 'Libre'}</span></span>
    </button></li>
  );
}
/** Lista de proveedores. Al tocar uno se despliegan sus camiones ahí mismo y el mapa queda solo con ellos. */
export function ProviderList({ rows, trucks, openId, onOpen, selected, onSelect, onClose }: { rows: ProviderRow[]; trucks: LiveTruck[]; openId: string | null; onOpen: (p: ProviderRow | null) => void; selected: string | null; onSelect: (id: string) => void; onClose: () => void }) {
  const now = useNow(15_000), [use, setUse] = useState<ProviderUse | null>(null), [find, setFind] = useState(''), field = useRef<HTMLInputElement>(null), body = useRef<HTMLUListElement>(null);
  // Solo se ofrece separar cuando hay más de una clase.
  const uses = USES.filter((u) => rows.some((r) => r.use === u.use)), on = uses.some((u) => u.use === use) ? use : null;
  const list = findProviders(rows, trucks, find).sort((a, b) => Number(a.use === 'INACTIVO') - Number(b.use === 'INACTIVO')).filter((r) => !on || r.use === on);
  useCascade(body, on, { x: -18 });
  // Con los tres no entran al lado del título: van abajo.
  const beside = uses.length < 3, filters = uses.length > 1 && (
    <div role="group" aria-label="Qué proveedores mostrar" className={cx('flex w-fit shrink-0 gap-0.5 rounded-full bg-brand-50 p-0.5 ring-1 ring-inset ring-brand-100', !beside && 'mx-4 mt-2')}>
      {uses.map((u) => <button key={u.use} type="button" aria-pressed={on === u.use} onClick={() => setUse(on === u.use ? null : u.use)} className={cx('flex h-7 items-center gap-1.5 rounded-full pl-2.5 pr-1.5 text-meta font-semibold transition-[background-color,color,box-shadow] duration-200', on === u.use ? 'bg-brand-600 text-white shadow-pill' : 'text-brand-700 hover:bg-white')}>{u.label}<span className={cx('min-w-[18px] rounded-full px-1 text-center text-caption leading-[18px] tabular-nums transition-colors duration-200', on === u.use ? 'bg-white/20' : 'bg-brand-600 text-white')}>{rows.filter((r) => r.use === u.use).length}</span></button>)}
    </div>
  );
  return (
    <>
      <header className="flex items-center gap-3 pl-5 pr-2 pt-2.5"><h2 className="text-sm font-semibold text-ink-900">Proveedores</h2>{beside && filters}<span className="ml-auto"><IconButton label="Cerrar proveedores" onClick={onClose}><X size={16} aria-hidden /></IconButton></span></header>
      {rows.length > 6 && <div className="mx-4 mt-1 flex h-9 shrink-0 items-center gap-2 rounded-full bg-ink-100 pl-3 pr-1 transition-[background-color,box-shadow] duration-200 focus-within:bg-white focus-within:shadow-[0_0_0_2px_#17729E]">
        <Search size={15} aria-hidden className="shrink-0 text-ink-500" />
        <input ref={field} type="text" aria-label="Buscar proveedor, camión, chapa o conductor" placeholder="Buscar" autoComplete="off" spellCheck={false} value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && find) { e.stopPropagation(); setFind(''); } }} className="h-full min-w-0 flex-1 bg-transparent text-body text-ink-900 outline-none placeholder:text-ink-500 max-md:text-base" />
        {find && <button type="button" aria-label="Borrar búsqueda" onClick={() => { setFind(''); field.current?.focus(); }} className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-ink-500 transition-colors hover:text-brand-700"><X size={14} aria-hidden /></button>}
      </div>}
      {!beside && filters}
      <ul key={on ?? ''} ref={body} className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
        {!list.length && <li className="py-5 text-center text-meta text-ink-500">Ninguno</li>}
        {list.map((p) => { const open = p.id === openId, own = trucks.filter((t) => t.providerId === p.id).sort((a, b) => Number(!!b.tripId) - Number(!!a.tripId) || byName(a, b)); return (
          <li key={p.id} data-a className={cx('rounded-2xl transition-colors duration-300', open && 'bg-tint')}>
            <button type="button" aria-expanded={open} disabled={!p.total} onClick={() => onOpen(open ? null : p)} className="group flex w-full items-center gap-3 rounded-2xl py-2 pl-2 pr-3 text-left -outline-offset-2 transition-colors enabled:hover:bg-brand-50">
              <TruckFront className={cx('h-12 w-[60px] shrink-0 object-contain transition-transform duration-300 group-enabled:group-hover:scale-110', p.use === 'INACTIVO' && 'opacity-45 grayscale', open && 'scale-110')} />
              <b className={cx('min-w-0 flex-1 truncate text-body font-semibold', p.use === 'INACTIVO' ? 'text-ink-500' : 'text-ink-900')}>{p.name}</b>
              {p.active > 0 ? <span className="shrink-0 rounded-full bg-brand-600 px-2.5 py-0.5 text-meta font-semibold tabular-nums text-white shadow-pill">{int(p.active)} {p.active === 1 ? 'viaje' : 'viajes'}</span> : !p.total && <span className="shrink-0 text-meta text-ink-500">Sin camiones</span>}
              {p.total > 0 && <ChevronDown size={16} aria-hidden className={cx('shrink-0 text-ink-400 transition-transform duration-300', open && 'rotate-180')} />}
            </button>
            {/* La altura se anima sola, sin medir. Cerrado, lo de adentro no recibe foco. */}
            <div inert={!open} className={cx('grid transition-[grid-template-rows,opacity] duration-[380ms] ease-[cubic-bezier(.16,1,.3,1)]', open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] opacity-0')}>
              <ul className="min-h-0 overflow-hidden px-1.5"><li aria-hidden className="h-0.5" />{own.map((t) => <Row now={now} key={t.truckId} t={t} on={t.truckId === selected} onSelect={onSelect} />)}<li aria-hidden className="h-1.5" /></ul>
            </div>
          </li>); })}
      </ul>
    </>
  );
}
