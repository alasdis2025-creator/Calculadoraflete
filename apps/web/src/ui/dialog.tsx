import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, PencilLine, TriangleAlert, X } from 'lucide-react';
import { Button, cx, ErrorState, Field, IconButton, NoData, Textarea } from './kit.tsx';
import { NO_DATA } from '../lib/format.ts';
import { gsap, reduced, useGSAP, usePull } from './motion.tsx';

const WIDTH = { sm: 'w-[440px]', md: 'w-[620px]', lg: 'w-[920px]', xl: 'w-[1220px]' };
/** En el teléfono los diálogos son hojas que suben desde abajo. */
const sheet = () => matchMedia('(max-width: 767px)').matches;
/** Al cerrar, por el camino que sea, una copia quieta se despide mientras el diálogo ya no está. */
function farewell(box: HTMLElement) {
  const r = box.getBoundingClientRect(), veil = document.createElement('div'), copy = box.cloneNode(true) as HTMLElement;
  veil.setAttribute('aria-hidden', 'true'); veil.inert = true;
  veil.style.cssText = 'position:fixed;inset:0;z-index:70;pointer-events:none;background:rgba(6,47,68,.42)';
  copy.style.cssText = `position:absolute;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;max-height:none`;
  copy.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id'));
  veil.append(copy); document.body.append(veil);
  gsap.to(copy, sheet() ? { y: innerHeight - r.top, duration: 0.26, ease: 'power2.in' } : { y: 14, scale: 0.96, opacity: 0, duration: 0.2, ease: 'power2.in' });
  gsap.to(veil, { backgroundColor: 'rgba(6,47,68,0)', duration: 0.28, onComplete: () => veil.remove() });
}
/** <dialog> nativo: el navegador encierra el foco, cierra con Escape y devuelve el foco al salir. */
export function Dialog({ title, onClose, children, size = 'sm', busy = false, banner, icon, danger }: { danger?: boolean | undefined; /** Al lado del título. */ icon?: ReactNode; /** Encabezado lleno, con esto debajo del título. */ banner?: ReactNode; title: string; onClose: () => void; children: ReactNode; size?: keyof typeof WIDTH; busy?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), box = useRef<HTMLDivElement>(null), id = useId();
  useEffect(() => { const d = ref.current;
    if (d && !d.open) d.showModal();
    // Listo para escribir. En el teléfono no: taparía el formulario con el teclado.
    if (!sheet()) d?.querySelector<HTMLElement>('[data-field] :is(input:not([type=checkbox], [type=date]), textarea)')?.focus();
    return () => d?.close(); }, []);
  useGSAP(() => {
    if (!box.current || reduced()) return;
    gsap.from(box.current, sheet() ? { y: box.current.offsetHeight, duration: 0.5, ease: 'expo.out', clearProps: 'transform' } : { y: 26, scale: 0.95, opacity: 0, duration: 0.5, ease: 'expo.out', clearProps: 'opacity,transform' });
    const badge = box.current.querySelector('[data-badge]'), foot = box.current.querySelector('footer');
    if (badge) gsap.from(badge, { scale: 0.4, rotate: -24, opacity: 0, duration: 0.6, delay: 0.1, ease: 'back.out(1.9)', clearProps: 'opacity,transform' });
    if (foot) gsap.from(foot.children, { y: 10, opacity: 0, duration: 0.4, delay: 0.2, stagger: 0.05, clearProps: 'opacity,transform,transition', onStart: () => { gsap.set(foot.children, { transition: 'none' }); } });
    const parts = box.current.querySelectorAll('[data-field]');
    if (parts.length) gsap.from(parts, { y: 12, opacity: 0, duration: 0.45, delay: 0.08, stagger: { each: 0.03, amount: Math.min(0.3, parts.length * 0.03) }, clearProps: 'opacity,transform' });
  }, []);
  useLayoutEffect(() => {
    const el = box.current, since = performance.now();
    return () => { if (el?.isConnected && !reduced() && performance.now() - since > 150) farewell(el); };
  }, []);
  // En el teléfono se cierra arrastrando el encabezado hacia abajo.
  const pull = usePull(box, onClose, busy);
  return (
    <dialog ref={ref} aria-labelledby={id} className={cx('modal', WIDTH[size])} onCancel={(e) => { if (e.target !== ref.current) return; e.preventDefault(); if (!busy) onClose(); }}
      // Un segundo Escape seguido lo cierra el navegador sin preguntar: se acompaña, o se reabre si hay un envío en curso.
      onClose={() => { const d = ref.current; if (!d || d.open) return; if (busy) d.showModal(); else onClose(); }}>
      <div ref={box} className="flex max-h-[calc(100dvh-32px)] flex-col overflow-hidden rounded-[24px] bg-white shadow-e3 max-md:rounded-b-none max-md:rounded-t-[28px]">
        {banner ? <header {...pull} className="hoja-tira relative shrink-0 bg-linear-to-r from-brand-700 to-brand-500 px-7 py-6 text-white max-md:px-5 max-md:pb-4 max-md:pt-6"><h2 id={id} className="pr-12 text-[26px] font-light leading-none tracking-[-.01em]">{title}</h2>{banner}<IconButton label="Cerrar" onClick={onClose} disabled={busy} className="!absolute right-4 top-3.5 !text-white hover:!bg-white/15"><X size={18} aria-hidden /></IconButton></header>
        : <header {...pull} className="hoja-tira dialogo-cabeza relative flex shrink-0 items-center justify-between gap-3 px-7 pb-4 pt-6 max-md:px-5 max-md:pt-8"><div className="flex min-w-0 items-center gap-3.5">{icon && <span data-badge aria-hidden className={cx('grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-linear-to-br text-white shadow-pill', danger ? 'from-red-500 to-red-700' : 'from-brand-500 to-brand-700')}>{icon}</span>}<h2 id={id} className="title min-w-0 truncate text-[22px]">{title}</h2></div><IconButton label="Cerrar" onClick={onClose} disabled={busy} className="-mr-1 !rounded-full bg-ink-100 hover:rotate-90"><X size={18} aria-hidden /></IconButton></header>}
        {children}
      </div>
    </dialog>
  );
}
export const DialogBody = ({ children }: { children: ReactNode }) => <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-7 py-4 max-md:px-5">{children}</div>;
export const DialogActions = ({ children }: { children: ReactNode }) => <footer className="flex shrink-0 flex-wrap justify-end gap-2.5 border-t border-ink-100 bg-ink-50 px-7 py-4 [&>*]:min-h-11 [&>*]:px-6 max-md:px-5 max-md:pt-3 max-md:pb-[max(16px,env(safe-area-inset-bottom))] max-md:[&>*]:min-h-12 max-md:[&>*]:flex-1 max-md:[&>*]:text-sm">{children}</footer>;

