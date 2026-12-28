import { useEffect, useRef } from 'react';
import { gsap, reduced } from './motion.tsx';

/** Dónde va la etiqueta: arriba y centrada, sin salirse de la pantalla; si no hay lugar, abajo. `arrow`: de la punta al borde izquierdo. */
export function place(t: { left: number; top: number; width: number; height: number }, w: number, h: number, screenW: number) {
  const mid = t.left + t.width / 2, x = Math.round(Math.min(Math.max(mid - w / 2, 8), Math.max(8, screenW - w - 8))), below = t.top - h - 10 < 8;
  return { x, y: Math.round(below ? t.top + t.height + 10 : t.top - h - 10), below, arrow: Math.min(Math.max(mid - x, 12), w - 12) };
}

/**
 * Etiqueta animada de todo lo que tenga `data-tip`. Es una sola: entre botones vecinos se desliza en vez de apagarse y prenderse.
 * Repite el `aria-label` del botón, así que no se anuncia. Con el dedo no sale.
 */
export function Tips() {
  const box = useRef<HTMLDivElement>(null), text = useRef<HTMLSpanElement>(null), arrow = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = box.current!, still = reduced();
    let on: HTMLElement | null = null, wait: ReturnType<typeof setTimeout> | undefined, shown = false;
    const hide = () => {
      clearTimeout(wait); on = null;
      if (!shown) return;
      shown = false;
      gsap.to(el, { autoAlpha: 0, scale: still ? 1 : 0.9, duration: still ? 0 : 0.14, ease: 'power2.in', overwrite: true });
    };
    const show = (t: HTMLElement) => {
      if (!t.isConnected || !t.dataset['tip']) { hide(); return; }
      text.current!.textContent = t.dataset['tip'];
      const p = place(t.getBoundingClientRect(), el.offsetWidth, el.offsetHeight, innerWidth), glide = shown && !still, origin = `${p.arrow}px ${p.below ? '0%' : '100%'}`;
      arrow.current!.style.top = p.below ? '-4px' : 'auto'; arrow.current!.style.bottom = p.below ? 'auto' : '-4px';
      shown = true;
      if (glide) {
        gsap.to(el, { x: p.x, y: p.y, autoAlpha: 1, scale: 1, transformOrigin: origin, duration: 0.32, ease: 'power3.out', overwrite: true });
        gsap.to(arrow.current, { x: p.arrow - 4, duration: 0.32, ease: 'power3.out', overwrite: true });
        gsap.fromTo(text.current, { opacity: 0.2 }, { opacity: 1, duration: 0.24, overwrite: true });
        return;
      }
      gsap.set(arrow.current, { x: p.arrow - 4, overwrite: true });
      gsap.set(el, { x: p.x, transformOrigin: origin, overwrite: true });
      if (still) gsap.set(el, { y: p.y, scale: 1, autoAlpha: 1 });
      else gsap.fromTo(el, { y: p.y + (p.below ? -8 : 8), scale: 0.8, autoAlpha: 0 }, { y: p.y, scale: 1, autoAlpha: 1, duration: 0.42, ease: 'back.out(2)' });
    };
    const to = (node: EventTarget | null, now: boolean) => {
      const t = node instanceof Element ? node.closest<HTMLElement>('[data-tip]') : null;
      if (t === on) return;
      clearTimeout(wait);
      if (!t) { if (shown) wait = setTimeout(hide, 90); on = null; return; }
      on = t;
      if (now || shown) show(t); else wait = setTimeout(() => show(t), 160);
    };
    const over = (e: PointerEvent) => { if (e.pointerType !== 'touch') to(e.target, false); };
    const focus = (e: FocusEvent) => { if (e.target instanceof Element && e.target.matches(':focus-visible')) to(e.target, true); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); };
    document.addEventListener('pointerover', over); document.documentElement.addEventListener('pointerleave', hide); document.addEventListener('pointerdown', hide);
    document.addEventListener('focusin', focus); document.addEventListener('focusout', hide); document.addEventListener('scroll', hide, true); document.addEventListener('keydown', key);
    return () => {
      clearTimeout(wait); gsap.killTweensOf([el, arrow.current, text.current]);
      document.removeEventListener('pointerover', over); document.documentElement.removeEventListener('pointerleave', hide); document.removeEventListener('pointerdown', hide);
      document.removeEventListener('focusin', focus); document.removeEventListener('focusout', hide); document.removeEventListener('scroll', hide, true); document.removeEventListener('keydown', key);
    };
  }, []);
  return (
    <div ref={box} aria-hidden className="pointer-events-none invisible fixed left-0 top-0 z-[60] w-max max-w-64 rounded-xl bg-brand-900 px-3 py-1.5 text-meta font-semibold text-white shadow-e3">
      <i ref={arrow} className="absolute left-0 h-2 w-2 rotate-45 rounded-[2px] bg-brand-900" /><span ref={text} className="relative block truncate" />
    </div>
  );
}
