// Las piezas de la app del conductor, en la web del teléfono: mismas medidas, colores y movimientos.
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { LoaderCircle, X, type LucideIcon } from 'lucide-react';
import type { TruckSize } from '../lib/types.ts';
import { cx } from './kit.tsx';
import { Appear, reduced } from './motion.tsx';
import { tap } from './phone.ts';

export function Round({ label, icon: Icon, size = 52, dot, quiet, onClick }: { label: string; icon: LucideIcon; size?: number; dot?: boolean | undefined; /** Sobre una tarjeta: sin sombra. */ quiet?: boolean; onClick: () => void }) {
  return <button type="button" aria-label={label} title={label} onClick={() => { tap(); onClick(); }} style={{ width: size, height: size }} className={cx('m-toque relative grid shrink-0 place-items-center rounded-full text-(--m-link)', quiet ? 'bg-(--m-tint)' : 'bg-(--m-card) shadow-(--m-sombra)')}><Icon size={Math.round(size * 0.42)} strokeWidth={2} aria-hidden />{dot && <i aria-hidden className="absolute right-0.5 top-0.5 h-3 w-3 rounded-full bg-(--m-danger) ring-2 ring-(--m-card)" />}</button>;
}
export type ChipTone = 'ok' | 'warn' | 'bad';
const INK: Record<ChipTone, string> = { ok: 'text-(--m-link)', warn: 'text-(--m-warn)', bad: 'text-(--m-bad)' };
export function Chip({ icon: Icon, tone = 'ok', spin, onClick, children }: { icon: LucideIcon; tone?: ChipTone; spin?: boolean | undefined; onClick?: (() => void) | undefined; children: ReactNode }) {
  const body = <><Icon size={17} aria-hidden className={cx('shrink-0', spin && 'animate-spin')} /><span className="truncate">{children}</span></>, face = cx('flex h-[38px] max-w-full items-center gap-[7px] rounded-full bg-(--m-card) px-[13px] text-sm font-semibold shadow-(--m-sombra)', INK[tone]);
  return <Appear from={{ scale: 0.7 }} origin="50% 50%" className="max-w-full">{onClick ? <button type="button" className={cx('m-toque', face)} onClick={() => { tap(); onClick(); }}>{body}</button> : <span role="status" className={face}>{body}</span>}</Appear>;
}
const KINDS = { primary: 'bg-linear-to-b from-(--m-glow) to-(--m-primary) text-white enabled:shadow-[0_8px_18px_rgba(13,91,131,.26)]', danger: 'bg-linear-to-b from-(--m-danger-glow) to-(--m-danger) text-white enabled:shadow-[0_8px_18px_rgba(180,35,24,.26)]', plain: 'bg-(--m-tint) text-(--m-link)' };
export function Big({ kind = 'primary', icon: Icon, busy, disabled, onClick, children, className }: { kind?: keyof typeof KINDS; icon?: LucideIcon | undefined; busy?: boolean | undefined; disabled?: boolean | undefined; onClick: () => void; children: ReactNode; className?: string }) {
  return <button type="button" disabled={disabled || busy} aria-busy={busy || undefined} onClick={() => { tap(); onClick(); }} className={cx('m-toque flex min-h-[58px] w-full items-center justify-center gap-2.5 rounded-[22px] px-5 text-[17px] font-semibold transition-opacity', KINDS[kind], disabled && !busy && 'opacity-45', className)}>{busy ? <LoaderCircle size={21} aria-hidden className="animate-spin" /> : Icon && <Icon size={21} aria-hidden />}{children}</button>;
}
/** Botón con su nombre abajo. */
export const Act = ({ icon: Icon, label, ...go }: { icon: LucideIcon; label: string } & ({ onClick: () => void; href?: undefined } | { href: string; onClick?: undefined })) => {
  const body = <><span aria-hidden className="grid h-[52px] w-[52px] place-items-center rounded-[18px] bg-(--m-tint) text-(--m-link)"><Icon size={23} /></span><span className="text-[13px] font-medium text-(--m-soft)">{label}</span></>, face = 'm-toque flex min-w-[68px] flex-1 flex-col items-center gap-1.5';
  return go.href !== undefined ? <a href={go.href} target="_blank" rel="noreferrer" className={face} onClick={tap}>{body}</a> : <button type="button" className={face} onClick={() => { tap(); go.onClick!(); }}>{body}</button>;
};
/** Pantalla que sube y tapa el mapa. */
export function Panel({ title, onClose, head, children, fill }: { title: string; onClose: () => void; /** Queda fijo arriba. */ head?: ReactNode; /** Lo de adentro se desplaza solo. */ fill?: boolean; children: ReactNode }) {
  const box = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => { const was = document.activeElement as HTMLElement | null; box.current?.querySelector<HTMLElement>('[data-titulo]')?.focus({ preventScroll: true }); return () => { if (was?.isConnected) was.focus({ preventScroll: true }); }; }, []);
  return (
    <Appear as="section" from={{ y: 90 }} role="dialog" aria-modal="true" aria-label={title} className="absolute inset-x-0 bottom-(--barra) top-0 z-50 flex flex-col bg-(--m-bg) pt-[env(safe-area-inset-top)]">
      <div ref={(e) => { box.current = e; }} className="flex min-h-0 flex-1 flex-col" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
        <header className="flex min-h-[72px] shrink-0 items-center justify-between gap-3 px-4"><h2 data-titulo tabIndex={-1} className="min-w-0 truncate text-[26px] font-light leading-tight text-(--m-text) outline-none">{title}</h2><Round label="Cerrar" icon={X} size={48} onClick={onClose} /></header>
        {head && <div className="shrink-0 px-4 pb-3">{head}</div>}
        <div className={cx('min-h-0 flex-1 px-4 pb-6', fill ? 'flex flex-col' : 'overflow-y-auto overscroll-contain')}>{children}</div>
      </div>
    </Appear>
  );
}
export const PanelCard = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cx('rounded-[24px] bg-(--m-card) px-4 py-1.5 shadow-(--m-sombra)', className)}>{children}</div>;

