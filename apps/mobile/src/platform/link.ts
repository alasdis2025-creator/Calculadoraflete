/** ¿Contesta el servidor? Lo dice cada consulta que ya se hace. */
let up: boolean | null = null, at = 0; const listeners = new Set<() => void>();
export const link = {
  up: () => up,
  /** Última vez que se supo algo. */
  at: () => at,
  heard(ok: boolean) { at = Date.now(); if (up === ok) return; up = ok; listeners.forEach((f) => f()); },
  subscribe: (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; },
};
