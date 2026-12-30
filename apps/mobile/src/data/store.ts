import { DEFAULT_TRACKING } from '@alas/core/types';
import type { DriverEvent, DriverEventKind, GpsPoint, LocationSource, TrackingConfig, TripDestination, TripFinish, TripStart } from '@alas/core/types';
import { TrackAccumulator } from '@alas/core/gps';
import { tx } from './db.ts';
import type { Db } from './db.ts';
import { AppError } from './error.ts';

export { AppError };

export interface TripRow {
  id: string; driver_id: string; truck_id: string; plate: string; started_ms: number; finished_ms: number | null;
  payload: string;
  /** 0 si el viaje va solo con GPS. */ odometer_start_km: number; odometer_end_km: number | null; origin: string | null; destination: string | null; start_fix_ms: number | null;
  active: 1 | null; last_seq: number; distance_m: number; adopted: number; sync: number; reject_code: string | null; reject_msg: string | null;
}
export interface PointRow { seq: number; t_ms: number; lat: number; lon: number; speed_mps: number | null; accuracy_m: number | null }
/** Ubicación tal como la entrega el sistema, ya sin tipos de Expo. */
export interface RawFix { t: number; lat: number; lon: number; accuracyM: number | null; speedMps: number | null; headingDeg: number | null; altitudeM: number | null; mocked: boolean | null }
export interface FixContext { source: LocationSource; batteryPct: number | null; online: boolean | null }
export interface NewTrip {
  driverId: string; truckId: string; plate: string; plannedTripId: string | null; odometerStartKm: number | null;
  originPlaceId: string | null; destinationPlaceId: string | null; originText: string | null; destinationText: string | null;
  /** Ubicación de `destinationText`, si se buscó o se marcó. */ destinationSpot?: { lat: number; lon: number } | null;
  originLabel: string | null; destinationLabel: string | null; startFix: RawFix | null;
  /** Salida sin señal: lo anterior a esta hora GPS es de antes del viaje. */ afterMs?: number | null;
}
export interface Rejected { table: 'trips' | 'points' | 'events' | 'finishes'; id: string; trip_id: string; plate: string; code: string; message: string }
export interface Deps { now(): number; uuid(): string }

const iso = (ms: number): string => new Date(ms).toISOString();
const text = (s: string | null, max: number): string | null => s?.trim().slice(0, max) || null;
const TABLES = ['trips', 'points', 'events', 'finishes'] as const;

export class Store {
  readonly db: Db;
  readonly deps: Deps;
  private acc: { tripId: string; lastSeq: number; cfgKey: string; a: TrackAccumulator } | null = null;
  constructor(db: Db, deps: Deps) { this.db = db; this.deps = deps; }

