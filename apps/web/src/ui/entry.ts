/**
 * Del ingreso al mapa en un solo movimiento. El ingreso deja un velo (el mapa de Paraguay acercándose a ALAS) que sigue
 * encima mientras se arma el panel; el mapa real abre en el mismo punto y, ya dibujado, el velo se va.
 */
export interface Veil { lift: (to: { x: number; y: number } | null) => void; drop: () => void }
/** Lo más que puede quedar el velo: si el mapa no llega (sin red, sin WebGL), el panel aparece igual. */
export const VEIL_MAX_MS = 3_000;
let veil: Veil | null = null, timer = 0;
const waiting = new Set<() => void>();

export const entering = () => veil !== null;
export function cover(v: Veil) { veil?.drop(); veil = v; clearTimeout(timer); timer = window.setTimeout(() => uncover(null), VEIL_MAX_MS); }
/** `to`: dónde quedó ALAS en la pantalla del mapa real. */
export function uncover(to: { x: number; y: number } | null) {
  if (!veil) return;
  const v = veil; veil = null; clearTimeout(timer); v.lift(to);
  for (const f of [...waiting]) f(); waiting.clear();
}
/** Corre `f` cuando el velo se va; si no hay, ahora. Devuelve cómo dejar de esperar. */
export function afterEntry(f: () => void): () => void { if (!veil) { f(); return () => {}; } waiting.add(f); return () => { waiting.delete(f); }; }
