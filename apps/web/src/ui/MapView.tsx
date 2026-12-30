import { lazy, Suspense, useRef, type ReactNode, type Ref } from 'react';
import { Box, Clock3, Satellite, Minus, Moon, Navigation, Plus, Sun } from 'lucide-react';
import type { FleetMapHandle, FleetMapProps } from '../map/types.ts';
import { modeReason, setMapView, useMapPref, useSatellite, type MapMode } from '../lib/mapview.ts';
import { cx } from './kit.tsx';

// El mapa pesa más que todo el resto junto: se baja recién cuando una pantalla lo necesita.
const FleetMap = lazy(() => import('../map/index.ts').then((m) => ({ default: m.FleetMap })));
const NOTHING: never[] = [];
const ignore = () => { /* sin camiones para elegir */ };

/** Botón de las píldoras del mapa. Con `children`, muestra el texto al lado del ícono. */
export function BarButton({ label, icon, children, pressed, primary, onClick, disabled, reason, className, 'aria-expanded': expanded }: { 'aria-expanded'?: boolean; label: string; icon: ReactNode; children?: ReactNode; pressed?: boolean; primary?: boolean; onClick: () => void; disabled?: boolean; reason?: string | undefined; className?: string }) {
  return (
    <button type="button" aria-label={label} title={reason ?? label} aria-pressed={expanded === undefined ? pressed : undefined} aria-expanded={expanded} disabled={disabled} onClick={onClick}
      className={cx('flex h-10 min-w-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl text-body font-semibold transition-colors disabled:opacity-40', children ? 'px-3.5' : 'px-2.5', primary || pressed ? 'bg-brand-600 text-white shadow-pill hover:bg-brand-700' : 'text-ink-600 enabled:hover:bg-brand-50 enabled:hover:text-brand-700', className)}>
      {icon}{children && <span>{children}</span>}
    </button>
  );
}
export const BarLine = () => <i aria-hidden className="mx-1.5 h-5 w-px shrink-0 bg-ink-200" />;

const MODES: { id: MapMode; label: string; icon: typeof Sun }[] = [
  { id: 'estandar', label: 'Mapa claro', icon: Sun }, { id: 'navegacion', label: 'Mapa de navegación', icon: Navigation }, { id: 'oscuro', label: 'Mapa oscuro', icon: Moon }, { id: 'satelital', label: 'Satélite', icon: Satellite }, { id: 'auto', label: 'Automático según la hora', icon: Clock3 },
];
export function StyleButtons() {
  const { mode, threeD } = useMapPref();
  return <><BarButton label="Vista 3D" pressed={threeD} icon={<Box size={18} aria-hidden />} onClick={() => setMapView({ threeD: !threeD })}>{threeD && '3D'}</BarButton><BarLine />{MODES.filter((m) => m.id !== 'satelital' || !modeReason(m.id)).map(({ id, label, icon: Icon }) => { const reason = modeReason(id); return <BarButton key={id} label={label} reason={reason} disabled={!!reason} pressed={mode === id} icon={<Icon size={18} aria-hidden />} onClick={() => setMapView({ mode: id })}>{id === 'auto' && mode === id && 'Auto'}</BarButton>; })}</>;
}

/** `className` va en un contenedor propio y tiene que darle alto ("h-…") o posición ("absolute inset-0"): adentro no se mezcla con ninguna otra posición.
 *  Con `bare` no lleva botones: los pone la pantalla, con `ref`. */
type Props = Partial<Omit<FleetMapProps, 'styleId' | 'threeD' | 'className' | 'ref'>> & { className?: string; bare?: boolean; ref?: Ref<FleetMapHandle> };
export function MapView({ className, bare, ref, ...p }: Props) {
  const { styleId, threeD } = useMapPref(), own = useRef<FleetMapHandle>(null);
  useSatellite();
  return (
    <div className={className}><div className="relative h-full w-full overflow-hidden rounded-[inherit] bg-page">
      <Suspense fallback={<div role="status" className="late grid h-full place-items-center text-body text-ink-600">Cargando mapa…</div>}>
        <FleetMap ref={ref ?? own} trucks={p.trucks ?? NOTHING} selectedTruckId={p.selectedTruckId ?? null} onSelectTruck={p.onSelectTruck ?? ignore} places={p.places ?? NOTHING} track={p.track ?? null} stops={p.stops ?? NOTHING}
          styleId={styleId} threeD={!!bare && threeD} playbackAt={p.playbackAt ?? null} onPickLocation={p.onPickLocation} tags={p.tags} padding={p.padding} onView={p.onView} trails={p.trails ?? NOTHING} pois={p.pois} onPickPoi={p.onPickPoi} pin={p.pin} me={p.me} guide={p.guide} follow={p.follow} onFollowEnd={p.onFollowEnd} playbackSize={p.playbackSize} className="absolute inset-0 h-full w-full" />
      </Suspense>
      {!bare && <div className="panel absolute bottom-9 left-3 z-10 flex items-center p-1">
        <BarButton label="Acercar" icon={<Plus size={18} aria-hidden />} onClick={() => own.current?.zoomIn()} /><BarButton label="Alejar" icon={<Minus size={18} aria-hidden />} onClick={() => own.current?.zoomOut()} />
      </div>}
    </div></div>
  );
}
