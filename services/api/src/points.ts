// Los puntos de los viajes en curso quedan en memoria: cada recálculo lee de la base solo los nuevos, no el viaje entero.
import type { GpsPoint } from '@alas/core/types';
import type { Q } from './db.ts';

export type Packed = [id: string, seq: number, lat: number, lon: number, ms: number, accuracyM: number | null, speedMps: number | null, mocked: boolean | null, source: GpsPoint['source'], verdict: string | null, phone: number | null, receivedMs: number];
interface Kept { rows: Map<string, Packed>; sorted: Packed[]; until: number }
export interface TripPoints { truckId: string; status: string; startedAt: Date | null; finishedAt: Date | null; office: boolean; rows: readonly Packed[] }

/** Por base. Es solo una copia: si falta o no cierra la cuenta, se vuelve a leer todo. */
const memory = new WeakMap<object, Map<string, Kept>>();
const of = (db: object) => { let m = memory.get(db); if (!m) memory.set(db, m = new Map()); return m; };
/** Se relee un poco hacia atrás: dos envíos simultáneos pueden guardarse en distinto orden del que llegaron. */
const AGAIN_MS = 30_000, MAX_ROWS = 400_000;

export async function readPoints(q: Q, db: object, tripId: string): Promise<TripPoints | null> {
  const all = of(db);
  for (;;) {
    const had = all.get(tripId);
    // Viaja como un solo texto JSON: con miles de puntos, armar una fila por cada uno tardaba más que medirlos (docs/RENDIMIENTO.md).
    // Rumbo, altura, batería y conexión no intervienen en la medición: no se leen.
    const [r] = await q.query<{ truck_id: string; status: string; started_at: Date | null; finished_at: Date | null; office: boolean; n: number; points: string | null }>(`select t.truck_id, t.status, t.started_at, t.finished_at, t.closed_by is not null as office, (select count(*)::int from gps_points g where g.trip_id = t.id) as n,
        (select json_agg(json_build_array(g.id, g.seq, g.lat, g.lon, floor(extract(epoch from g.device_time) * 1000), g.accuracy_m, g.speed_mps, g.mocked, g.source, g.verdict, g.phone, floor(extract(epoch from g.received_at) * 1000)))
          from gps_points g where g.trip_id = t.id and ($2::timestamptz is null or g.received_at >= $2))::text as points from trips t where t.id = $1`, [tripId, had ? new Date(had.until - AGAIN_MS) : null]);
    if (!r) { all.delete(tripId); return null; }
    const kept: Kept = had ?? { rows: new Map(), sorted: [], until: 0 };
    let grew = false;
    for (const p of r.points ? (JSON.parse(r.points) as Packed[]) : []) if (!kept.rows.has(p[0])) { kept.rows.set(p[0], p); kept.until = Math.max(kept.until, p[11]); grew = true; }
    if (kept.rows.size !== r.n && had) { all.delete(tripId); continue; }
    if (grew) kept.sorted = [...kept.rows.values()].sort((a, b) => a[4] - b[4] || a[1] - b[1]);
    if (r.status === 'EN_CURSO') { all.delete(tripId); all.set(tripId, kept); trim(all); } else all.delete(tripId);
    return { truckId: r.truck_id, status: r.status, startedAt: r.started_at, finishedAt: r.finished_at, office: r.office, rows: kept.sorted };
  }
}
/** Los que hace más que no se miran salen primero. */
function trim(all: Map<string, Kept>) {
  let n = 0; for (const k of all.values()) n += k.rows.size;
  for (const [id, k] of all) { if (n <= MAX_ROWS || all.size === 1) return; all.delete(id); n -= k.rows.size; }
}
/** Se llama con la transacción ya confirmada: la copia dice lo mismo que la base. */
export function keepVerdicts(db: object, tripId: string, changed: { id: string; verdict: string }[]) {
  const k = of(db).get(tripId);
  for (const v of changed) { const p = k?.rows.get(v.id); if (p) p[9] = v.verdict; }
}
/** Olvida los viajes que ya no están en curso. */
export function keepOnly(db: object, live: Set<string>) { const all = of(db); for (const id of all.keys()) if (!live.has(id)) all.delete(id); }

/**
 * Dos teléfonos en el mismo viaje no se suman: manda el que más registró y el otro solo llena los tramos en que ese no tenía señal.
 * `overlapS`: cuánto tiempo registraron los dos a la vez. Los puntos vienen ordenados por hora. Los de antes de anotar el teléfono son del primero.
 */
export function onePhone(rows: readonly Packed[], gapS: number): { rows: readonly Packed[]; overlapS: number } {
  const groups = new Map<number, Packed[]>();
  for (const p of rows) { const k = p[10] ?? 1, g = groups.get(k); if (g) g.push(p); else groups.set(k, [p]); }
  if (groups.size < 2) return { rows, overlapS: 0 };
  const [lead, ...rest] = [...groups.values()].sort((a, b) => b.length - a.length);
  let out = lead!, overlapMs = 0;
  for (const g of rest) {
    const add: Packed[] = []; let i = 0, before: number | null = null;
    for (const p of g) {
      while (i < out.length && out[i]![4] < p[4]) i++;
      const prev = out[i - 1]?.[4], next = out[i]?.[4];
      const covered = next === p[4] || (prev !== undefined && next !== undefined && next - prev <= gapS * 1000);
      if (!covered) { add.push(p); before = null; continue; }
      if (before !== null && p[4] - before <= gapS * 1000) overlapMs += p[4] - before;
      before = p[4];
    }
    if (add.length) out = [...out, ...add].sort((a, b) => a[4] - b[4] || a[1] - b[1]);
  }
  return { rows: out, overlapS: overlapMs / 1000 };
}
