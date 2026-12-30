import { useMemo } from 'react';
import type { StyleSpecification } from '@maplibre/maplibre-react-native';
import { MAP_STYLE_DARK, MAP_STYLE_LIGHT, OWN_STYLE } from '../platform/config.ts';
import { offlineStyle } from '../platform/offlineMap.ts';
import { useApp } from './kit.tsx';
import { lavender } from './lavender.ts';

/** Sin internet se dibuja con las teselas de la zona descargada: mismos colores, de día y de noche. */
export function useMapStyle(night: boolean): StyleSpecification | string {
  const { rt } = useApp(), offline = rt.recorder.phone.online === false;
  return useMemo(() => {
    const saved = offline ? offlineStyle(rt.store) : null, tiles = saved && Object.values(saved.sources).find((s) => s.type === 'vector');
    if (OWN_STYLE) return saved ?? (night ? MAP_STYLE_DARK : MAP_STYLE_LIGHT);
    return tiles ? lavender(night, tiles, saved.glyphs) : lavender(night);
  }, [rt, offline, night]);
}
