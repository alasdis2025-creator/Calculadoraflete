import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import type { RawFix } from '../data/store.ts';
import { toRaw } from './tracking.ts';

/** Dónde está, para mostrarlo en el mapa antes de salir. No se guarda ni se envía, y solo con el mapa a la vista. */
export function useHere(on: boolean): RawFix | null {
  const [fix, set] = useState<RawFix | null>(null);
  useEffect(() => {
    if (!on) return;
    let sub: Location.LocationSubscription | null = null, turn = 0;
    const start = async () => {
      const mine = ++turn; sub?.remove(); sub = null;
      if (AppState.currentState === 'background') return;
      // Lo último conocido ubica el mapa al instante; la posición exacta llega enseguida.
      const last = await Location.getLastKnownPositionAsync({ maxAge: 600_000 }).catch(() => null);
      if (mine !== turn) return;
      if (last) set((x) => x ?? toRaw(last));
      const s = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 3000, distanceInterval: 3 }, (l) => { if (mine === turn) set(toRaw(l)); }).catch(() => null);
      if (mine === turn) sub = s; else s?.remove();
    };
    void start();
    const app = AppState.addEventListener('change', (st) => { if (st === 'active') void start(); else if (st === 'background') { turn++; sub?.remove(); sub = null; } });
    return () => { turn++; sub?.remove(); app.remove(); };
  }, [on]);
  return fix;
}
