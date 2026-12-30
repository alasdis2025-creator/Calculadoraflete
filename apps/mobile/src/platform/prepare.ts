import { useEffect, useState } from 'react';
import type { Store } from '../data/store.ts';
import type { Zone } from '../domain/zones.ts';
import { downloadZone } from './offlineMap.ts';

/** La descarga que pidió el conductor al entrar. Vive fuera de las pantallas: si entra igual, sigue sola. */
export interface Job { zone: Zone; pct: number; state: 'BAJANDO' | 'LISTA' | 'FALLO' }
let job: Job | null = null;
const heard = new Set<(j: Job | null) => void>(), tell = (j: Job) => { job = j; heard.forEach((f) => f(j)); };
export function prepareZone(store: Store, zone: Zone): void {
  if (job?.state === 'BAJANDO') return;
  tell({ zone, pct: 0, state: 'BAJANDO' });
  downloadZone(store, zone, (s) => { if (job?.state === 'BAJANDO') tell({ zone, pct: Math.min(99, s.percentage), state: 'BAJANDO' }); })
    .then(() => tell({ zone, pct: 100, state: 'LISTA' }), (e) => { console.warn('mapa', e); tell({ zone, pct: job?.pct ?? 0, state: 'FALLO' }); });
}
export function useJob(): Job | null {
  const [j, set] = useState(job);
  useEffect(() => { heard.add(set); set(job); return () => { heard.delete(set); }; }, []);
  return j;
}
