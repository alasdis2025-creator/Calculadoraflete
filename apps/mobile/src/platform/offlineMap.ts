import { OfflineManager, TransformRequestManager } from '@maplibre/maplibre-react-native';
import type { OfflinePackStatus, StyleSpecification } from '@maplibre/maplibre-react-native';
import { AppError } from '../data/store.ts';
import type { Store } from '../data/store.ts';
import { MAX_BYTES, MAX_TILES, tileCount } from '../domain/zones.ts';
import type { Zone } from '../domain/zones.ts';
import { MAP_STYLE_LIGHT } from './config.ts';

/** OpenFreeMap pide que cada aplicación se identifique. */
export function identifyMapRequests(version: string): void {
  TransformRequestManager.addHeader({ id: 'ua', name: 'User-Agent', value: `ALASFleet/${version} (React Native; MapLibre)` });
}

/** `stale`: se bajó con una versión anterior del mapa y ya no se ve sin internet. */
export interface ZoneState { packId: string; percentage: number; bytes: number; complete: boolean; stale: boolean }

/**
 * OpenFreeMap publica las teselas con la fecha en la dirección. Si el teléfono ve una versión nueva con internet, el estilo pasa a
 * apuntar a ella y las zonas bajadas antes no coinciden. Por eso se guarda el estilo fijado a la versión descargada y se usa sin conexión.
 */
interface Pinned { version: string; style: StyleSpecification }
export const offlineStyle = (store: Store): StyleSpecification | null => store.get<Pinned>('offline_style')?.style ?? null;

async function pinStyle(store: Store): Promise<string> {
  const json = async (url: string): Promise<any> => { const r = await fetch(url); if (!r.ok) throw new AppError('MAPA', 'Mapa no disponible. Probá más tarde.'); return r.json(); };
  const style = await json(MAP_STYLE_LIGHT) as StyleSpecification;
  let version = '';
  for (const [name, src] of Object.entries(style.sources) as [string, any][]) {
    if (!src.url) continue;
    const { tiles, minzoom, maxzoom, attribution } = await json(src.url);
    const { url: _url, ...rest } = src;
    (style.sources as Record<string, unknown>)[name] = { ...rest, tiles, minzoom, maxzoom, attribution };
    version += tiles[0];
  }
  store.set('offline_style', { version, style } satisfies Pinned);
  return version;
}

export async function downloadedZones(store: Store): Promise<Record<string, ZoneState>> {
  const current = store.get<Pinned>('offline_style')?.version;
  const out: Record<string, ZoneState> = {};
  for (const p of await OfflineManager.getPacks()) {
    const s = await p.status();
    if (typeof p.metadata.zoneId === 'string') out[p.metadata.zoneId] = { ...view(p.id, s), stale: p.metadata.version !== current };
  }
  return out;
}
const view = (packId: string, s: OfflinePackStatus): ZoneState => ({ packId, percentage: s.percentage, bytes: s.completedResourceSize, complete: s.state === 'complete' || s.percentage >= 100, stale: false });

/** Una zona por vez y siempre pedida por la persona. MapLibre limita las conexiones; acá se corta si pasa el tamaño permitido. */
export async function downloadZone(store: Store, zone: Zone, onProgress: (s: ZoneState) => void): Promise<void> {
  if (tileCount(zone) > MAX_TILES) throw new AppError('ZONA_GRANDE', 'Zona demasiado grande.');
  const old = (await downloadedZones(store))[zone.id];
  const version = await pinStyle(store);
  if (old) await OfflineManager.deletePack(old.packId);
  await new Promise<void>((resolve, reject) => {
    let settled = false, packId: string | null = null;
    const end = (e?: Error) => { if (settled) return; settled = true; if (packId) OfflineManager.removeListener(packId); if (e) reject(e); else resolve(); };
    OfflineManager.createPack({ mapStyle: MAP_STYLE_LIGHT, bounds: zone.bounds, minZoom: zone.minZoom, maxZoom: zone.maxZoom, metadata: { zoneId: zone.id, version } }, (pack, s) => {
      packId = pack.id;
      if (settled) return;
      const v = view(pack.id, s);
      if (s.completedTileSize > MAX_BYTES || s.completedTileCount > MAX_TILES) {
        const e = new AppError('ZONA_GRANDE', 'Zona demasiado grande. Descarga cancelada.');
        pack.pause().then(() => OfflineManager.deletePack(pack.id)).finally(() => end(e));
        return;
      }
      onProgress(v);
      if (v.complete) end();
    }, (pack, e) => { pack.pause().catch(() => {}); console.warn('mapa', e.message); end(new AppError('DESCARGA', 'Descarga incompleta. Probá de nuevo.')); }).then((p) => { packId = p.id; }, end);
  });
}
export const deleteZone = (packId: string): Promise<void> => OfflineManager.deletePack(packId);
