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

export type From = { x?: number; y?: number; scale?: number };
/** Las curvas de todo el sistema. */
export const EASE = { out: 'cubic-bezier(.16,1,.3,1)', soft: 'cubic-bezier(.215,.61,.355,1)', in: 'cubic-bezier(.4,0,.9,.5)', spring: 'cubic-bezier(.34,1.3,.64,1)', pop: 'cubic-bezier(.34,1.7,.5,1)' };
const at = ({ x = 0, y = 0, scale = 1 }: From) => `translate(${x}px,${y}px) scale(${scale})`;
/**
 * Entra desde `from` hasta donde está. Lo mueve la placa de video: sigue parejo aunque la página esté ocupada, y no
 * lee ni escribe estilos, así que animar cien elementos no obliga a recalcular la página cien veces.
 */
export function glide(el: Element, from: From, o: { ms?: number; delay?: number; ease?: string; opaque?: boolean } = {}): Animation {
  return el.animate([{ offset: 0, ...(o.opaque ? {} : { opacity: 0 }), transform: at(from) }], { duration: o.ms ?? 500, delay: o.delay ?? 0, easing: o.ease ?? EASE.soft, fill: 'backwards' });
}
/** Se va hacia `to` y recién entonces llama a `done`. Con un reloj propio: en una pestaña de fondo las animaciones no avanzan. */
export function away(el: Element, to: From, done: () => void, ms = 170, opaque = false): void {
  for (const a of el.getAnimations()) if (!(a instanceof CSSTransition || a instanceof CSSAnimation)) a.cancel();
  const a = el.animate([{ offset: 1, ...(opaque ? {} : { opacity: 0 }), transform: at(to) }], { duration: ms, easing: EASE.in, fill: 'forwards' });
  setTimeout(() => { done(); requestAnimationFrame(() => a.cancel()); }, ms);
}

/** Entrada de `els` en cascada. Lo que está fuera de la pantalla no se anima: nadie lo ve y ocuparía la placa. */
function enter(els: Element[], from: From, stagger: number, delay = 0): Animation[] {
  // Todas las medidas juntas y antes de mover nada: la página se calcula una sola vez.
  const seen = els.filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > -40 && r.top < innerHeight + 40; });
  const step = Math.min(stagger, 0.45 / Math.max(1, seen.length - 1));
  return seen.map((el, i) => glide(el, from, { ms: 420, delay: (delay + i * step) * 1000 }));
}
const drop = (list: Animation[]) => { for (const a of list) a.cancel(); };

/**
 * Anima lo que aparece dentro de `ref` la primera vez que se lo ve, y nunca lo que ya estaba. `during`: solo en ese rato
 * después de montar o de cambiar `key`; sirve para listas virtualizadas, donde desplazarse también crea filas.
 * `inside`: mueve el contenido de cada elemento, para los que ya usan su transform.
 */
export function useAppear(ref: RefObject<HTMLElement | null>, o: { select?: string; from?: From; each?: number; during?: number; key?: unknown; inside?: boolean } = {}) {
  const seen = useRef(new WeakSet<Element>()), running = useRef<Animation[]>([]), since = useRef({ key: o.key, at: -1 });
  useLayoutEffect(() => {
    const now = performance.now();
    if (since.current.at < 0 || since.current.key !== o.key) since.current = { key: o.key, at: now };
    const fresh = [...(ref.current?.querySelectorAll(o.select ?? ':scope > *') ?? [])].filter((el) => !seen.current.has(el));
    if (!fresh.length) return;
    for (const el of fresh) seen.current.add(el);
    if (reduced() || now - since.current.at > (o.during ?? Infinity)) return;
    running.current = running.current.filter((a) => a.playState !== 'finished');
    const from = o.from ?? { y: 14 }, each = o.each ?? 0.045;
    if (o.inside) fresh.slice(0, 24).forEach((el, i) => { running.current.push(...enter([...el.children], from, 0.012, i * each)); });
    else running.current.push(...enter(fresh, from, each));
  });
  useLayoutEffect(() => () => { drop(running.current); running.current = []; seen.current = new WeakSet(); since.current.at = -1; }, []);
}

