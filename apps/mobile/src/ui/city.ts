import { useEffect, useRef, useState } from 'react';
import type { PointRow } from '../data/store.ts';
import { shouldAsk } from '../domain/city.ts';
import type { Asked } from '../domain/city.ts';
import { useApp } from './kit.tsx';

/** Ciudad de la última posición. Necesita internet: sin respuesta no se muestra una vieja como si fuera la actual. */
export function useCity(p: PointRow | null): string | null {
  const { rt } = useApp(), [city, set] = useState<string | null>(null), asked = useRef<Asked | null>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const online = rt.recorder.phone.online !== false;
  useEffect(() => {
    if (!p || !online || !shouldAsk(asked.current, p.lat, p.lon, Date.now())) return;
    const mine: Asked = { lat: p.lat, lon: p.lon, at: Date.now() }; asked.current = mine;
    rt.authed<{ city?: string | null }>('GET', `/geo/near?lat=${p.lat.toFixed(6)}&lon=${p.lon.toFixed(6)}`).then((r) => r.city ?? null, () => null).then((c) => { if (alive.current && asked.current === mine) set(c); });
  }, [p?.seq, online]); // eslint-disable-line react-hooks/exhaustive-deps
  return online ? city : null;
}
