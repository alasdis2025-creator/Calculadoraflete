import { createContext, use, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ComponentProps, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { CircleAlert, Inbox, Info, LoaderCircle, RefreshCw, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { Appear, useAppear, useMarker } from './motion.tsx';
import { fail } from './sound.ts';
import { api } from '../lib/session.tsx';
import { errorText, noAnswer } from '../lib/api.ts';
import { NO_DATA } from '../lib/format.ts';
import type { Tone } from '../lib/labels.ts';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

// ───────── Botones ─────────
const KIND = {
  primary: 'bg-brand-600 text-white shadow-pill enabled:hover:bg-brand-700 enabled:active:bg-brand-800',
  secondary: 'bg-white text-ink-700 shadow-e1 enabled:hover:text-brand-700 enabled:hover:bg-brand-50',
  soft: 'bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-200/70 enabled:hover:bg-brand-100',
  ghost: 'text-ink-700 enabled:hover:bg-brand-50 enabled:hover:text-brand-700',
  danger: 'bg-red-600 text-white enabled:hover:bg-red-700',
} as const;
export const buttonClass = (kind: keyof typeof KIND = 'secondary', small = false) =>
  cx('inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl font-semibold transition duration-150 enabled:active:scale-[.97] disabled:cursor-not-allowed disabled:opacity-50', small ? 'min-h-8 px-2.5 text-meta max-md:min-h-10 max-md:px-3' : 'min-h-9 px-3.5 text-body max-md:min-h-11 max-md:px-4', KIND[kind]);
interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> { kind?: keyof typeof KIND; small?: boolean; busy?: boolean; icon?: ReactNode }
export function Button({ kind = 'secondary', small = false, busy = false, icon, children, className, disabled, type = 'button', ...rest }: BtnProps) {
  return <button type={type} disabled={disabled || busy} aria-busy={busy || undefined} className={cx(buttonClass(kind, small), className)} {...rest}>{busy ? <LoaderCircle size={15} className="animate-spin" aria-hidden /> : icon}{children}</button>;
}
export function IconButton({ label, children, className, pressed, ...rest }: Omit<BtnProps, 'icon' | 'kind' | 'small' | 'busy'> & { label: string; pressed?: boolean }) {
  return <button type="button" aria-label={label} title={label} aria-pressed={pressed} className={cx('grid h-9 w-9 shrink-0 place-items-center rounded-xl transition disabled:opacity-40 max-md:h-11 max-md:w-11 max-md:enabled:active:scale-90', pressed ? 'bg-brand-600 text-white' : 'text-ink-600 enabled:hover:bg-brand-50 enabled:hover:text-brand-700', className)} {...rest}>{children}</button>;
}

// ───────── Etiquetas ─────────
const TONE: Record<Tone, string> = {
  slate: 'bg-ink-100 text-ink-600 ring-ink-200', brand: 'bg-brand-50 text-brand-700 ring-brand-200/70', green: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200', red: 'bg-red-50 text-red-700 ring-red-200', violet: 'bg-violet-50 text-violet-700 ring-violet-200',
};
const DOT: Record<Tone, string> = { slate: 'bg-ink-400 text-ink-400', brand: 'bg-brand-500 text-brand-500', green: 'bg-emerald-500 text-emerald-500', amber: 'bg-amber-500 text-amber-500', red: 'bg-red-500 text-red-500', violet: 'bg-violet-500 text-violet-500' };
export const Dot = ({ tone, live }: { tone: Tone; live?: boolean }) => <i aria-hidden className={cx('inline-block h-2 w-2 shrink-0 rounded-full', DOT[tone], live && 'live-dot')} />;
export function Badge({ tone = 'slate', dot, live, children }: { tone?: Tone; dot?: boolean; live?: boolean; children: ReactNode }) {
  return <span className={cx('inline-flex h-6 max-w-full items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-caption font-bold ring-1 ring-inset', TONE[tone])}>{(dot || live) && <Dot tone={tone} live={live ?? false} />}<span className="truncate">{children}</span></span>;
}
const FULL: Record<Tone, string> = { slate: 'bg-ink-500', brand: 'bg-brand-600', green: 'bg-emerald-600', amber: 'bg-amber-500', red: 'bg-red-600', violet: 'bg-violet-600' };
const SOFT: Record<Tone, string> = { slate: 'bg-ink-100 text-ink-700', brand: 'bg-brand-50 text-brand-700', green: 'bg-emerald-50 text-emerald-800', amber: 'bg-amber-50 text-amber-900', red: 'bg-red-50 text-red-700', violet: 'bg-violet-50 text-violet-700' };
/** Estado con su ícono en un círculo lleno: se reconoce de lejos y sin depender del color. */
export const Chip = ({ tone, icon: Icon, children }: { tone: Tone; icon: LucideIcon; children: ReactNode }) => (
  <span className={cx('inline-flex h-7 max-w-full items-center gap-2 whitespace-nowrap rounded-full pl-1 pr-3 text-meta font-semibold', SOFT[tone])}><span aria-hidden className={cx('grid h-5 w-5 shrink-0 place-items-center rounded-full text-white', FULL[tone])}><Icon size={12} strokeWidth={3} /></span><span className="truncate">{children}</span></span>
);
/** Estado: punto de color y texto. Con `chip`, en pastilla, para el encabezado de una pantalla. */
export function StateBadge({ meta, live = false, chip }: { meta: { label: string; tone: Tone } | undefined; live?: boolean; chip?: boolean }) {
  if (!meta) return <NoData />;
  if (chip) return <Badge tone={meta.tone} dot live={live}>{meta.label}</Badge>;
  return <span className="inline-flex max-w-full items-center gap-2 whitespace-nowrap text-body text-ink-700"><Dot tone={meta.tone} live={live} /><span className="truncate">{meta.label}</span></span>;
}
export const NoData = () => <span role="img" aria-label="Sin dato" className="text-ink-500">{NO_DATA}</span>;
/** Valor formateado: lo que falta se ve más apagado que un dato. */
export const Val = ({ children, strong }: { children: string | null | undefined; strong?: boolean }) => (!children || children === NO_DATA ? <NoData /> : <span className={cx('tabular-nums', strong && 'font-semibold')}>{children}</span>);
export function Fact({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return <div className={cx('min-w-0', wide && 'col-span-full')}><dt className="label">{label}</dt><dd className="break-words text-body text-ink-900">{typeof children === 'string' || children === null || children === undefined ? <Val>{children}</Val> : children}</dd></div>;
}

// ───────── Campos ─────────
const FieldContext = createContext<{ id: string; label: string; describedBy: string | undefined; invalid: boolean; required: boolean } | null>(null);
/** `tip`: aclaración de una línea detrás de un ícono; se lee junto con la etiqueta. */
export function Field({ label, tip, hint, error, required = false, children, className }: { label: string; tip?: string | undefined; hint?: ReactNode; error?: string | null | undefined; required?: boolean; children: ReactNode; className?: string }) {
  const id = useId(), note = error || hint;
  return (
    <div data-field className={cx('min-w-0', className)}>
      <label htmlFor={id} className="mb-1 block text-meta font-semibold text-ink-700">{label}{!required && <span className="font-normal text-ink-500"> (opcional)</span>}{tip && <Info size={13} role="img" aria-label={`. ${tip}`} className="ml-1 inline align-[-2px] text-ink-500"><title>{tip}</title></Info>}</label>
      <FieldContext value={{ id, label, describedBy: note ? `${id}-n` : undefined, invalid: !!error, required }}>{children}</FieldContext>
      {note && <p id={`${id}-n`} className={cx('mt-1 text-meta', error ? 'font-semibold text-red-700' : 'text-ink-500')}>{note}</p>}
    </div>
  );
}
interface FieldProps { id?: string; label?: string; 'aria-describedby'?: string | undefined; 'aria-invalid'?: true | undefined; 'aria-required'?: true | undefined }
export function useField(): FieldProps { const f = use(FieldContext); return f ? { id: f.id, label: f.label, 'aria-describedby': f.describedBy, 'aria-invalid': f.invalid || undefined, 'aria-required': f.required || undefined } : {}; }
const useInput = () => { const { label: _, ...p } = useField(); return p; };
export const Input = ({ className, ...p }: ComponentProps<'input'>) => <input {...useInput()} autoComplete="off" {...p} className={cx('control', className)} />;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...useInput()} rows={3} {...p} className={cx('control resize-y', className)} />;
export { Select, type Option } from './Select.tsx';
export function Check({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-body font-semibold text-ink-700"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />{label}</label>;
}
/** Sí o no. */
export function Switch({ label, aria, on, busy = false, onChange, className }: { label: string; aria?: string; on: boolean; busy?: boolean; onChange: (v: boolean) => void; className?: string }) {
  return (
    <button type="button" role="switch" aria-label={aria} aria-checked={on} disabled={busy} aria-busy={busy || undefined} onClick={() => onChange(!on)} className={cx('flex min-h-10 w-full items-center justify-between gap-3 text-left text-body max-md:min-h-[52px] max-md:text-sm font-medium text-ink-800', className)}>{label}
      <span aria-hidden className={cx('h-6 w-10 shrink-0 rounded-full p-0.5 transition-colors', on ? 'bg-brand-600' : 'bg-ink-300', busy && 'animate-pulse')}><i className={cx('block h-5 w-5 rounded-full bg-white shadow-e1 transition-transform motion-reduce:transition-none', on && 'translate-x-4')} /></span></button>
  );
}
/** Opciones excluyentes en una sola tira. `grid`: tres por fila con la cantidad debajo, para columnas angostas. */
export function Segmented<T extends string>({ label, value, options, onChange, grid }: { grid?: boolean; label: string; value: T; options: { value: T; label: string; count?: number | undefined }[]; onChange: (v: T) => void }) {
  const box = useRef<HTMLDivElement>(null), mark = useRef<HTMLSpanElement>(null);
  useMarker(box, mark, value);
  return (
    <div ref={box} role="group" aria-label={label} className={cx('relative max-w-full gap-1 rounded-xl p-1', grid ? cx('grid bg-ink-100', options.length === 2 ? 'grid-cols-2' : 'grid-cols-3') : 'flex flex-wrap bg-white shadow-e1')}>
      <span ref={mark} aria-hidden className={cx('pointer-events-none invisible absolute left-0 top-0 rounded-lg', grid ? 'bg-white shadow-e1' : 'bg-brand-50')} />
      {options.map((o) => <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}
        className={cx('relative min-h-7 whitespace-nowrap rounded-lg text-meta max-md:min-h-10 font-semibold transition-colors', grid ? 'px-0.5 py-0.5 leading-tight' : 'px-2.5', o.value === value ? 'text-brand-700' : 'text-ink-600 hover:text-brand-700')}>{o.label}{o.count !== undefined && <span className={cx('tabular-nums text-ink-500', grid ? 'block' : 'ml-1')}>{o.count}</span>}</button>)}
    </div>
  );
}

/** Las vistas de una pantalla, grandes y con ícono: la elegida resalta y la marca se desliza. */
export function Views<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; icon: LucideIcon }[]; onChange: (v: T) => void }) {
  const box = useRef<HTMLDivElement>(null), mark = useRef<HTMLSpanElement>(null);
  useMarker(box, mark, value);
  return (
    <div ref={box} role="group" aria-label={label} className="panel relative grid auto-cols-fr grid-flow-col gap-1 rounded-2xl p-1.5 max-md:w-full">
      <span ref={mark} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 rounded-xl bg-linear-to-b from-brand-500 to-brand-700 shadow-pill" />
      {options.map(({ value: v, label: text, icon: Icon }) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}
        className={cx('relative flex h-11 min-w-36 max-md:min-w-0 max-md:gap-2 max-md:!px-2 items-center justify-center gap-2.5 whitespace-nowrap rounded-xl px-6 text-sm font-semibold transition-[color,background-color,scale] duration-200 active:scale-95', v === value ? 'text-white' : 'text-ink-600 hover:bg-tint hover:text-brand-700')}><Icon size={18} aria-hidden />{text}</button>)}
    </div>
  );
}

