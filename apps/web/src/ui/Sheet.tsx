import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { cx } from './kit.tsx';
import { reduced } from './motion.tsx';

/** Lo que asoma cerrada. El mismo valor está en index.css (`--asoma`). */
const PEEK = 76;
/** Hoja al pie del mapa: asoma `peek` y se abre tocándola o arrastrándola. Se mueve solo con transform, así no frena el mapa. */
export function Sheet({ open, away = false, onOpen, peek, label, children }: { open: boolean; /** Fuera de la pantalla. */ away?: boolean; onOpen: (v: boolean) => void; peek: ReactNode; label: string; children: ReactNode }) {
  const box = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null), drag = useRef<{ y: number; base: number; last: number; at: number; speed: number } | null>(null), moved = useRef(false);
  // Si cambia lo de adentro, el borde de arriba va a su nuevo lugar en vez de saltar.
  const tall = useRef(0);
  useLayoutEffect(() => {
    const el = box.current!, h = el.offsetHeight, from = h - tall.current, was = tall.current;
    tall.current = h;
    if (was && from && open && !drag.current && !reduced()) el.animate([{ transform: `translate3d(0,${from}px,0)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.22,1,.36,1)' });
  });
  const travel = () => box.current!.offsetHeight - PEEK;
  const move = (e: PointerEvent) => {
    const d = drag.current, el = box.current;
    if (!d || !el) return;
    const dy = e.clientY - d.y;
    if (!moved.current) { if (Math.abs(dy) < 7) return; moved.current = true; el.style.transition = 'none'; }
    const now = performance.now();
    if (now > d.at) d.speed = 0.6 * d.speed + 0.4 * ((e.clientY - d.last) / (now - d.at));
    d.last = e.clientY; d.at = now;
    // Pasado el tope, resiste.
    const y = d.base + dy;
    el.style.transform = `translate3d(0,${Math.min(travel(), y < 0 ? y * 0.18 : y)}px,0)`;
  };
  // En la ventana: un tirón rápido sale de la manija antes del primer aviso.
  const release = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => release.current?.(), []);
  const start = (e: ReactPointerEvent) => {
    if (e.button || !e.isPrimary) return;
    release.current?.(); moved.current = false;
    drag.current = { y: e.clientY, base: open ? 0 : travel(), last: e.clientY, at: performance.now(), speed: 0 };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
    release.current = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); release.current = null; };
  };
  const end = () => {
    release.current?.();
    const d = drag.current, el = box.current;
    drag.current = null;
    if (!d || !el || !moved.current) return;
    const at = d.base + d.last - d.y, next = Math.abs(d.speed) > 0.35 ? d.speed < 0 : at < travel() / 2;
    el.style.transition = ''; el.style.transform = '';
    // El toque que sigue a soltar llega antes que esto.
    setTimeout(() => { moved.current = false; });
    onOpen(next);
  };
  return (
    <section ref={box} aria-label={label} inert={away} className={cx('hoja-mapa absolute inset-x-0 z-20 flex flex-col', open && 'hoja-abierta', away && 'hoja-ida')}>
      <div className="hoja-asa relative shrink-0 touch-none select-none" onPointerDown={start}
        // Soltar después de arrastrar no cuenta como toque.
        onClickCapture={(e) => { if (moved.current) { e.stopPropagation(); e.preventDefault(); moved.current = false; } }}>{peek}</div>
      <div ref={body} inert={!open} className={cx('flex min-h-0 flex-1 flex-col overscroll-contain px-4 pb-6', open ? 'overflow-y-auto' : 'overflow-hidden')}>{children}</div>
    </section>
  );
}
