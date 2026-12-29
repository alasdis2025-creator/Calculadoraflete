// Vista móvil: el sistema abierto dentro de un teléfono dibujado en pantalla, mirando como otra cuenta.
// Se importa primero en main.tsx: antes de que nadie lea lo guardado en el equipo.
import type { Session } from './types.ts';

/** El marco que lo contiene lleva la sesión en memoria: no pasa por la dirección ni queda guardada. */
export type PreviewFrame = HTMLIFrameElement & { vista?: Session };
const EVENT = 'vista-vencida';
const frame = (() => { try { return window.frameElement as PreviewFrame | null; } catch { return null; } })();

export const previewSession: Session | null = frame?.vista ?? null;
export const previewing = previewSession !== null;
export const READ_ONLY = 'Vista previa: solo lectura.';

export function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, clear: () => m.clear() };
}
// El marco comparte lo guardado con quien mira: sin esto podría mandar sus mensajes o seguir su viaje.
if (previewing) for (const k of ['localStorage', 'sessionStorage'] as const) Object.defineProperty(window, k, { value: memoryStorage(), configurable: true });

/** Adentro: la sesión venció. */
export const previewEnded = () => { frame?.dispatchEvent(new Event(EVENT)); };
/** Afuera: enterarse de eso. */
export function onPreviewEnded(el: PreviewFrame, f: () => void) { el.addEventListener(EVENT, f); return () => el.removeEventListener(EVENT, f); }
