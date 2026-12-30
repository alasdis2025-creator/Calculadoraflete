import { useLayoutEffect, useRef, type HTMLAttributes, type PointerEvent, type RefObject } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { afterEntry, entering } from './entry.ts';

gsap.registerPlugin(useGSAP);
gsap.defaults({ ease: 'power3.out', duration: 0.4 });
export { gsap, useGSAP };

const mq = typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
export const reduced = () => !!mq?.matches;
/** Lo deja a la vista moviendo solo su lista: dos scrollIntoView suaves a la vez se cancelan entre sí. */
export function reveal(el: Element | null | undefined, center = false): void {
  let box = el?.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  if (!el || !box) return;
  const r = el.getBoundingClientRect(), b = box.getBoundingClientRect(), above = r.top - b.top, below = r.bottom - b.bottom;
  const by = center ? (above + below) / 2 : above < 0 ? above - 8 : below > 0 ? below + 8 : 0;
  if (by) box.scrollBy({ top: by, behavior: reduced() ? 'auto' : 'smooth' });
}

const CLEAR = 'opacity,transform,transition';
type From = { x?: number; y?: number; scale?: number };
/** Entrada de lo que haya en `els`, en cascada. Solo opacidad y transform: no obliga a recalcular la página. */
function enter(els: Element[], from: From, stagger: number, delay = 0): gsap.core.Tween {
  // Una transición CSS del propio elemento pelearía con el movimiento.
  gsap.set(els, { transition: 'none' });
  return gsap.from(els, { ...from, opacity: 0, duration: 0.5, delay, stagger: { each: stagger, amount: Math.min(0.45, stagger * els.length) }, clearProps: CLEAR });
}

/**
 * Anima lo que aparece dentro de `ref` la primera vez que se lo ve, y nunca lo que ya estaba. `during`: solo en ese rato
 * después de montar o de cambiar `key`; sirve para listas virtualizadas, donde desplazarse también crea filas.
 * `inside`: mueve el contenido de cada elemento, para los que ya usan su transform.
 */
export function useAppear(ref: RefObject<HTMLElement | null>, o: { select?: string; from?: From; each?: number; during?: number; key?: unknown; inside?: boolean } = {}) {
  const seen = useRef(new WeakSet<Element>()), tweens = useRef<gsap.core.Tween[]>([]), since = useRef({ key: o.key, at: -1 });
  useLayoutEffect(() => {
    const now = performance.now();
    if (since.current.at < 0 || since.current.key !== o.key) since.current = { key: o.key, at: now };
    const fresh = [...(ref.current?.querySelectorAll(o.select ?? ':scope > *') ?? [])].filter((el) => !seen.current.has(el));
    if (!fresh.length) return;
    for (const el of fresh) seen.current.add(el);
    if (reduced() || now - since.current.at > (o.during ?? Infinity)) return;
    tweens.current = tweens.current.filter((t) => t.isActive());
    const from = o.from ?? { y: 14 }, each = o.each ?? 0.045;
    if (o.inside) fresh.slice(0, 24).forEach((el, i) => { if (el.children.length) tweens.current.push(enter([...el.children], from, 0.012, i * each)); });
    else tweens.current.push(enter(fresh, from, each));
  });
  useLayoutEffect(() => () => { for (const t of tweens.current) t.revert(); tweens.current = []; seen.current = new WeakSet(); since.current.at = -1; }, []);
}

/** Cada vez que cambia `key`: lo marcado con `data-a` entra en cascada y las barras con `data-grow` se llenan. */
export function useCascade(ref: RefObject<HTMLElement | null>, key: unknown, from: From = { y: 12 }) {
  useGSAP(() => {
    if (!ref.current || reduced()) return;
    const [items, bars] = [[...ref.current.querySelectorAll('[data-a]')], ref.current.querySelectorAll('[data-grow]')];
    if (items.length) enter(items, from, 0.05);
    if (bars.length) gsap.from(bars, { scaleX: 0, transformOrigin: '0 50%', duration: 0.9, delay: 0.2, ease: 'expo.out', clearProps: 'transform' });
  }, { dependencies: [key], revertOnUpdate: true });
}

/** Llegada de la pantalla del mapa: cada pieza entra desde su borde (`data-in`), una detrás de otra. */
const SIDES: Record<string, From> = { left: { x: -36 }, right: { x: 44 }, up: { y: 44 }, down: { y: -36 }, zoom: { scale: 0.8 } };
export function useIntro(ref: RefObject<HTMLElement | null>) {
  useGSAP(() => {
    if (!ref.current || reduced()) return;
    // Recién ingresado, las piezas esperan a que se vaya el velo.
    const all = gsap.timeline({ paused: entering() });
    [...ref.current.querySelectorAll<HTMLElement>('[data-in]')].forEach((el, i) => { all.from(el, { ...SIDES[el.dataset['in']!], autoAlpha: 0, duration: 0.8, ease: 'expo.out', clearProps: 'opacity,visibility,transform' }, 0.1 + i * 0.07); });
    if (all.paused()) return afterEntry(() => { all.play(); });
  }, []);
}

