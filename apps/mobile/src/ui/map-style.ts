import { useMemo } from 'react';
import { MAP_STYLE_DARK, MAP_STYLE_LIGHT } from '../platform/config.ts';
import { offlineStyle } from '../platform/offlineMap.ts';
import { useApp } from './kit.tsx';

/** Las zonas descargadas son del mapa claro: sin internet se usa ese, también de noche. */
export function useMapStyle(night: boolean) {
  const { rt } = useApp(), offline = rt.recorder.phone.online === false;
  return useMemo(() => (offline ? offlineStyle(rt.store) ?? MAP_STYLE_LIGHT : night ? MAP_STYLE_DARK : MAP_STYLE_LIGHT), [rt, offline, night]);
}
