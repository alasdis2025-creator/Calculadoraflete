import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { cx, useField } from './kit.tsx';
import { gsap, reduced, usePull } from './motion.tsx';

export interface Option { value: string; label: string; /** Una línea debajo: para qué sirve. */ note?: string; icon?: ReactNode; /** Ya no se ofrece: aparece solo si es el valor actual. */ old?: boolean }
export interface SelectProps {
  options: Option[]; value: string; onChange: (e: { target: { value: string } }) => void; /** Lo que dice sin elegir. En un campo obligatorio no se lista. */ placeholder?: string | undefined;
  disabled?: boolean | undefined; className?: string; 'aria-label'?: string;
}
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Coincide desde el comienzo de alguna palabra o en cualquier parte del texto, sin mirar tildes. */
export const findOptions = (list: Option[], text: string) => { const w = plain(text.trim()); return w ? list.filter((o) => plain(o.label).includes(w)) : list; };
/** Qué se ofrece: "ninguno" solo si se puede dejar vacío, y lo retirado solo si es lo que ya está puesto. */
export const listOptions = (options: Option[], value: string, placeholder: string | undefined, required: boolean): Option[] =>
  [...(placeholder !== undefined && !required ? [{ value: '', label: placeholder }] : []), ...options.filter((o) => !o.old || o.value === value)];

