// ¿Contesta el servidor? Lo sabe por cada consulta que ya se hace; no pregunta de más.
import { useSyncExternalStore } from 'react';

let up: boolean | null = null; const listeners = new Set<() => void>();
export const link = {
  up: () => up,
  heard(ok: boolean) { if (up === ok) return; up = ok; listeners.forEach((f) => f()); },
  subscribe: (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; },
};
export const useLink = () => useSyncExternalStore(link.subscribe, link.up);