  // ───────── Configuración y estado ─────────
  get<T>(key: string): T | null {
    const r = this.db.all<{ value: string }>('SELECT value FROM kv WHERE key = ?', key)[0];
    return r ? JSON.parse(r.value) as T : null;
  }
  set(key: string, value: unknown): void {
    if (value == null) this.db.run('DELETE FROM kv WHERE key = ?', key);
    else this.db.run('INSERT INTO kv(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
  }
  /** Lo que falte en la configuración del servidor se completa con los valores de fábrica. */
  tracking(): TrackingConfig { return { ...DEFAULT_TRACKING, ...this.get<Partial<TrackingConfig>>('tracking') }; }

  // ───────── Viajes ─────────
  activeTrip(): TripRow | null { return this.db.all<TripRow>('SELECT * FROM trips WHERE active = 1')[0] ?? null; }
  trip(id: string): TripRow | null { return this.db.all<TripRow>('SELECT * FROM trips WHERE id = ?', id)[0] ?? null; }
  trips(driverId: string, limit = 100): TripRow[] { return this.db.all<TripRow>('SELECT * FROM trips WHERE driver_id = ? ORDER BY started_ms DESC LIMIT ?', driverId, limit); }

  startTrip(n: NewTrip): TripRow {
    return tx(this.db, () => {
      if (this.activeTrip()) throw new AppError('VIAJE_ACTIVO', 'Ya tenés un viaje en curso.');
      const id = this.deps.uuid(), startedMs = this.deps.now();
      const s: TripStart = {
        id, truckId: n.truckId, driverId: n.driverId, plannedTripId: n.plannedTripId, startedAt: iso(startedMs), odometerStartKm: n.odometerStartKm,
        originPlaceId: n.originPlaceId, destinationPlaceId: n.destinationPlaceId, originText: text(n.originText, 200), destinationText: text(n.destinationText, 200),
        startLat: n.startFix?.lat ?? null, startLon: n.startFix?.lon ?? null,
        ...(n.destinationSpot && !n.destinationPlaceId && text(n.destinationText, 200) ? { destinationLat: n.destinationSpot.lat, destinationLon: n.destinationSpot.lon } : {}),
      };
      this.db.run(`INSERT INTO trips(id, driver_id, truck_id, plate, started_ms, odometer_start_km, origin, destination, start_fix_ms, active, payload)
        VALUES (?,?,?,?,?,?,?,?,?,1,?)`, id, n.driverId, n.truckId, n.plate, startedMs, n.odometerStartKm ?? 0, n.originLabel, n.destinationLabel, n.startFix?.t ?? n.afterMs ?? null, JSON.stringify(s));
      return this.trip(id)!;
    });
  }

  /** Viajes programados que ya se iniciaron acá: la lista descargada puede ser vieja. */
  usedPlannedIds(): Set<string> {
    return new Set(this.db.all<{ id: string }>(`SELECT json_extract(payload, '$.plannedTripId') AS id FROM trips WHERE json_extract(payload, '$.plannedTripId') IS NOT NULL`).map((r) => r.id));
  }

  /** Viaje que el servidor tiene en curso y este teléfono no conoce (reinstalación o cambio de equipo). Ya está guardado allá: su inicio no se reenvía. */
  adoptTrip(t: { id: string; driverId: string; truckId: string; plate: string; startedAt: string; odometerStartKm: number; origin: string | null; destination: string | null }): TripRow {
    return tx(this.db, () => {
      if (this.activeTrip()) throw new AppError('VIAJE_ACTIVO', 'Ya tenés un viaje en curso.');
      if (this.trip(t.id)) throw new AppError('VIAJE_CONOCIDO', 'Ese viaje ya está en el teléfono.');
      this.db.run(`INSERT INTO trips(id, driver_id, truck_id, plate, started_ms, odometer_start_km, origin, destination, active, adopted, payload, sync, synced_ms)
        VALUES (?,?,?,?,?,?,?,?,1,1,'{}',1,?)`, t.id, t.driverId, t.truckId, t.plate, Date.parse(t.startedAt), t.odometerStartKm, t.origin, t.destination, this.deps.now());
      return this.trip(t.id)!;
    });
  }

  finishTrip(tripId: string, odometerEndKm: number | null, notes: string | null): TripRow {
    return tx(this.db, () => {
      const t = this.trip(tripId);
      if (!t || t.active !== 1) throw new AppError('SIN_VIAJE', 'El viaje ya está finalizado.');
      const lastPoint = this.lastPoint(tripId)?.t_ms ?? 0;
      // El reloj del teléfono puede haberse atrasado durante el viaje: el fin nunca queda antes del inicio ni del último punto.
      const finishedMs = Math.max(this.deps.now(), t.started_ms, lastPoint);
      const f: TripFinish = { tripId, finishedAt: iso(finishedMs), odometerEndKm, notes: text(notes, 2000), lastSeq: t.last_seq };
      this.db.run('UPDATE trips SET active = NULL, finished_ms = ?, odometer_end_km = ? WHERE id = ?', finishedMs, odometerEndKm, tripId);
      this.db.run('INSERT INTO finishes(trip_id, payload) VALUES (?, ?)', tripId, JSON.stringify(f));
      return this.trip(tripId)!;
    });
  }

  // ───────── Puntos ─────────
  lastPoint(tripId: string): PointRow | null {
    return this.db.all<PointRow>('SELECT seq, t_ms, lat, lon, speed_mps, accuracy_m FROM points WHERE trip_id = ? ORDER BY seq DESC LIMIT 1', tripId)[0] ?? null;
  }
  points(tripId: string): PointRow[] {
    return this.db.all<PointRow>('SELECT seq, t_ms, lat, lon, speed_mps, accuracy_m FROM points WHERE trip_id = ? ORDER BY seq', tripId);
  }

  /** Viaje al que pertenece una ubicación. Android puede entregar tarde: lo capturado antes del fin se guarda igual. */
  tripForFix(t: number): TripRow | null {
    const active = this.activeTrip();
    // Recién iniciado, el sistema puede entregar una posición guardada de antes de salir. Se compara contra la hora GPS de la
    // primera posición, no contra el reloj del teléfono, y solo los primeros minutos: después nada se descarta por la hora.
    const stale = active?.start_fix_ms != null && t < active.start_fix_ms && Math.abs(this.deps.now() - active.started_ms) < 120_000;
    if (active && !stale) return active;
    const last = this.db.all<TripRow>('SELECT * FROM trips WHERE finished_ms IS NOT NULL ORDER BY finished_ms DESC LIMIT 1')[0];
    return last && t <= last.finished_ms! && t >= (last.start_fix_ms ?? last.started_ms) ? last : null;
  }

  /** Guarda puntos crudos en una transacción. Una ubicación repetida por el sistema no se duplica. Devuelve cuántas entraron. */
  addPoints(tripId: string, fixes: RawFix[], ctx: FixContext): number {
    return tx(this.db, () => {
      const t = this.trip(tripId);
      if (!t) throw new AppError('SIN_VIAJE', 'No existe el viaje.');
      let seq = t.last_seq, added = 0;
      for (const f of fixes) {
        const p: GpsPoint = {
          id: this.deps.uuid(), tripId, truckId: t.truck_id, seq: seq + 1, lat: f.lat, lon: f.lon, deviceTime: iso(f.t), accuracyM: f.accuracyM, speedMps: f.speedMps,
          headingDeg: f.headingDeg, altitudeM: f.altitudeM, source: ctx.source, batteryPct: ctx.batteryPct, online: ctx.online, mocked: f.mocked,
        };
        const n = this.db.run(`INSERT INTO points(id, trip_id, seq, t_ms, lat, lon, speed_mps, accuracy_m, payload) VALUES (?,?,?,?,?,?,?,?,?)
          ON CONFLICT(trip_id, t_ms, lat, lon) DO NOTHING`, p.id, tripId, p.seq, f.t, f.lat, f.lon, f.speedMps, f.accuracyM, JSON.stringify(p));
        if (n > 0) { seq++; added++; }
      }
      if (added) {
        this.db.run('UPDATE trips SET last_seq = ? WHERE id = ?', seq, tripId);
        // Si el fin todavía no se armó en un lote, su lastSeq incluye los puntos que llegaron tarde.
        this.db.run(`UPDATE finishes SET payload = json_set(payload, '$.lastSeq', ?) WHERE trip_id = ? AND sync = 0 AND batch_id IS NULL`, seq, tripId);
      }
      return added;
    });
  }

  /**
   * Distancia en vivo. Es un derivado de los puntos ya guardados: si la app muere entre el punto y el acumulador,
   * o si el estado guardado no sirve, se pone al día releyendo los puntos.
   */
  distanceM(tripId: string): number {
    const trip = this.trip(tripId);
    if (!trip) return 0;
    const cfg = this.tracking(), cfgKey = JSON.stringify(cfg);
    if (this.acc?.tripId !== tripId || this.acc.cfgKey !== cfgKey) {
      const saved = this.db.all<{ last_seq: number; snapshot: string }>('SELECT last_seq, snapshot FROM accumulators WHERE trip_id = ?', tripId)[0];
      let a: TrackAccumulator | null = null, lastSeq = 0;
      if (saved) try { a = new TrackAccumulator(cfg, JSON.parse(saved.snapshot)); lastSeq = saved.last_seq; } catch { a = null; }
      this.acc = { tripId, lastSeq, cfgKey, a: a ?? new TrackAccumulator(cfg) };
    }
    const acc = this.acc;
    if (trip.last_seq <= acc.lastSeq) return acc.a.distanceM;
    const rows = this.db.all<{ seq: number; payload: string }>('SELECT seq, payload FROM points WHERE trip_id = ? AND seq > ? ORDER BY seq', tripId, acc.lastSeq);
    for (const r of rows) { acc.a.push(JSON.parse(r.payload) as GpsPoint); acc.lastSeq = r.seq; }
    const d = acc.a.distanceM;
    tx(this.db, () => {
      this.db.run('INSERT INTO accumulators(trip_id, last_seq, snapshot) VALUES (?,?,?) ON CONFLICT(trip_id) DO UPDATE SET last_seq = excluded.last_seq, snapshot = excluded.snapshot', tripId, acc.lastSeq, JSON.stringify(acc.a.snapshot()));
      this.db.run('UPDATE trips SET distance_m = ? WHERE id = ?', d, tripId);
    });
    return d;
  }

  // ───────── Eventos ─────────
  addEvent(tripId: string, kind: DriverEventKind, note: string | null, atMs = this.deps.now()): DriverEvent {
    const p = this.lastPoint(tripId);
    const e: DriverEvent = { id: this.deps.uuid(), tripId, kind, occurredAt: iso(atMs), lat: p?.lat ?? null, lon: p?.lon ?? null, note: text(note, 2000) };
    this.db.run('INSERT INTO events(id, trip_id, kind, t_ms, payload) VALUES (?,?,?,?,?)', e.id, tripId, kind, atMs, JSON.stringify(e));
    return e;
  }
  /** Cambia el destino de un viaje en curso. Viaja como un evento más: sin señal se guarda y llega después. El inicio, que pudo haberse enviado, no se toca. */
  changeDestination(tripId: string, d: TripDestination, label: string): void {
    tx(this.db, () => {
      const p = this.lastPoint(tripId), at = this.deps.now(), name = text(label, 200) ?? 'Punto en el mapa';
      const e: DriverEvent = { id: this.deps.uuid(), tripId, kind: 'OBSERVACION', occurredAt: iso(at), lat: p?.lat ?? null, lon: p?.lon ?? null, note: `Nuevo destino: ${name}`, destination: { ...d, text: d.placeId ? null : name } };
      this.db.run('INSERT INTO events(id, trip_id, kind, t_ms, payload) VALUES (?,?,?,?,?)', e.id, tripId, e.kind, at, JSON.stringify(e));
      this.db.run('UPDATE trips SET destination = ? WHERE id = ?', name, tripId);
      this.set('destino', { tripId, d: { ...d, text: name } });
    });
  }
  movedTo(tripId: string): TripDestination | null { const m = this.get<{ tripId: string; d: TripDestination }>('destino'); return m?.tripId === tripId ? m.d : null; }
  events(tripId: string): (DriverEvent & { sync: number })[] {
    return this.db.all<{ payload: string; sync: number }>('SELECT payload, sync FROM events WHERE trip_id = ? ORDER BY t_ms DESC, rowid DESC', tripId).map((r) => ({ ...JSON.parse(r.payload) as DriverEvent, sync: r.sync }));
  }

  // ───────── Pendientes y rechazos ─────────
  /** Registros sin confirmar. Sin conductor, cuenta los de todos. */
  pendingCount(driverId?: string): number {
    const who = driverId ?? null;
    return this.db.all<{ n: number }>(`SELECT
      (SELECT count(*) FROM trips t WHERE t.sync = 0 AND (?1 IS NULL OR t.driver_id = ?1))
      + (SELECT count(*) FROM points x JOIN trips t ON t.id = x.trip_id WHERE x.sync = 0 AND (?1 IS NULL OR t.driver_id = ?1))
      + (SELECT count(*) FROM events x JOIN trips t ON t.id = x.trip_id WHERE x.sync = 0 AND (?1 IS NULL OR t.driver_id = ?1))
      + (SELECT count(*) FROM finishes x JOIN trips t ON t.id = x.trip_id WHERE x.sync = 0 AND (?1 IS NULL OR t.driver_id = ?1)) AS n`, who)[0]!.n;
  }
  rejected(limit = 200): Rejected[] {
    return this.db.all<Rejected>(`SELECT * FROM (
      SELECT 'trips' AS "table", id, id AS trip_id, plate, reject_code AS code, reject_msg AS message FROM trips WHERE sync = 2
      UNION ALL SELECT 'finishes', x.trip_id, x.trip_id, t.plate, x.reject_code, x.reject_msg FROM finishes x JOIN trips t ON t.id = x.trip_id WHERE x.sync = 2
      UNION ALL SELECT 'events', x.id, x.trip_id, t.plate, x.reject_code, x.reject_msg FROM events x JOIN trips t ON t.id = x.trip_id WHERE x.sync = 2
      UNION ALL SELECT 'points', x.id, x.trip_id, t.plate, x.reject_code, x.reject_msg FROM points x JOIN trips t ON t.id = x.trip_id WHERE x.sync = 2) LIMIT ?`, limit);
  }
  /** Decisión de una persona, después de que la oficina corrigió el motivo (por ejemplo, la asignación del camión). */
  retryRejected(): number {
    return tx(this.db, () => TABLES.reduce((n, t) => n + this.db.run(`UPDATE ${t} SET sync = 0, batch_id = NULL, reject_code = NULL, reject_msg = NULL WHERE sync = 2`), 0));
  }

  /**
   * Borra del teléfono solo puntos y eventos que el servidor confirmó, de viajes terminados con el fin también confirmado,
   * y pasada la retención. Lo pendiente y lo rechazado no se borra nunca. El viaje queda en el historial.
   */
  purge(retentionDays: number): number {
    const limit = this.deps.now() - Math.max(1, retentionDays) * 86_400_000;
    return tx(this.db, () => {
      const closed = `trip_id IN (SELECT t.id FROM trips t JOIN finishes f ON f.trip_id = t.id WHERE t.active IS NULL AND t.sync = 1 AND f.sync = 1 AND f.synced_ms < ?1
        AND NOT EXISTS (SELECT 1 FROM points p WHERE p.trip_id = t.id AND p.sync <> 1) AND NOT EXISTS (SELECT 1 FROM events e WHERE e.trip_id = t.id AND e.sync <> 1))`;
      const n = this.db.run(`DELETE FROM points WHERE sync = 1 AND synced_ms < ?1 AND ${closed}`, limit) + this.db.run(`DELETE FROM events WHERE sync = 1 AND synced_ms < ?1 AND ${closed}`, limit);
      this.db.run('DELETE FROM batches WHERE closed_ms < ?', limit);
      return n;
    });
  }
}
