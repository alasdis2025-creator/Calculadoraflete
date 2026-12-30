import 'maplibre-gl/dist/maplibre-gl.css';
import './map.css';
import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { FleetMapEngine, INITIAL_STATUS, fatalStatus } from './engine.ts';
import type { MapStatus } from './engine.ts';
import { takeMap } from './warm.ts';
import { resolveStyle } from './styles.ts';
import type { FleetMapHandle, FleetMapProps } from './types.ts';

const BOX: CSSProperties = {
  position: 'absolute', zIndex: 2, padding: '10px 14px', borderRadius: 12, background: '#ffffff', color: '#34495E',
  boxShadow: '0 0 0 .5px rgba(19, 36, 55, .12), 0 18px 32px -14px rgba(11, 58, 85, .42)', fontSize: 12, lineHeight: 1.5,
};

/** Mapa de la flota. Sin `className` llena a su contenedor; con `className`, esa clase tiene que darle una altura. */
export function FleetMap({ className, ref, ...props }: FleetMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const engine = useRef<FleetMapEngine | null>(null);
  const latest = useRef(props);
  const [status, setStatus] = useState<MapStatus>(INITIAL_STATUS);

  useImperativeHandle(ref, (): FleetMapHandle => ({
    zoomIn: () => engine.current?.zoomIn(),
    zoomOut: () => engine.current?.zoomOut(),
    rotate: (deg) => engine.current?.rotate(deg),
    resetNorth: () => engine.current?.resetNorth(),
    home: (ms) => engine.current?.home(ms),
    fitTrucks: (ms) => engine.current?.fitTrucks(ms),
    arrive: (lat, lon, zoom) => engine.current?.arrive(lat, lon, zoom) ?? new Promise(() => {}),
    showGuide: () => engine.current?.showGuide(),
    at: (x, y) => engine.current?.at(x, y) ?? null,
    flyTo: (lat, lon, zoom) => engine.current?.flyTo(lat, lon, zoom),
  }), []);

  // Va antes que el efecto que crea el mapa: así el primer montaje ya usa las propiedades actuales.
  useEffect(() => {
    latest.current = props;
    engine.current?.update(props);
  });

  useEffect(() => {
    const el = container.current!;
    try {
      const ready = takeMap();
      if (ready) { el.append(ready.box); ready.box.style.visibility = ''; ready.engine.adopt(latest.current, setStatus); }
      engine.current = ready?.engine ?? new FleetMapEngine(el, latest.current, setStatus);
    } catch (error) {
      console.error('[mapa]', error);
      el.replaceChildren();
      setStatus(fatalStatus(error));
    }
    return () => {
      engine.current?.destroy();
      engine.current = null;
      el.replaceChildren();
      setStatus(INITIAL_STATUS);
    };
  }, []);

  const notice = [resolveStyle(props.styleId).notice, status.notice].filter(Boolean).join(' ');
  return (
    <div className={className} style={className ? undefined : { height: '100%' }}>
      <div style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
        <div ref={container} className="alas-map" style={{ position: 'absolute', inset: 0 }} />
        {status.fatal ? (
          <div role="alert" style={{ ...BOX, inset: 0, margin: 'auto', width: 'min(360px, 90%)', height: 'fit-content' }}>{status.fatal}</div>
        ) : notice ? (
          <div role="status" style={{ ...BOX, bottom: (props.padding?.bottom ?? 0) + 28, left: '50%', transform: 'translateX(-50%)', width: 'max-content', maxWidth: 'min(420px, 90%)' }}>
            {notice}
            {status.canRetry && (
              <button type="button" onClick={() => engine.current?.retry()} style={{ marginLeft: 8, textDecoration: 'underline', fontWeight: 600, cursor: 'pointer' }}>
                Reintentar
              </button>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
