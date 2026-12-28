import { latFromMercatorY, mercatorY } from './geo.ts';
import type { LatLon } from './geo.ts';

const RADIUS_PX = 44;
/** Lugar que necesita un camión con ficha: el círculo de un grupo vecino se corre para no taparlo. */
const CLEAR_PX = 60;
/** Desde acá no se agrupa: dos camiones en el mismo playón ya se distinguen. */
export const MAX_GROUP_ZOOM = 16;

export interface GroupPoint extends LatLon { id: string; }
export interface TruckGroup extends LatLon { ids: string[]; }

/**
 * Agrupa los camiones que se taparían. Se hace acá y no en la fuente del mapa porque los modelos 3D tienen que
 * saber en el mismo cuadro quién quedó adentro de un grupo. El zoom va por medios pasos para que no titile.
 * `avoid`: camiones que se dibujan sueltos aunque estén al lado.
 */
export function groupTrucks(points: readonly GroupPoint[], zoom: number, avoid: readonly LatLon[] = []): { groups: TruckGroup[]; single: string[] } {
  if (zoom >= MAX_GROUP_ZOOM) return { groups: [], single: points.map((p) => p.id) };
  const k = (512 * 2 ** (Math.floor(zoom * 2) / 2)) / 360;
  const flat = [...points].sort((a, b) => (a.id < b.id ? -1 : 1)).map((p) => ({ ...p, x: p.lon * k, y: mercatorY(p.lat) * k }));
  const used = new Set<string>();
  const groups: TruckGroup[] = [];
  const single: string[] = [];
  for (const [i, a] of flat.entries()) {
    if (used.has(a.id)) continue;
    const near = [a];
    for (let j = i + 1; j < flat.length; j++) {
      const b = flat[j]!;
      if (!used.has(b.id) && Math.abs(b.x - a.x) <= RADIUS_PX && Math.hypot(b.x - a.x, b.y - a.y) <= RADIUS_PX) near.push(b);
    }
    if (near.length === 1) { single.push(a.id); continue; }
    for (const b of near) used.add(b.id);
    const mean = (v: (b: (typeof near)[number]) => number) => near.reduce((s, b) => s + v(b), 0) / near.length;
    let [x, y] = [mean((b) => b.x), mean((b) => b.y)];
    for (const t of avoid) {
      const [tx, ty] = [t.lon * k, mercatorY(t.lat) * k];
      const d = Math.hypot(x - tx, y - ty);
      if (d >= CLEAR_PX) continue;
      // Justo encima: para abajo, que es donde no va la ficha.
      const [ux, uy] = d < 1 ? [0, -1] : [(x - tx) / d, (y - ty) / d];
      x = tx + ux * CLEAR_PX;
      y = ty + uy * CLEAR_PX;
    }
    groups.push({ ids: near.map((b) => b.id), lat: latFromMercatorY(y / k), lon: x / k });
  }
  return { groups, single };
}