const phone = () => matchMedia('(max-width: 767px)').matches;
/** Lista desplegable. En el teléfono sube desde abajo. Va en la capa de arriba del navegador: ni un diálogo ni el mapa la recortan. */
export function Select({ options, value, onChange, placeholder, disabled = false, className, 'aria-label': aria }: SelectProps) {
  const { id: fieldId, label, ...field } = useField(), own = useId(), id = fieldId ?? own;
  const btn = useRef<HTMLButtonElement>(null), layer = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null), mark = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false), [text, setText] = useState(''), [at, setAt] = useState(0), leaving = useRef(false), typed = useRef({ word: '', time: 0 });
  const all = useMemo(() => listOptions(options, value, placeholder, !!field['aria-required']), [options, value, placeholder, field['aria-required']]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => findOptions(all, text), [all, text]), current = options.find((o) => o.value === value), searchable = all.length > 8, name = aria ?? label ?? '';

  const show = (index = Math.max(0, all.findIndex((o) => o.value === value))) => { if (disabled || open) return; setText(''); setAt(index); setOpen(true); };
  const gone = () => { leaving.current = false; setOpen(false); };
  const close = (back = true) => {
    if (!open || leaving.current) return;
    if (back) btn.current?.focus({ preventScroll: true });
    const hide = () => { layer.current?.hidePopover?.(); gone(); };
    if (reduced() || !box.current || !layer.current) return hide();
    leaving.current = true;
    const sheet = phone(), up = box.current.dataset['up'] !== undefined;
    gsap.killTweensOf([box.current, layer.current]);
    if (sheet) gsap.to(layer.current, { backgroundColor: 'rgba(6,47,68,0)', duration: 0.2 });
    gsap.to(box.current, sheet ? { y: box.current.offsetHeight, duration: 0.22, ease: 'power2.in', onComplete: hide } : { y: up ? 6 : -6, scale: 0.97, opacity: 0, duration: 0.13, ease: 'power2.in', onComplete: hide });
  };
  const choose = (o: Option | undefined) => { if (!o || leaving.current) return; if (o.value !== value) onChange({ target: { value: o.value } }); close(); };
  const pull = usePull(box, () => close());

  // Abrir: primero se ubica, después se mueve. Solo transform y opacity.
  useLayoutEffect(() => {
    const el = box.current, cover = layer.current, b = btn.current;
    if (!open || !el || !cover || !b) return;
    cover.showPopover?.();
    const sheet = phone(), rows = [...(list.current?.querySelectorAll<HTMLElement>('[role=option]') ?? [])], chosen = rows[at];
    if (!sheet) {
      const r = b.getBoundingClientRect(), below = innerHeight - r.bottom - 16, above = r.top - 16;
      el.style.minWidth = `${r.width}px`;
      const up = below < Math.min(el.scrollHeight, 340) && above > below;
      el.toggleAttribute('data-up', up);
      el.style.maxHeight = `${Math.max(140, Math.min(360, up ? above : below))}px`;
      el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8))}px`;
      if (up) el.style.bottom = `${innerHeight - r.top + 6}px`; else el.style.top = `${r.bottom + 6}px`;
      el.style.transformOrigin = up ? '50% 100%' : '50% 0';
    }
    const ul = list.current;
    if (ul && chosen) ul.scrollTop = chosen.offsetTop - ul.clientHeight / 2 + chosen.offsetHeight / 2;
    if (searchable && !sheet) el.querySelector('input')?.focus({ preventScroll: true });
    const off = () => close(false);
    addEventListener('resize', off);
    if (!reduced()) {
      const up = el.dataset['up'] !== undefined, top = ul?.scrollTop ?? 0, seen = rows.filter((x) => x.offsetTop + x.offsetHeight > top && x.offsetTop < top + (ul?.clientHeight ?? 0));
      if (sheet) { gsap.fromTo(cover, { backgroundColor: 'rgba(6,47,68,0)' }, { backgroundColor: 'rgba(6,47,68,.42)', duration: 0.3 }); gsap.fromTo(el, { y: el.offsetHeight }, { y: 0, duration: 0.44, ease: 'expo.out', clearProps: 'transform' }); }
      else gsap.fromTo(el, { y: up ? 10 : -10, scale: 0.95, opacity: 0 }, { y: 0, scale: 1, opacity: 1, duration: 0.34, ease: 'expo.out', clearProps: 'transform,opacity' });
      gsap.from(seen, { y: up && !sheet ? -8 : 10, opacity: 0, duration: 0.36, ease: 'expo.out', delay: 0.04, stagger: { each: 0.022, amount: Math.min(0.2, seen.length * 0.022) }, clearProps: 'transform,opacity' });
    } else if (sheet) cover.style.backgroundColor = 'rgba(6,47,68,.42)';
    return () => { removeEventListener('resize', off); gsap.killTweensOf([el, cover, ...rows]); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // El fondo del resaltado se desliza de una opción a la otra.
  useLayoutEffect(() => {
    const row = list.current?.querySelectorAll<HTMLElement>('[role=option]')[at], m = mark.current;
    if (!open || !m) return;
    m.style.opacity = row ? '1' : '0';
    if (row) { m.style.height = `${row.offsetHeight}px`; m.style.transform = `translateY(${row.offsetTop}px)`; }
  }, [open, at, shown]);
  // Lo cerró el navegador: Escape o el botón Atrás del teléfono.
  useEffect(() => { const l = layer.current; const t = (e: Event) => { if ((e as ToggleEvent).newState === 'closed') gone(); }; l?.addEventListener('toggle', t); return () => l?.removeEventListener('toggle', t); }, [open]);

  const go = (i: number) => {
    const n = Math.max(0, Math.min(shown.length - 1, i)), ul = list.current, row = ul?.querySelectorAll<HTMLElement>('[role=option]')[n];
    setAt(n);
    if (ul && row) { if (row.offsetTop < ul.scrollTop) ul.scrollTop = row.offsetTop - 4; else if (row.offsetTop + row.offsetHeight > ul.scrollTop + ul.clientHeight) ul.scrollTop = row.offsetTop + row.offsetHeight - ul.clientHeight + 4; }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const writing = e.target instanceof HTMLInputElement, letter = !writing && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey;
    const jump = () => { const t = typed.current, now = performance.now(); t.word = plain(now - t.time > 700 ? e.key : t.word + e.key); t.time = now; return (open ? shown : all).findIndex((o) => plain(o.label).startsWith(t.word)); };
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); show(); } else if (letter) { const i = jump(); if (i >= 0) show(i); }
      return;
    }
    e.stopPropagation();
    const step: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + 6, PageUp: at - 6, ...(writing ? {} : { Home: 0, End: shown.length - 1 }) };
    if (e.key in step) { e.preventDefault(); go(step[e.key]!); } else if (e.key === 'Enter' || (e.key === ' ' && !writing)) { e.preventDefault(); choose(shown[at]); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); } else if (e.key === 'Tab') close(); else if (letter) { const i = jump(); if (i >= 0) go(i); }
  };
  return (
    <>
      <button ref={btn} type="button" role="combobox" id={id} {...field} aria-label={aria} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? `${id}-l` : undefined} aria-activedescendant={open && shown[at] ? `${id}-${at}` : undefined}
        disabled={disabled} onClick={() => show()} onKeyDown={onKeyDown} className={cx('control elegir', className)}>
        {current?.icon && <span aria-hidden className="shrink-0 text-brand-600">{current.icon}</span>}
        <span className={cx('min-w-0 flex-1 truncate', !current && 'text-ink-500')}>{current?.label ?? placeholder ?? 'Elegí una opción'}</span><ChevronDown size={16} aria-hidden className={cx('shrink-0 text-ink-500 transition-transform duration-300', open && 'rotate-180')} />
      </button>
      <div ref={layer} popover="auto" className="lista-capa" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); if (e.target === layer.current) close(); }}>
        {open && <div ref={box} className="lista">
          <header {...pull} className="hoja-tira relative shrink-0 px-5 pb-3 pt-7 text-ink-900 md:hidden"><b aria-hidden className="text-base font-semibold">{name}</b></header>
          {searchable && <label className="m-0.5 mb-1.5 flex h-9 shrink-0 items-center gap-2 rounded-[10px] bg-tint px-3 text-ink-500 max-md:mx-3 max-md:h-12"><Search size={15} aria-hidden className="shrink-0" />
            <input type="text" role="searchbox" autoComplete="off" aria-label={`Buscar en ${name}`} aria-controls={`${id}-l`} aria-activedescendant={shown[at] ? `${id}-${at}` : undefined} placeholder="Buscar" value={text} onKeyDown={onKeyDown} onChange={(e) => { setText(e.target.value); setAt(0); if (list.current) list.current.scrollTop = 0; }} className="min-w-0 flex-1 bg-transparent text-body text-ink-900 outline-none placeholder:text-ink-500 max-md:text-base" /></label>}
          <ul ref={list} id={`${id}-l`} role="listbox" aria-label={name} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain max-md:px-3 max-md:pb-[max(16px,env(safe-area-inset-bottom))]">
            <i ref={mark} aria-hidden className="lista-marca" />
            {shown.map((o, i) => (
              <li key={o.value} id={`${id}-${i}`} role="option" aria-selected={o.value === value} onPointerMove={() => { if (i !== at) setAt(i); }} onClick={() => choose(o)}
                className={cx('relative flex cursor-pointer items-center gap-3 rounded-[10px] px-3 text-body max-md:min-h-[52px] max-md:text-[15px]', o.note ? 'py-2' : 'min-h-9 py-1.5', o.value === value ? 'font-semibold text-brand-700' : 'text-ink-800')}>
                {o.icon && <span aria-hidden className={cx('grid h-8 w-8 shrink-0 place-items-center rounded-[10px] transition-colors', o.value === value ? 'bg-brand-600 text-white' : 'bg-brand-50 text-brand-700')}>{o.icon}</span>}
                <span className="min-w-0 flex-1"><span className="block truncate">{o.label}</span>{o.note && <span className="block text-meta font-normal text-ink-500">{o.note}</span>}</span>
                <Check size={16} aria-hidden className={cx('shrink-0 transition-opacity', o.value === value ? 'opacity-100' : 'opacity-0')} />
              </li>
            ))}
            {!shown.length && <li role="presentation" className="px-3 py-4 text-center text-body text-ink-500">Nada coincide</li>}
          </ul>
        </div>}
      </div>
    </>
  );
}
