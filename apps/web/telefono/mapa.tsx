// El mapa de la app dibujado con maplibre-gl.
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import * as gl from 'maplibre-gl'; import worker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'; import 'maplibre-gl/dist/maplibre-gl.css';
gl.setWorkerUrl(new URL(worker, location.href).href);
const C = createContext<any>(null), Src = createContext<any>(null);
export const Map = ({ ref, mapStyle, children, onDidFinishLoadingMap, onRegionWillChange, onRegionDidChange, onLongPress, style }: any) => {
  const box = useRef<any>(null), [m, set] = useState<any>(null), cb = useRef<any>({}); cb.current = { onLongPress, onDidFinishLoadingMap, onRegionWillChange, onRegionDidChange };
  useEffect(() => { const map = new gl.Map({ container: box.current, style: mapStyle, center: [-57.6, -23.6], zoom: 5.4, attributionControl: false, fadeDuration: 0 });
    const ev = (e: any) => ({ nativeEvent: { userInteraction: Boolean(e.originalEvent), bearing: map.getBearing(), zoom: map.getZoom() } });
    map.on('style.load', () => set(map)); map.once('load', () => cb.current.onDidFinishLoadingMap?.()); map.on('error', (e: any) => console.error('mapa', e.error?.message));
    map.on('movestart', (e: any) => cb.current.onRegionWillChange?.(ev(e))); map.on('moveend', (e: any) => cb.current.onRegionDidChange?.(ev(e)));
    map.on('contextmenu', (e: any) => cb.current.onLongPress?.({ nativeEvent: { lngLat: e.lngLat.toArray() } }));
    if (ref) ref.current = { unproject: async (p: any) => { const c = map.unproject(p); return [c.lng, c.lat]; }, getCenter: async () => map.getCenter().toArray() }; return () => map.remove(); }, []);
  return <div style={{ ...style, flex: '1 1 0%', position: 'relative' }}><div ref={box} style={{ position: 'absolute', inset: 0 }} />{m ? <C.Provider value={m}>{children}</C.Provider> : null}</div>;
};
export const Camera = ({ ref, initialViewState: v }: any) => { const m = useContext(C); const init = useRef(false); if (!init.current) { init.current = true; m.jumpTo({ center: v.center, zoom: v.zoom }); const go = (f: string) => ({ easing, ...o }: any) => m[f]({ ...o, essential: true, ...(easing === 'linear' ? { easing: (x: number) => x } : {}) }); const l = go('easeTo'); ref.current = { jumpTo: go('jumpTo'), easeTo: l, flyTo: go('flyTo'), fitBounds: (b: any, o: any) => { m.setPadding({ top: 0, right: 0, bottom: 0, left: 0 }); m.fitBounds(b, { ...o, essential: true }); } }; } return null; };
export const Images = ({ images }: any) => { const m = useContext(C); useEffect(() => { for (const [k, u] of Object.entries<any>(images)) if (!m.hasImage(k)) m.loadImage(u).then((r: any) => { if (!m.hasImage(k)) m.addImage(k, r.data, { pixelRatio: 3 }); }); }, [images]); return null; };
export const GeoJSONSource = ({ id, data, children, lineMetrics }: any) => { const m = useContext(C), made = useRef(false); if (!made.current) { made.current = true; if (!m.getSource(id)) m.addSource(id, { type: 'geojson', data, lineMetrics }); } useEffect(() => { m.getSource(id)?.setData(data); }, [data]); useEffect(() => () => { try { for (const l of m.getStyle().layers) if (l.source === id) m.removeLayer(l.id); m.removeSource(id); } catch {} }, []); return <Src.Provider value={id}>{children}</Src.Provider>; };
export const Layer = ({ id, type, layout = {}, paint = {} }: any) => { const m = useContext(C), source = useContext(Src); useEffect(() => { if (!m.getLayer(id)) m.addLayer({ id, type, source, layout, paint }); else { for (const [k, v] of Object.entries(layout)) m.setLayoutProperty(id, k, v); for (const [k, v] of Object.entries(paint)) m.setPaintProperty(id, k, v); } }); return null; };
export const OfflineManager = { getPacks: async () => [] }; export const TransformRequestManager = { addHeader() {} };