/** Formulario en un diálogo: maneja envío, espera y error. `onSubmit` devuelve false si hay algo que corregir. */
export function FormDialog({ title, submit, size, onClose, onSubmit, children, danger, disabled, icon }: { icon?: ReactNode; title: string; submit: string; size?: 'sm' | 'md' | 'lg'; onClose: () => void; onSubmit: () => Promise<void | false>; children: ReactNode; danger?: boolean; disabled?: boolean }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(null);
  const run = async (e: FormEvent) => {
    e.preventDefault(); e.stopPropagation();
    if (busy || disabled) return;
    setBusy(true); setError(null);
    try { if ((await onSubmit()) !== false) { onClose(); return; } } catch (x) { setError(x); }
    setBusy(false);
  };
  return (
    <Dialog title={title} onClose={onClose} busy={busy} danger={danger} icon={icon ?? (danger ? <TriangleAlert size={19} /> : <PencilLine size={19} />)} {...(size ? { size } : {})}>
      <form noValidate onSubmit={(e) => { void run(e); }} className="flex min-h-0 flex-1 flex-col">
        <DialogBody>{children}{error !== null && <ErrorState compact error={error} />}</DialogBody>
        <DialogActions><Button onClick={onClose} disabled={busy}>Cancelar</Button><Button type="submit" kind={danger ? 'danger' : 'primary'} busy={busy} disabled={disabled}>{submit}</Button></DialogActions>
      </form>
    </Dialog>
  );
}

const show = (v: string) => (v === NO_DATA ? <NoData /> : v);
export interface Change { label: string; from?: string; to: string; strong?: boolean }
export function Changes({ items }: { items: Change[] }) {
  return <dl className="divide-y divide-ink-100 border-y border-ink-100">{items.map((c) => (
    <div key={c.label} className="flex items-baseline justify-between gap-4 py-2.5"><dt className="text-meta text-ink-500">{c.label}</dt>
      <dd className={cx('flex min-w-0 flex-wrap items-center justify-end gap-x-1.5 text-right tabular-nums', c.strong ? 'text-2xl font-light tracking-tight text-ink-900' : 'text-body font-semibold text-ink-900')}>{c.from !== undefined && <><span className="font-normal text-ink-500">{show(c.from)}</span><ArrowRight size={13} aria-label="pasa a" className="text-ink-500" /></>}{show(c.to)}</dd></div>
  ))}</dl>;
}
/** Confirmación de una acción con consecuencias: siempre dice qué cambia. */
export function Confirm({ title, submit, changes, children, reason, danger, disabled, onConfirm, onClose }: {
  title: string; submit: string; changes: Change[]; children?: ReactNode; reason?: { label: string; min: number }; danger?: boolean; disabled?: boolean; onConfirm: (reason: string) => Promise<unknown>; onClose: () => void;
}) {
  const [text, setText] = useState(''), [tried, setTried] = useState(false);
  const short = !!reason && text.trim().length < reason.min;
  return (
    <FormDialog title={title} submit={submit} onClose={onClose} danger={danger ?? false} disabled={disabled ?? false} onSubmit={async () => { setTried(true); if (short) return false; await onConfirm(text.trim()); }}>
      <Changes items={changes} />{children}
      {reason && <Field label={reason.label} required error={tried && short ? `Mínimo ${reason.min} letras.` : null}><Textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} /></Field>}
    </FormDialog>
  );
}
