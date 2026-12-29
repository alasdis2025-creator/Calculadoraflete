/**
 * Del ingreso al mapa en un solo movimiento. El ingreso deja un velo (el mapa de Paraguay acercándose a ALAS) que sigue
 * encima mientras se arma el panel; el mapa real abre en el mismo punto y, ya dibujado, el velo se va.
 */
export interface Veil { /** Cuándo termina de acercarse (`performance.now()`). */ lands?: number; lift: (to: { x: number; y: number } | null) => void; drop: () => void }
/** Lo más que puede quedar el velo: si el mapa no llega (sin red, sin WebGL), el panel aparece igual. */
export const VEIL_MAX_MS = 3_000;
let veil: Veil | null = null, timer = 0;
const waiting = new Set<() => void>();

/** Con el velo puesto el panel se arma sin dibujarse: la placa queda entera para el zoom. Se dibuja al llegar, todavía tapado. */
const hide = (on: boolean) => { globalThis.document?.documentElement.classList.toggle('entrando', on); };
export const conceal = () => { if (veil) hide(true); };
export const entering = () => veil !== null;
export function cover(v: Veil) { veil?.drop(); veil = v; clearTimeout(timer); timer = window.setTimeout(() => uncover(null), VEIL_MAX_MS); }
/** Espera a que el acercamiento llegue y a que la página dibuje parejo: lo que se mueve después no arranca a los saltos. */
export function settled(): Promise<void> {
  const lands = veil?.lands ?? 0;
  if (!veil || document.hidden) return Promise.resolve();
  return new Promise((done) => {
    let last = performance.now(), calm = 0, shown = false;
    const look = () => { const now = performance.now(); calm = now - last < 30 ? calm + 1 : 0; last = now; if (now >= lands && !shown) { shown = true; hide(false); calm = 0; } if (shown && (calm >= 4 || now > lands + 700)) done(); else requestAnimationFrame(look); };
    requestAnimationFrame(look);
  });
}
/** `to`: dónde quedó ALAS en la pantalla del mapa real. */
export function uncover(to: { x: number; y: number } | null) {
  if (!veil) return;
  const v = veil; veil = null; clearTimeout(timer); hide(false); v.lift(to);
  for (const f of [...waiting]) f(); waiting.clear();
}
/** Corre `f` cuando el velo se va; si no hay, ahora. Devuelve cómo dejar de esperar. */
export function afterEntry(f: () => void): () => void { if (!veil) { f(); return () => {}; } waiting.add(f); return () => { waiting.delete(f); }; }
