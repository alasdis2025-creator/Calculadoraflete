import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Check, X } from 'lucide-react';
import { cx } from './kit.tsx';
import { gsap, reduced, useGSAP } from './motion.tsx';
import { fail, play } from './sound.ts';

let items: { id: number; text: string }[] = [], next = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export function toast(text: string, bad = false) {
  if (bad) fail(); else play('guardado');
  items = [...items, { id: next++, text }].slice(-3);
  emit();
}

/** Aviso de algo que pasó en la flota: sale arriba y al tocarlo lleva al lugar. */
export interface Notice { id: string; icon: ReactNode; title: ReactNode; text: string; urgent?: boolean; /** No se va sola. */ stay?: boolean; /** Sin sonido. */ quiet?: boolean; onClose?: () => void; go: () => void }
let notices: Notice[] = [];
export const dismiss = (id: string) => { if (!notices.some((n) => n.id === id)) return; notices = notices.filter((n) => n.id !== id); emit(); };
/** Lo de todos los días suena una vez cada tanto; lo urgente, siempre. */
const HUSH_MS = 20_000; let rang = -1e9;
const ring = (n: Notice) => { const now = performance.now(); if (n.urgent) { play('urgente'); return; } if (n.quiet || now - rang < HUSH_MS) return; rang = now; play(n.id.startsWith('chat:') ? 'mensaje' : 'aviso'); };
/** Los urgentes esperan a que alguien los toque. Del resto quedan los tres últimos. */
export function notify(n: Notice) {
  if (!notices.some((x) => x.id === n.id)) ring(n);
  const all = [...notices.filter((x) => x.id !== n.id), n], calm = all.filter((x) => !x.urgent && !x.stay).slice(-3);
  notices = all.filter((x) => x.urgent || x.stay || calm.includes(x));
  emit();
}
/** Adelante lo urgente; después, lo último que llegó. */
export const stackOf = <T extends Pick<Notice, 'urgent'>>(list: readonly T[]): T[] => [...list.filter((n) => n.urgent).toReversed(), ...list.filter((n) => !n.urgent).toReversed()];
export const clearNotices = () => { if (notices.length) { notices = []; emit(); } };

/** Entra, espera `seconds` y se va; con el puntero encima, espera. */
function useStay(seconds: number | null, gone: () => void, y: number) {
  const box = useRef<HTMLDivElement>(null), leaving = useRef(false), life = useRef<gsap.core.Tween | null>(null);
  const leave = (then?: () => void, x = 0) => {
    if (leaving.current) return;
    leaving.current = true; life.current?.kill();
    const end = () => { gone(); then?.(); };
    if (reduced() || !box.current) { end(); return; }
    gsap.to(box.current, { ...(x ? { x } : { y, scale: 0.96 }), opacity: 0, duration: 0.24, ease: 'power2.in', onComplete: end });
  };
  useGSAP(() => {
    if (!box.current) return;
    if (!reduced()) gsap.from(box.current, { y, scale: 0.94, opacity: 0, duration: 0.5, ease: 'expo.out', clearProps: 'opacity,transform' });
    if (seconds !== null) life.current = gsap.delayedCall(seconds, () => leave()) as unknown as gsap.core.Tween;
  }, []);
  return { box, leave, hold: { onPointerEnter: () => life.current?.pause(), onPointerLeave: () => life.current?.resume() } };
}

