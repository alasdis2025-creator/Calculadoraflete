import { LngLatBounds, Map as MapLibreMap } from 'maplibre-gl';
import type { StyleSpecification } from 'maplibre-gl';
// Deja configurado el worker de MapLibre.
import './engine.ts';
import { prepareTrack, trackFeatures } from './features.ts';
import { addBaseIcons } from './pois.ts';
import { addPlaceIcons } from './place-icons.ts';
import { STYLE_URL, fleetStyle } from './styles.ts';
import type { Track } from './types.ts';

/** Misma proporción que el recuadro de la hoja. */
const W = 1046, H = 560, LIMIT_MS = 20_000;

/** Foto del recorrido sobre el mapa claro, en JPEG y base64, para imprimir. null si no hay recorrido o el mapa no cargó: la hoja sale con el trazo solo. */
export async function routePhoto(track: Track): Promise<string | null> {
  const route = prepareTrack(track), points = route.valid.map((v) => v.point);
  if (points.length < 2) return null;
  const box = document.createElement('div');
  box.style.cssText = `position:fixed;left:-${W + 50}px;top:0;width:${W}px;height:${H}px;pointer-events:none`;
  box.setAttribute('aria-hidden', 'true');
  document.body.append(box);
  let map: MapLibreMap | null = null;
  try {
    const res = await fetch(STYLE_URL, { signal: AbortSignal.timeout(LIMIT_MS) });
    if (!res.ok) return null;
    const style = fleetStyle((await res.json()) as StyleSpecification, 'estandar', false);
    const bounds = new LngLatBounds();
    for (const p of points) bounds.extend([p.lon, p.lat]);
    const [first, last] = [points[0]!, points.at(-1)!];
    const m = (map = new MapLibreMap({ container: box, style, interactive: false, attributionControl: false, pixelRatio: 2, fadeDuration: 0, bounds, fitBoundsOptions: { padding: 70, maxZoom: 15 } }));
    return await new Promise<string | null>((done) => {
      const timer = window.setTimeout(() => done(null), LIMIT_MS);
      m.on('error', (e) => { console.error('[reporte]', e.error); });
      m.once('style.load', () => {
        addBaseIcons(m, false);
        addPlaceIcons(m, false);
        m.addSource('recorrido', { type: 'geojson', data: trackFeatures(route) });
        m.addSource('puntas', { type: 'geojson', data: { type: 'FeatureCollection', features: [first, last].map((p, i) => ({ type: 'Feature' as const, properties: { color: i ? '#0B4A6B' : '#FFFFFF', edge: i ? '#FFFFFF' : '#0D5B83', label: i ? 'Llegada' : 'Salida' }, geometry: { type: 'Point' as const, coordinates: [p.lon, p.lat] } })) } });
        // Debajo de los nombres, para que se sigan leyendo.
        const names = style.layers.find((l) => l.type === 'symbol')?.id;
        const round = { 'line-cap': 'round', 'line-join': 'round' } as const, part = (name: string) => ['==', ['get', 'part'], name] as ['==', ['get', string], string];
        m.addLayer({ id: 'hueco', type: 'line', source: 'recorrido', filter: part('HUECO'), paint: { 'line-color': '#64748B', 'line-width': 3, 'line-dasharray': [1.5, 2] } }, names);
        m.addLayer({ id: 'brillo', type: 'line', source: 'recorrido', filter: part('RECORRIDO'), layout: round, paint: { 'line-color': '#17729E', 'line-opacity': 0.22, 'line-width': 20, 'line-blur': 6 } }, names);
        m.addLayer({ id: 'borde', type: 'line', source: 'recorrido', filter: part('RECORRIDO'), layout: round, paint: { 'line-color': '#FFFFFF', 'line-width': 10.5 } }, names);
        m.addLayer({ id: 'linea', type: 'line', source: 'recorrido', filter: part('RECORRIDO'), layout: round, paint: { 'line-color': '#0D5B83', 'line-width': 6.5 } }, names);
        m.addLayer({ id: 'puntas', type: 'circle', source: 'puntas', paint: { 'circle-color': ['get', 'color'], 'circle-radius': 9, 'circle-stroke-color': ['get', 'edge'], 'circle-stroke-width': 4 } });
        m.addLayer({ id: 'puntas-nombre', type: 'symbol', source: 'puntas', layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 15, 'text-anchor': 'bottom', 'text-offset': [0, -1], 'text-allow-overlap': true }, paint: { 'text-color': '#0B4A6B', 'text-halo-color': '#FFFFFF', 'text-halo-width': 2.5 } });
        m.once('idle', () => {
          // Lo dibujado solo se puede copiar dentro del mismo cuadro.
          m.once('render', () => {
            clearTimeout(timer);
            const src = m.getCanvas(), c = document.createElement('canvas'), pen = c.getContext('2d');
            c.width = src.width; c.height = src.height;
            if (!pen) { done(null); return; }
            pen.drawImage(src, 0, 0);
            // El crédito es obligatorio también en papel.
            const text = '© OpenFreeMap © OpenMapTiles © OpenStreetMap';
            pen.font = '20px sans-serif';
            const wide = pen.measureText(text).width + 16;
            pen.fillStyle = 'rgba(255,255,255,.85)'; pen.fillRect(c.width - wide, c.height - 32, wide, 32);
            pen.fillStyle = '#4A5B6C'; pen.fillText(text, c.width - wide + 8, c.height - 10);
            done(c.toDataURL('image/jpeg', 0.86).split(',')[1] ?? null);
          });
          m.triggerRepaint();
        });
      });
    });
  } catch (error) {
    console.error('[reporte]', error);
    return null;
  } finally {
    map?.remove();
    box.remove();
  }
}