export const TruckArt = ({ size, className }: { size: TruckSize; className?: string }) => <img src={`/camiones/${size.toLowerCase()}.png`} alt="" width={456} height={228} draggable={false} className={cx('aspect-[2/1] object-contain', className)} />;
/** El camión sobre la calle. En marcha, las líneas pasan por debajo y la carrocería se mece. */
export const TruckScene = ({ size, moving }: { size: TruckSize; moving: boolean }) => <div aria-hidden className={cx('m-calle w-[128px]', moving && 'm-anda')}><TruckArt size={size} className="w-full" /></div>;

/** La hoja del mapa: siempre del alto de lo que lleva. Avisa su alto para que el mapa deje el lugar. */
export function Card({ label, id, onHeight, onSwipe, hidden, children }: { label: string; /** Cambia cuando cambia de tema: lo de adentro entra de nuevo. */ id: string; onHeight: (px: number) => void; /** true: hacia arriba. */ onSwipe?: ((up: boolean) => void) | undefined; hidden?: boolean; children: ReactNode }) {
  const box = useRef<HTMLElement>(null), tall = useRef(0), told = useRef(onHeight), y = useRef<number | null>(null), slid = useRef(false);
  told.current = onHeight;
  useLayoutEffect(() => {
    const el = box.current!, measure = () => {
      const h = el.offsetHeight, was = tall.current;
      if (h === was) return;
      tall.current = h; told.current(h); document.documentElement.style.setProperty('--asoma', `${h}px`);
      // El borde de arriba va a su nuevo lugar en vez de saltar.
      if (was && !reduced()) el.animate([{ transform: `translate3d(0,${h - was}px,0)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.22,1,.36,1)' });
    }, ro = new ResizeObserver(measure);
    measure(); ro.observe(el);
    return () => { ro.disconnect(); document.documentElement.style.removeProperty('--asoma'); };
  }, []);
  return (
    <section ref={box} data-in="up" aria-label={label} inert={hidden} className={cx('m-hoja absolute inset-x-0 bottom-(--barra) z-20 rounded-t-[28px] bg-(--m-card) px-[18px] pb-9 pt-[18px] transition-opacity duration-200', hidden && 'opacity-0')}>
      {onSwipe && <button type="button" aria-label="Más o menos datos" className="absolute left-1/2 top-0 z-10 grid h-6 w-24 -translate-x-1/2 touch-none place-items-center"
        onPointerDown={(e) => { y.current = e.clientY; slid.current = false; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { if (y.current === null || Math.abs(e.clientY - y.current) < 24) return; slid.current = true; onSwipe(e.clientY < y.current); y.current = null; }}
        onPointerUp={() => { y.current = null; }} onPointerCancel={() => { y.current = null; }}
        onClick={() => { if (slid.current) { slid.current = false; return; } tap(); onSwipe(box.current?.dataset['plegada'] === ''); }}><i aria-hidden className="h-[5px] w-11 rounded-full bg-(--m-line)" /></button>}
      <div key={id} className="m-entra flex flex-col gap-3.5">{children}</div>
    </section>
  );
}