/** Una sola línea. Se toca para ir, o se arrastra al costado para sacarla. */
function News({ n, at, open, more, onMore }: { n: Notice; /** 0: la de adelante. */ at: number; open: boolean; more: number; onMore: () => void }) {
  const { box, leave, hold } = useStay(n.urgent || n.stay ? null : 5, () => dismiss(n.id), matchMedia('(max-width: 767px)').matches ? -14 : 14), drag = useRef<{ x: number; dx: number } | null>(null), behind = at > 0 && !open;
  const move = (dx: number) => { if (box.current) gsap.set(box.current, { x: dx, opacity: 1 - Math.min(0.6, Math.abs(dx) / 260) }); };
  const drop = () => { const d = drag.current; if (!d) return; if (Math.abs(d.dx) > 70) leave(n.onClose, Math.sign(d.dx) * 320); else if (d.dx && box.current) gsap.to(box.current, { x: 0, opacity: 1, duration: 0.35, ease: 'expo.out', clearProps: 'opacity,transform' }); setTimeout(() => { drag.current = null; }); };
  return (
    <div inert={behind} className="aviso-lugar absolute inset-x-0 top-0 flex justify-end max-md:justify-center" style={{ zIndex: 20 - at, transform: open ? `translateY(calc(var(--hacia) * ${at * 50}px))` : `translateY(calc(var(--hacia) * ${Math.min(at, 2) * 7}px)) scale(${1 - Math.min(at, 2) * 0.05})`, opacity: open || at < 3 ? 1 : 0 }}>
      <div ref={box} {...hold} data-aviso className={cx('pointer-events-auto flex h-11 min-w-0 max-w-full touch-pan-y select-none items-center rounded-full bg-white pl-1.5 pr-1 shadow-e2 ring-1', n.urgent ? 'ring-red-300' : 'ring-ink-900/5')}
        onPointerDown={(e) => { if (e.isPrimary) drag.current = { x: e.clientX, dx: 0 }; }} onPointerMove={(e) => { const d = drag.current; if (!d || !e.buttons) return; const dx = e.clientX - d.x; if (!d.dx && Math.abs(dx) < 8) return; if (!d.dx) e.currentTarget.setPointerCapture(e.pointerId); d.dx = dx; move(dx); }} onPointerUp={drop} onPointerCancel={drop}>
        <button type="button" onClick={() => { if (!drag.current?.dx) leave(n.go); }} className="flex h-full min-w-0 items-center gap-2.5 text-left">
          <span aria-hidden className={cx('grid h-8 w-8 shrink-0 place-items-center rounded-full [&>svg]:h-4 [&>svg]:w-4', n.urgent ? 'aviso-urgente bg-red-600 text-white' : 'bg-brand-50 text-brand-700')}>{n.icon}</span>
          <span className="min-w-0 truncate text-body text-ink-600"><b className={cx('font-semibold', n.urgent ? 'text-red-700' : 'text-ink-900')}>{n.title}</b>{n.text && <span className="ml-2">{n.text}</span>}</span>
        </button>
        {more > 0 && <button type="button" aria-label={open ? 'Juntar avisos' : `Ver ${more} más`} onClick={onMore} className="ml-2 h-7 min-w-7 shrink-0 rounded-full bg-tint px-2 text-meta font-semibold tabular-nums text-brand-700 transition-colors hover:bg-brand-50">+{more}</button>}
        <button type="button" aria-label="Cerrar aviso" onClick={() => leave(n.onClose)} className="ml-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full text-ink-500 transition-colors hover:text-ink-900"><X size={14} aria-hidden /></button>
      </div>
    </div>
  );
}
/** Uno solo a la vista; los demás esperan detrás y se abren con el número. */
function Stack({ list }: { list: Notice[] }) {
  const [open, setOpen] = useState(false), order = stackOf(list), n = order.length;
  useEffect(() => { if (n < 2) setOpen(false); }, [n]);
  return <div role="log" aria-label="Avisos" aria-live="polite" className="avisos pointer-events-none fixed z-50">{order.map((x, i) => <News key={x.id} n={x} at={i} open={open} more={i === 0 ? n - 1 : 0} onMore={() => setOpen(!open)} />)}</div>;
}
function Done({ id, text }: { id: number; text: string }) {
  const { box, hold } = useStay(2.6, () => { items = items.filter((x) => x.id !== id); emit(); }, 14);
  return <div ref={box} {...hold} className="mt-1.5 max-w-[calc(100vw-32px)] shrink-0"><p className="flex min-h-9 items-center gap-2 rounded-full bg-white py-1 pl-1.5 pr-3.5 text-body font-semibold text-ink-900 shadow-e2 ring-1 ring-ink-900/5"><span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check size={13} strokeWidth={2.8} /></span><span className="min-w-0">{text}</span></p></div>;
}
export function Toasts() {
  const list = useSyncExternalStore(subscribe, () => items), news = useSyncExternalStore(subscribe, () => notices);
  return <>
    <Stack list={news} />
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex flex-col items-center max-md:bottom-[calc(var(--barra)+var(--asoma)+20px)]">{list.slice(-2).map((x) => <Done key={x.id} {...x} />)}</div>
  </>;
}
