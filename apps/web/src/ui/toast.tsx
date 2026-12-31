import { useRef, useSyncExternalStore, type ReactNode } from 'react';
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
export interface Notice { id: string; icon: ReactNode; title: ReactNode; text: string; urgent?: boolean; /** No se va sola. */ stay?: boolean; onClose?: () => void; go: () => void }
let notices: Notice[] = [];
export const dismiss = (id: string) => { if (!notices.some((n) => n.id === id)) return; notices = notices.filter((n) => n.id !== id); emit(); };
/** Los urgentes esperan a que alguien los toque. Del resto quedan los tres últimos. */
export function notify(n: Notice) {
  if (!notices.some((x) => x.id === n.id)) play(n.urgent ? 'urgente' : n.id.startsWith('chat:') ? 'mensaje' : 'aviso');
  const all = [...notices.filter((x) => x.id !== n.id), n], calm = all.filter((x) => !x.urgent && !x.stay).slice(-3);
  notices = all.filter((x) => x.urgent || x.stay || calm.includes(x));
  emit();
}
export const clearNotices = () => { if (notices.length) { notices = []; emit(); } };

/** Entra, espera `seconds` y se va; con el puntero encima, espera. La raya de abajo dice cuánto le queda. */
function useStay(seconds: number | null, gone: () => void, y: number) {
  const box = useRef<HTMLDivElement>(null), bar = useRef<HTMLElement>(null), leaving = useRef(false), life = useRef<gsap.core.Tween | null>(null);
  const leave = (then?: () => void) => {
    if (leaving.current) return;
    leaving.current = true; life.current?.kill();
    const end = () => { gone(); then?.(); };
    if (reduced() || !box.current) { end(); return; }
    gsap.to(box.current, { y, scale: 0.94, opacity: 0, duration: 0.22, ease: 'power2.in' });
    // Los de al lado ocupan su lugar sin salto.
    gsap.to(box.current, { height: 0, marginTop: 0, duration: 0.28, delay: 0.1, ease: 'power2.inOut', onComplete: end });
  };
  useGSAP(() => {
    if (!box.current) return;
    if (!reduced()) gsap.from(box.current, { y, scale: 0.92, opacity: 0, duration: 0.55, ease: 'back.out(1.5)', clearProps: 'opacity,transform' });
    if (seconds !== null) life.current = gsap.fromTo(bar.current ?? {}, { scaleX: 1 }, { scaleX: 0, transformOrigin: '0 50%', duration: seconds, ease: 'none', onComplete: () => leave() });
  }, []);
  return { box, bar, leave, hold: { onPointerEnter: () => life.current?.pause(), onPointerLeave: () => life.current?.resume() } };
}

function News({ n }: { n: Notice }) {
  const calm = !n.urgent && !n.stay, { box, bar, leave, hold } = useStay(calm ? 7 : null, () => dismiss(n.id), -20);
  return (
    <div ref={box} {...hold} className="pointer-events-auto mt-2 w-full max-w-[380px] shrink-0">
      <div className={cx('relative flex items-center overflow-hidden rounded-2xl bg-white shadow-e3 ring-1', n.urgent ? 'ring-red-200' : 'ring-ink-900/5')}>
        <button type="button" onClick={() => leave(n.go)} className="group flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-2.5 text-left">
          <span aria-hidden className={cx('relative grid h-10 w-10 shrink-0 place-items-center rounded-xl transition-transform duration-200 group-hover:scale-105', n.urgent ? 'bg-red-600 text-white' : 'bg-linear-to-br from-brand-500 to-brand-700 text-white')}>{n.icon}{n.urgent && <span className="absolute -right-0.5 -top-0.5"><i className="live-dot block h-2.5 w-2.5 rounded-full bg-red-600 text-red-600 ring-2 ring-white" /></span>}</span>
          <span className="min-w-0"><b className={cx('block truncate text-body font-semibold', n.urgent ? 'text-red-700' : 'text-ink-900')}>{n.title}</b><span className="block truncate text-meta text-ink-600">{n.text}</span></span>
        </button>
        <button type="button" aria-label="Cerrar aviso" onClick={() => leave(n.onClose)} className="mx-1 grid h-9 w-9 shrink-0 place-items-center rounded-xl text-ink-500 transition-colors hover:bg-tint hover:text-ink-900"><X size={15} aria-hidden /></button>
        {calm && <i ref={bar} aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-brand-300" />}
      </div>
    </div>
  );
}
function Done({ id, text }: { id: number; text: string }) {
  const { box, hold } = useStay(4, () => { items = items.filter((x) => x.id !== id); emit(); }, 20);
  return <div ref={box} {...hold} className="mt-2 shrink-0"><p className="flex items-center gap-2.5 rounded-full bg-white py-1.5 pl-1.5 pr-4 text-body font-semibold text-ink-900 shadow-e3 ring-1 ring-ink-900/5"><span aria-hidden className="grid h-7 w-7 place-items-center rounded-full bg-emerald-600 text-white"><Check size={15} strokeWidth={2.6} /></span>{text}</p></div>;
}
export function Toasts() {
  const list = useSyncExternalStore(subscribe, () => items), news = useSyncExternalStore(subscribe, () => notices);
  return <>
    <div role="log" aria-label="Avisos" aria-live="polite" className="pointer-events-none fixed inset-x-4 top-[90px] z-50 flex flex-col items-center angosto:top-16 max-md:top-[calc(68px+env(safe-area-inset-top))]">{news.map((n) => <News key={n.id} n={n} />)}</div>
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex flex-col items-center max-md:bottom-[calc(var(--barra)+var(--asoma)+20px)]">{list.map((x) => <Done key={x.id} {...x} />)}</div>
  </>;
}
