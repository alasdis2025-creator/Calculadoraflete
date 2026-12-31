import type { PreviewFrame } from '../src/lib/preview.ts';

const frame = (() => { try { return window.frameElement as PreviewFrame | null; } catch { return null; } })();
/** La cuenta que se mira, con su sesión de solo lectura. */
export const vista = frame?.vista ?? null;
export const vencida = () => { frame?.dispatchEvent(new Event('vista-vencida')); };
