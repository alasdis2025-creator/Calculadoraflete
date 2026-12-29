import { useEffect, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from './session.tsx';
import { MAP_STYLES, setSatellite, type Satellite } from '../map/styles.ts';
import type { MapStyleId, PoiKind } from '../map/types.ts';
import { isNight } from './sun.ts';

/** `auto` pasa a oscuro cuando el sol se pone en Paraguay y vuelve a claro cuando sale. */
export type MapMode = 'estandar' | 'navegacion' | 'oscuro' | 'satelital' | 'auto';
interface Pref { mode: MapMode; /** Recorridos en vivo de todos los camiones. */ trails: boolean; pois: PoiKind[]; /** Inclinado, con los edificios en volumen. */ threeD: boolean }

const available = (id: MapStyleId) => MAP_STYLES.some((s) => s.id === id && s.available);
/** Estilo que corresponde a la preferencia. */
export function styleFor(mode: MapMode, night: boolean, has: (id: MapStyleId) => boolean = available): MapStyleId {
  const want = mode !== 'auto' ? mode : night ? 'oscuro' : 'estandar';
  return has(want) ? want : 'estandar';
}
export const modeReason = (m: MapMode) => (m === 'auto' ? undefined : MAP_STYLES.find((s) => s.id === m && !s.available)?.reason);

const KEY = 'alas-fleet-mapa', POIS: PoiKind[] = ['COMBUSTIBLE', 'TALLER', 'SALUD', 'POLICIA', 'COMIDA'], MODES: MapMode[] = ['estandar', 'navegacion', 'oscuro', 'satelital', 'auto'];
const listeners = new Set<() => void>();
let pref: Pref | null = null;
function read(): Pref {
  if (pref) return pref;
  pref = { mode: 'auto', trails: true, pois: ['COMBUSTIBLE'], threeD: true };
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as (Partial<Pref> & { v?: number }) | null;
    // Lo guardado antes de la versión 2 traía el 3D apagado sin que nadie lo eligiera.
    if (v) pref = { mode: MODES.includes(v.mode as MapMode) ? v.mode! : 'auto', trails: v.trails !== false, pois: Array.isArray(v.pois) ? POIS.filter((k) => v.pois!.includes(k)) : pref.pois, threeD: v.v !== 2 || v.threeD !== false };
  } catch { /* preferencia dañada: se usa la inicial */ }
  return pref;
}
export function setMapView(change: Partial<Pref>) {
  pref = { ...read(), ...change };
  try { localStorage.setItem(KEY, JSON.stringify({ ...pref, v: 2 })); } catch { /* sin almacenamiento */ }
  listeners.forEach((f) => f());
}
/** La vista satelital aparece cuando el servidor tiene la clave de la empresa. */
export function useSatellite(): boolean {
  const { data } = useQuery({ queryKey: ['mapa'], staleTime: 10 * 60_000, queryFn: ({ signal }) => api.get<{ satellite: Satellite | null }>('/mapa', undefined, signal).catch(() => ({ satellite: null })) });
  useEffect(() => { if (data && setSatellite(data.satellite)) { pref = { ...read() }; listeners.forEach((f) => f()); } }, [data]);
  return !!data?.satellite;
}
/** ¿El mapa abre de noche? */
export const opensDark = () => styleFor(read().mode, isNight(Date.now())) === 'oscuro';
/** Cómo va a abrir, para armarlo antes de entrar. */
export const openingView = () => ({ styleId: styleFor(read().mode, isNight(Date.now())), threeD: read().threeD });
/** Vista del mapa de esta persona. La comparten todas las pantallas con mapa. */
export function useMapPref() {
  const p = useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, read);
  const [night, setNight] = useState(() => isNight(Date.now()));
  useEffect(() => { const t = setInterval(() => setNight(isNight(Date.now())), 30_000); return () => clearInterval(t); }, []);
  const styleId = styleFor(p.mode, night);
  return { ...p, styleId, dark: styleId === 'oscuro' };
}
