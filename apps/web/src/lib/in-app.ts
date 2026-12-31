// El panel abierto dentro de la app Android: lo que un navegador hace solo y ahí se le pide al teléfono.
import { previewing } from './preview.ts';
import type { Session } from './types.ts';

/** Lo pone la app (`PanelView.kt`). */
export interface Bridge { sesion(): string; clave(): string; cambio(texto: string, vencida: boolean): void; lista(): void; gps(): void; pantalla(prendida: boolean): void; guardar(nombre: string, tipo: string, datos: string): string }
declare global { interface Window { AlasApp?: Bridge; alasAtras?: () => boolean } }
/** null: un navegador. Los teléfonos de la vista móvil son marcos: no son la app. */
export const app: Bridge | null = previewing || typeof window === 'undefined' ? null : window.AlasApp ?? null;

const parse = <T>(text: string): T | null => { try { return JSON.parse(text) as T; } catch { return null; } };
export const appSession = (b = app): Session | null => { const s = b && parse<Session>(b.sesion()); return s?.user?.id ? s : null; };
/** Lo que se acaba de escribir en el ingreso de la app. Se entrega una sola vez. */
export const appSecret = (b = app) => { const k = b && parse<{ username: string; password: string }>(b.clave()); return k?.username && k.password ? k : null; };

export async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer()), parts: string[] = [];
  // De a pedazos múltiplos de 3: juntos dan lo mismo que todo entero.
  for (let i = 0; i < bytes.length; i += 24_576) parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24_576))));
  return parts.join('');
}
/** Botón Atrás del teléfono: primero cierra lo que esté abierto encima. */
export function goBack(doc: Document = document): boolean {
  const d = [...doc.querySelectorAll('dialog[open]')].at(-1);
  if (d) { d.dispatchEvent(new Event('cancel', { cancelable: true })); return true; }
  return false;
}
if (app) window.alasAtras = () => goBack();
