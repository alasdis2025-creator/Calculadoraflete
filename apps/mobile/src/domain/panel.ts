import { AppError } from '../data/store.ts';

/** Quien no maneja ve el panel, con las pantallas de su rol. */
export const isOffice = (u: { role: string }): boolean => u.role !== 'CONDUCTOR';
/** El panel necesita un navegador interno de 2023 o más nuevo. `null`: este teléfono no lo tiene (iPhone). */
export const MIN_VIEWER = 111;
export function panelProblem(viewer: number | null): AppError | null {
  if (viewer === null) return new AppError('SIN_PANEL', 'Entrá desde el navegador.');
  return viewer < MIN_VIEWER ? new AppError('VISOR_VIEJO', 'Actualizá "Android System WebView" en Play Store.') : null;
}
/** Con la sesión vencida se vuelve al ingreso: la del conductor sigue, la de la oficina no. */
export const panelOpen = (s: { token: string | null; offline?: true; expiresAt: string } | null, now: number): boolean => !!s && (!!s.offline || (!!s.token && Date.parse(s.expiresAt) > now));
/** Lo que cuenta la página. Un texto raro no cambia nada. */
export function readSessionText<S>(text: string): S | null {
  try { const s = JSON.parse(text) as { token?: unknown; user?: { id?: unknown; role?: unknown } }; return typeof s.token === 'string' && typeof s.user?.id === 'string' && typeof s.user.role === 'string' ? s as S : null; } catch { return null; }
}
