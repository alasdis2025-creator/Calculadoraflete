import { useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Check, X } from 'lucide-react';
import { cx } from './kit.tsx';
import { useAppear } from './motion.tsx';

let items: { id: number; text: string }[] = [], next = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export function toast(text: string) {
  const id = next++;
  items = [...items, { id, text }];
  emit();
  setTimeout(() => { items = items.filter((t) => t.id !== id); emit(); }, 5_000);
}

/** Aviso de algo que pasó en la flota: sale arriba y al tocarlo lleva al lugar. */
export interface Notice { id: string; icon: ReactNode; title: string; text: string; urgent?: boolean; /** No se va sola. */ stay?: boolean; onClose?: () => void; go: () => void }
let notices: Notice[] = [];
export const dismiss = (id: string) => { if (!notices.some((n) => n.id === id)) return; notices = notices.filter((n) => n.id !== id); emit(); };
/** Los urgentes esperan a que alguien los toque. Del resto quedan los tres últimos. */
export function notify(n: Notice) {
  const all = [...notices.filter((x) => x.id !== n.id), n], calm = all.filter((x) => !x.urgent && !x.stay).slice(-3);
  notices = all.filter((x) => x.urgent || x.stay || calm.includes(x));
  emit();
  if (!n.urgent && !n.stay) setTimeout(() => dismiss(n.id), 7_000);
}
export const clearNotices = () => { if (notices.length) { notices = []; emit(); } };

export function Toasts() {
  const list = useSyncExternalStore(subscribe, () => items), news = useSyncExternalStore(subscribe, () => notices), box = useRef<HTMLDivElement>(null), top = useRef<HTMLDivElement>(null);
  useAppear(box, { from: { y: 28, scale: 0.92 } });
  useAppear(top, { from: { y: -28, scale: 0.94 } });
  return <>
    <div ref={top} role="log" aria-label="Avisos" aria-live="polite" className="pointer-events-none fixed inset-x-4 top-[84px] z-50 flex flex-col items-center gap-2 angosto:top-[72px]">
      {news.map((n) => (
        <div key={n.id} className={cx('pointer-events-auto flex w-full max-w-[360px] items-center rounded-2xl text-white shadow-e3', n.urgent ? 'bg-red-600' : 'bg-brand-900')}>
          <button type="button" onClick={() => { dismiss(n.id); n.go(); }} className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl py-2.5 pl-3 text-left"><span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/15">{n.icon}</span><span className="min-w-0"><b className="block truncate text-body font-semibold">{n.title}</b><span className="block truncate text-meta text-white/80">{n.text}</span></span></button>
          <button type="button" aria-label="Cerrar aviso" onClick={() => { dismiss(n.id); n.onClose?.(); }} className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-white/70 hover:text-white"><X size={16} aria-hidden /></button>
        </div>
      ))}
    </div>
    <div ref={box} role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex flex-col items-center gap-2">{list.map((t) => <div key={t.id} className="flex items-center gap-2 rounded-xl bg-brand-900 px-4 py-2.5 text-body font-semibold text-white shadow-e3"><Check size={16} aria-hidden />{t.text}</div>)}</div>
  </>;
}