/** Un bloque que entra al montarse. */
export function Appear({ as: Tag = 'div', from = { y: -8, scale: 0.97 }, origin = '50% 0', ...p }: { as?: 'div' | 'section' | 'span'; from?: From; origin?: string } & HTMLAttributes<HTMLElement>) {
  const ref = useRef<HTMLDivElement>(null);
  useGSAP(() => { if (ref.current && !reduced()) gsap.from(ref.current, { ...from, opacity: 0, transformOrigin: origin, duration: 0.45, ease: 'expo.out', clearProps: 'opacity,transform,transformOrigin' }); }, []);
  return <Tag ref={ref} {...p} />;
}

/** Marca que se desliza hasta la opción elegida (`aria-pressed` o la página actual). `line`: solo a lo ancho, para un subrayado. */
export function useMarker(box: RefObject<HTMLElement | null>, mark: RefObject<HTMLElement | null>, value: unknown, line = false) {
  const placed = useRef(false);
  useLayoutEffect(() => {
    const move = (animate: boolean) => {
      const on = box.current?.querySelector<HTMLElement>('[aria-pressed="true"],[aria-current="page"]');
      if (!mark.current) return;
      if (!on) { gsap.set(mark.current, { autoAlpha: 0 }); return; }
      const to = { x: on.offsetLeft, width: on.offsetWidth, ...(line ? {} : { y: on.offsetTop, height: on.offsetHeight }), autoAlpha: 1, overwrite: true };
      if (animate && placed.current && !reduced()) gsap.to(mark.current, { ...to, duration: 0.45, ease: 'back.out(1.2)' }); else gsap.set(mark.current, to);
      placed.current = true;
    };
    move(true);
    // Observar ya avisa una vez: ese primer aviso no tiene que cortar el deslizamiento. Sin medidas todavía (un diálogo por abrirse), sí hace falta.
    let first = !!box.current?.offsetWidth;
    const ro = new ResizeObserver(() => { if (first) first = false; else move(false); });
    // El ancho de cada opción cambia con su cantidad.
    if (box.current) for (const el of [box.current, ...box.current.querySelectorAll('button')]) ro.observe(el);
    return () => ro.disconnect();
  }, [value, box, mark, line]);
}

/** Cifra que pasa del valor anterior al nuevo. La primera vez aparece directa, salvo con `intro`: ahí cuenta desde cero. */
export function Num({ value, format, className, intro }: { intro?: boolean; value: number | null | undefined; format: (v: number | null | undefined) => string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null), prev = useRef<number | null>(null), tween = useRef<gsap.core.Tween | null>(null);
  useGSAP(() => {
    const el = ref.current;
    if (!el) return;
    const from = prev.current ?? (intro ? 0 : null), to = value ?? null;
    tween.current?.kill();
    if (from === null || to === null || from === to || reduced()) { prev.current = to; el.textContent = format(to); return; }
    const o = { v: from };
    el.textContent = format(from);
    tween.current = gsap.to(o, { v: to, duration: prev.current === null || from === 0 ? 1.1 : 0.6, ease: 'power3.out', onUpdate: () => { el.textContent = format(Math.round(o.v)); }, onComplete: () => { el.textContent = format(to); } });
    prev.current = to;
  }, { dependencies: [value, format] });
  return <span ref={ref} className={`tabular-nums ${className ?? ''}`} />;
}

/** Una hoja que sube desde abajo se cierra arrastrando su encabezado. Solo en pantallas de teléfono. */
export function usePull(box: RefObject<HTMLElement | null>, close: () => void, busy = false) {
  const from = useRef<number | null>(null);
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => { if (busy || !matchMedia('(max-width: 767px)').matches || (e.target as Element).closest('button')) return; from.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); },
    onPointerMove: (e: PointerEvent<HTMLElement>) => { if (from.current !== null) gsap.set(box.current, { y: Math.max(0, e.clientY - from.current) }); },
    onPointerUp: (e: PointerEvent<HTMLElement>) => { if (from.current === null) return; const far = e.clientY - from.current > 90; from.current = null; if (far) close(); else gsap.to(box.current, { y: 0, duration: 0.3, ease: 'power3.out', clearProps: 'transform' }); },
    onPointerCancel: () => { if (from.current === null) return; from.current = null; gsap.to(box.current, { y: 0, duration: 0.3, clearProps: 'transform' }); },
  };
}