/** Cada vez que cambia `key`: lo marcado con `data-a` entra en cascada y las barras con `data-grow` se llenan. */
export function useCascade(ref: RefObject<HTMLElement | null>, key: unknown, from: From = { y: 12 }) {
  useLayoutEffect(() => {
    if (!ref.current || reduced()) return;
    const running = enter([...ref.current.querySelectorAll('[data-a]')], from, 0.05);
    for (const bar of ref.current.querySelectorAll<HTMLElement>('[data-grow]')) { bar.style.transformOrigin = '0 50%'; running.push(bar.animate([{ offset: 0, transform: 'scaleX(0)' }], { duration: 900, delay: 200, easing: EASE.out, fill: 'backwards' })); }
    return () => drop(running);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Llegada de la pantalla del mapa: cada pieza entra desde su borde (`data-in`), una detrás de otra. */
const SIDES: Record<string, From> = { left: { x: -36 }, right: { x: 44 }, up: { y: 44 }, down: { y: -36 }, zoom: { scale: 0.8 } };
export function useIntro(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    if (!ref.current || reduced()) return;
    const all = [...ref.current.querySelectorAll<HTMLElement>('[data-in]')].map((el, i) => glide(el, SIDES[el.dataset['in']!]!, { ms: 800, delay: 60 + i * 60, ease: EASE.out }));
    // Recién ingresado, las piezas esperan a que se vaya el velo.
    if (!entering()) return () => drop(all);
    for (const a of all) a.pause();
    const forget = afterEntry(() => { for (const a of all) a.play(); });
    return () => { forget(); drop(all); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Mientras se cambia de pantalla no hay despedidas sueltas: se va todo junto. */
let turning = false;
/** Despide la pantalla anterior y avisa cuándo poner la nueva. Devuelve cómo arrepentirse. */
export function turnPage(screen: HTMLElement | null, ready: Promise<unknown>, done: () => void): () => void {
  let on = true; turning = true;
  const out = screen && !reduced() ? screen.animate([{ offset: 1, opacity: 0 }], { duration: OUT_MS, easing: 'ease-out', fill: 'forwards' }) : null;
  if (screen) screen.style.pointerEvents = 'none';
  void Promise.all([ready.catch(() => {}), new Promise((r) => { setTimeout(r, out ? OUT_MS : 0); })]).then(() => { if (on) done(); });
  return () => { on = false; turning = false; out?.cancel(); if (screen) screen.style.pointerEvents = ''; };
}
const OUT_MS = 110;

/** Lo que se cierra no se esfuma: una copia quieta se retira mientras el original ya no está. */
export function farewell(el: HTMLElement, to: From, origin = '50% 50%', ms = 170): void {
  // Si se va entero algo que lo contiene, ya sale en esa copia.
  if (turning || reduced() || !el.isConnected || el.parentElement?.closest('[data-ido]')) return;
  el.dataset['ido'] = '';
  const r = el.getBoundingClientRect();
  if (!r.width || r.top > innerHeight || r.bottom < 0) return;
  const copy = el.cloneNode(true) as HTMLElement, host = el.closest('dialog, .glass:not(.panel)') ?? document.body, faded = getComputedStyle(el).opacity;
  delete copy.dataset['ido']; copy.setAttribute('aria-hidden', 'true'); copy.inert = true; copy.removeAttribute('popover');
  for (const e of [copy, ...copy.querySelectorAll('[id],[name],[data-a],[data-field]')]) for (const k of ['id', 'name', 'data-a', 'data-field']) e.removeAttribute(k);
  Object.assign(copy.style, { position: 'fixed', inset: 'auto', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, maxHeight: 'none', maxWidth: 'none', margin: '0', zIndex: '45', pointerEvents: 'none', transformOrigin: origin });
  // Lo que un clon no trae: hasta dónde estaba desplazado y lo dibujado.
  const scrolled = [el, ...el.querySelectorAll('.overflow-y-auto')], drawn = el.querySelectorAll('canvas'), tops = scrolled.map((e) => e.scrollTop);
  host.append(copy);
  [copy, ...copy.querySelectorAll('.overflow-y-auto')].forEach((e, i) => { if (tops[i]) e.scrollTop = tops[i]; });
  copy.querySelectorAll('canvas').forEach((c, i) => { const from = drawn[i]; if (from?.width) c.getContext('2d')?.drawImage(from, 0, 0); });
  copy.animate([{ opacity: faded, transform: 'none' }, { opacity: 0, transform: at(to) }], { duration: ms, easing: EASE.in, fill: 'forwards' });
  setTimeout(() => copy.remove(), ms);
}

/** Al desmontarse, lo que ocupaba `ref` se desvanece mientras entra lo que lo reemplaza. */
export function useLeave(ref: RefObject<HTMLElement | null>, to: From = {}, ms = 130) {
  useLayoutEffect(() => { const el = ref.current, since = performance.now(); return () => { if (el && performance.now() - since > 150) farewell(el, to, '50% 50%', ms); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
export function Leave(p: HTMLAttributes<HTMLDivElement>) { const ref = useRef<HTMLDivElement>(null); useLeave(ref); return <div ref={ref} {...p} />; }

/** Un bloque que entra al montarse y se retira por el mismo camino. `quiet`: se va sin despedida, porque otro ocupa su lugar. */
export function Appear({ as: Tag = 'div', from = { y: -8, scale: 0.97 }, origin = '50% 0', quiet = false, ...p }: { as?: 'div' | 'section' | 'span'; from?: From; origin?: string; quiet?: boolean } & HTMLAttributes<HTMLElement>) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current, since = performance.now();
    if (!el || reduced()) return;
    el.style.transformOrigin = origin;
    const a = glide(el, from, { ms: 450, ease: EASE.out });
    a.onfinish = () => { el.style.transformOrigin = ''; };
    return () => { if (!quiet && performance.now() - since > 150) farewell(el, { x: (from.x ?? 0) * 0.5, y: (from.y ?? 0) * 0.5, scale: 1 - (1 - (from.scale ?? 1)) * 0.6 }, origin); a.cancel(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <Tag ref={ref} {...p} />;
}

/** Lleva una marca hasta `to`. Se ubica de una y la placa hace el recorrido, aunque la pantalla nueva se esté armando. */
export function slide(el: HTMLElement, to: { x: number; width: number; y?: number; height?: number } | null, animate: boolean): void {
  if (!to) { el.style.visibility = 'hidden'; return; }
  const from = el.getBoundingClientRect(), shown = el.style.visibility === 'visible';
  for (const a of el.getAnimations()) a.cancel();
  const base = `translate(${to.x}px,${to.y ?? 0}px)`;
  Object.assign(el.style, { visibility: 'visible', transformOrigin: '0 0', transform: base, width: `${to.width}px`, ...(to.height === undefined ? {} : { height: `${to.height}px` }) });
  if (!animate || !shown || reduced() || !from.width) return;
  const now = el.getBoundingClientRect();
  if (!now.width || (Math.abs(now.left - from.left) < 0.5 && Math.abs(now.top - from.top) < 0.5 && Math.abs(now.width - from.width) < 0.5)) return;
  el.animate([{ transform: `translate(${to.x + from.left - now.left}px,${(to.y ?? 0) + from.top - now.top}px) scale(${from.width / now.width},${from.height / now.height})` }, { transform: base }], { duration: 420, easing: EASE.spring });
}
/** Marca que se desliza hasta la opción elegida (`aria-pressed` o la página actual). `line`: solo a lo ancho, para un subrayado. */
export function useMarker(box: RefObject<HTMLElement | null>, mark: RefObject<HTMLElement | null>, value: unknown, line = false) {
  useLayoutEffect(() => {
    const move = (animate: boolean) => {
      const on = box.current?.querySelector<HTMLElement>('[aria-pressed="true"],[aria-current="page"]');
      if (mark.current) slide(mark.current, on ? { x: on.offsetLeft, width: on.offsetWidth, ...(line ? {} : { y: on.offsetTop, height: on.offsetHeight }) } : null, animate);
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
    onPointerDown: (e: PointerEvent<HTMLElement>) => { if (busy || !matchMedia('(max-width: 767px)').matches || (e.target as Element).closest('button')) return; from.current = e.clientY; box.current?.getAnimations().forEach((a) => a.cancel()); e.currentTarget.setPointerCapture(e.pointerId); },
    onPointerMove: (e: PointerEvent<HTMLElement>) => { if (from.current !== null) gsap.set(box.current, { y: Math.max(0, e.clientY - from.current) }); },
    onPointerUp: (e: PointerEvent<HTMLElement>) => { if (from.current === null) return; const far = e.clientY - from.current > 90; from.current = null; if (far) close(); else gsap.to(box.current, { y: 0, duration: 0.3, ease: 'power3.out', clearProps: 'transform' }); },
    onPointerCancel: () => { if (from.current === null) return; from.current = null; gsap.to(box.current, { y: 0, duration: 0.3, clearProps: 'transform' }); },
  };
}