// ───────── Estados ─────────
export function Loading({ rows = 6, flush }: { rows?: number; flush?: boolean }) {
  return <div role="status" aria-label="Cargando" className={cx('late space-y-3', !flush && 'p-5')}>{Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton h-5" style={{ width: `${92 - ((i * 17) % 38)}%` }} />)}</div>;
}
export function Empty({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center"><span className="grid h-11 w-11 place-items-center rounded-xl bg-brand-50 text-brand-600" aria-hidden>{icon ?? <Inbox size={20} />}</span><p className="text-sm font-semibold text-ink-800">{title}</p>{children && <div className="max-w-sm text-body text-ink-500">{children}</div>}</div>;
}
export function ErrorState({ error, retry, compact }: { error: unknown; retry?: (() => unknown) | undefined; compact?: boolean }) {
  useEffect(() => { if (compact && !noAnswer(error)) fail(); }, [compact, error]);
  return (
    <div role="alert" className={cx('flex items-center gap-3 text-body', compact ? 'rounded-xl bg-red-50 px-3 py-2 text-red-800' : 'flex-col justify-center px-6 py-10 text-center')}>
      <CircleAlert size={compact ? 16 : 26} className="shrink-0 text-red-600" aria-hidden /><p className={compact ? 'min-w-0 flex-1' : 'max-w-sm font-semibold text-ink-800'}>{errorText(error)}</p>
      {retry && <Button small icon={<RefreshCw size={14} aria-hidden />} onClick={() => { void retry(); }}>Reintentar</Button>}
    </div>
  );
}
export const Notice = ({ tone = 'amber', children }: { tone?: 'amber' | 'brand' | 'red'; children: ReactNode }) => <div className={cx('rounded-xl px-3 py-2 text-body', { amber: 'bg-amber-50 text-amber-900', brand: 'bg-brand-50 text-brand-800', red: 'bg-red-50 text-red-800' }[tone])}>{children}</div>;

// ───────── Estructura ─────────
export function Card({ title, right, children, className, pad = true }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return <section className={cx('card min-w-0', className)}>{(title || right) && <header className="flex min-h-12 flex-wrap items-center justify-between gap-2 px-6 pt-4"><h2 className="eyebrow">{title}</h2>{right}</header>}<div className={pad ? 'p-6 pt-3' : ''}>{children}</div></section>;
}
/** Bloque dentro de una tarjeta: se separa con una línea suave, no con otra caja. */
export function Block({ title, right, children }: { title?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return <section className="border-t border-ink-100 px-6 py-5 first:border-t-0">{(title || right) && <header className="mb-3 flex min-h-8 items-center justify-between gap-2"><h2 className="eyebrow">{title}</h2>{right}</header>}{children}</section>;
}
/** `scroll`: la página crece con su contenido; si no, llena la ventana y se desplaza la tabla de adentro. */
export function Page({ title, right, center, children, back, scroll }: { title: ReactNode; right?: ReactNode; /** Al medio del encabezado; en el teléfono, en su propia fila. */ center?: ReactNode; children: ReactNode; back?: ReactNode; scroll?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useAppear(box, { from: { y: 14 }, each: 0.045 });
  return (
    <div ref={box} className={cx('mx-auto flex w-full max-w-[1600px] flex-col gap-4 px-8 pb-8 angosto:px-4 angosto:pb-4', scroll ? 'min-h-full' : 'h-full min-h-[420px]')}>
      <header className={cx('flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2', !!center && 'gap-y-3 md:grid md:grid-cols-[1fr_auto_1fr]')}><div className="flex min-w-0 items-center gap-1.5">{back}<h1 className="title flex min-w-0 flex-wrap items-center gap-x-3.5 gap-y-1 text-[28px] leading-tight">{title}</h1></div>{center && <div className="flex justify-center max-md:order-last max-md:w-full">{center}</div>}{right && <div className={cx('flex flex-wrap items-center gap-2', !!center && 'justify-end')}>{right}</div>}</header>
      {children}
    </div>
  );
}

/** Botón que abre un panel propio. Se cierra con Escape, al tocar afuera o al salir con Tab. */
export function Popover({ button, children, label, align = 'left', up, sheet, className }: { up?: boolean; /** En el teléfono, abajo y a todo el ancho: al lado del botón quedaba cortado. */ sheet?: boolean; label: string; button: (p: { open: boolean; props: { 'aria-expanded': boolean; 'aria-haspopup': 'dialog'; onClick: () => void } }) => ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right'; className?: string }) {
  const [open, setOpen] = useState(false), root = useRef<HTMLDivElement>(null), low = useMedia('(max-width: 767px)') && !!sheet;
  // Por encima de todo: adentro de un panel animado, lo fijo se acomoda al panel y no a la pantalla.
  useLayoutEffect(() => { if (open && low) root.current?.querySelector<HTMLElement>('[popover]')?.showPopover?.(); }, [open, low]);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    // En captura: el mapa maneja sus propios eventos de puntero.
    addEventListener('pointerdown', out, true);
    return () => removeEventListener('pointerdown', out, true);
  }, [open]);
  const close = () => { setOpen(false); root.current?.querySelector<HTMLElement>('[aria-expanded]')?.focus(); };
  return (
    <div ref={root} className="relative" onKeyDown={(e) => { if (open && e.key === 'Escape') { e.stopPropagation(); close(); } }} onBlur={(e) => { if (e.relatedTarget && !root.current?.contains(e.relatedTarget as Node)) setOpen(false); }}>
      {button({ open, props: { 'aria-expanded': open, 'aria-haspopup': 'dialog', onClick: () => setOpen(!open) } })}
      {open && <Appear key={low ? 'hoja' : 'panel'} {...(low ? { popover: 'manual' as const } : {})} from={low ? { y: 60 } : { y: up ? 10 : -10, scale: 0.94 }} origin={`${align === 'right' ? '100%' : '0'} ${up ? '100%' : '0'}`} role="dialog" aria-label={label} className={low ? cx(className, 'hoja-filtro panel') : cx('panel absolute z-30', up ? 'bottom-[calc(100%+14px)]' : 'top-[calc(100%+8px)]', align === 'right' ? 'right-0' : 'left-0', className)}>{children(close)}</Appear>}
    </div>
  );
}
/** Filtros que no se usan siempre: quedan detrás de un botón que avisa cuántos hay puestos. */
export function MoreFilters({ count, onClear, children }: { count: number; onClear: () => void; children: ReactNode }) {
  return (
    <Popover sheet label="Filtros" align="right" className="w-[320px] p-5" button={({ props }) => <Button {...props} icon={<SlidersHorizontal size={15} aria-hidden />}>Filtros{count > 0 && <span className="rounded-full bg-brand-600 px-1.5 text-caption tabular-nums text-white">{count}<span className="sr-only"> puestos</span></span>}</Button>}>
      {(close) => <div className="space-y-3">{children}<div className="flex justify-between gap-2 pt-1"><Button kind="ghost" disabled={!count} onClick={onClear}>Limpiar</Button><Button onClick={close}>Listo</Button></div></div>}
    </Popover>
  );
}
/** Rótulo de un filtro: no es un campo obligatorio ni opcional. */
export const FilterField = ({ label, children }: { label: string; children: ReactNode }) => <label className="block"><span className="mb-1 block text-meta font-medium text-ink-600">{label}</span>{children}</label>;

/** Hora del servidor, renovada cada `ms`. */
export function useNow(ms = 5_000) {
  const [now, set] = useState(() => api.now());
  useEffect(() => { const t = setInterval(() => set(api.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}
/** Se cumple o no una condición de ancho de pantalla. */
export function useMedia(query: string) {
  const [on, set] = useState(() => matchMedia(query).matches);
  useEffect(() => { const m = matchMedia(query), f = () => set(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, [query]);
  return on;
}
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, set] = useState(value);
  useEffect(() => { const t = setTimeout(() => set(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
