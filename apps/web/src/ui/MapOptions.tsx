import { modeReason, setMapView, useMapPref, type MapMode } from '../lib/mapview.ts';
import { Segmented, Switch } from './kit.tsx';

const MODES: { value: MapMode; label: string }[] = [{ value: 'auto', label: 'Auto' }, { value: 'estandar', label: 'Claro' }, { value: 'navegacion', label: 'Navegar' }, { value: 'oscuro', label: 'Oscuro' }, { value: 'satelital', label: 'Satélite' }];
/** Cómo se ve el mapa en este equipo. */
export function MapOptions() {
  const { mode, threeD, trails } = useMapPref();
  return <>
    <div className="tira"><Segmented label="Tipo de mapa" value={mode} options={MODES.filter((m) => !modeReason(m.value))} onChange={(v) => setMapView({ mode: v })} /></div>
    <div className="mt-1.5 divide-y divide-ink-100"><Switch label="Vista 3D" on={threeD} onChange={(v) => setMapView({ threeD: v })} /><Switch label="Recorridos en vivo" on={trails} onChange={(v) => setMapView({ trails: v })} /></div>
  </>;
}
