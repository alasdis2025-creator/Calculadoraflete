import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { DEFAULT_TRACKING } from '@alas/core/types';
import type { SyncAck, SyncBatch, SyncReject } from '@alas/core/types';
import { prepare } from '../src/data/db.ts';
import type { Db, SqlValue } from '../src/data/db.ts';
import { Store } from '../src/data/store.ts';
import type { NewTrip, RawFix } from '../src/data/store.ts';
import { SyncEngine } from '../src/data/sync.ts';
import type { HttpReply } from '../src/data/sync.ts';

export function nodeDb(path = ':memory:'): Db {
  const d = new DatabaseSync(path);
  const db: Db = {
    exec: (sql) => d.exec(sql),
    run: (sql, ...p: SqlValue[]) => Number(d.prepare(sql).run(...p).changes),
    all: <T>(sql: string, ...p: SqlValue[]) => d.prepare(sql).all(...p) as T[],
    close: () => d.close(),
  };
  prepare(db);
  return db;
}

export const DRIVER = 'd0000000-0000-4000-8000-000000000001';
export const TRUCK = 'c0000000-0000-4000-8000-000000000001';
export const T0 = Date.parse('2026-12-01T10:00:00.000Z');
export class Clock { ms = T0; now = (): number => this.ms; add(s: number): void { this.ms += s * 1000; } }

export const newTrip = (o: Partial<NewTrip> = {}): NewTrip => ({
  driverId: DRIVER, truckId: TRUCK, plate: 'ABC123', plannedTripId: null, odometerStartKm: 1000, originPlaceId: null, destinationPlaceId: null,
  originText: 'Asunción', destinationText: 'Encarnación', originLabel: 'Asunción', destinationLabel: 'Encarnación', startFix: null, ...o,
});
/** 20 m/s hacia el sur: 0,0018° cada 10 s. */
export const fix = (i: number, o: Partial<RawFix> = {}): RawFix => ({ t: T0 + i * 10_000, lat: -25.3 - i * 0.0018, lon: -57.6, accuracyM: 8, speedMps: 20, headingDeg: 180, altitudeM: 100, mocked: false, ...o });
export const fixes = (from: number, n: number): RawFix[] => Array.from({ length: n }, (_, k) => fix(from + k));
export const CTX = { source: 'APP_ANDROID', batteryPct: 80, online: false } as const;

/** Servidor en memoria con las mismas reglas que services/api/src/sync.ts en lo que ve el teléfono. */
export class FakeServer {
  starts = new Map<string, unknown>(); points = new Map<string, { tripId: string | null; seq: number }>(); events = new Map<string, unknown>(); finishes = new Map<string, { lastSeq: number }>();
  received: SyncBatch[] = [];
  inFlight = 0; maxInFlight = 0;
  epoch: string | undefined;
  /** Se ejecuta antes de guardar; puede lanzar (sin red) o responder otra cosa. */
  before: ((b: SyncBatch) => HttpReply | void | Promise<HttpReply | void>) | null = null;
  /** Se ejecuta después de guardar; lanzar equivale a perder la respuesta. */
  after: ((b: SyncBatch) => void) | null = null;
  reject: ((id: string, part: string) => Omit<SyncReject, 'id'> | null) | null = null;
  /** Deja afuera de `acked` lo que devuelva false, sin rechazarlo. */
  save: ((id: string) => boolean) | null = null;

  post = async (raw: SyncBatch): Promise<HttpReply> => {
    this.inFlight++; this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      await new Promise((r) => setImmediate(r));
      const b = JSON.parse(JSON.stringify(raw)) as SyncBatch;
      if (b.points.length > 500 || b.events.length > 200 || b.starts.length > 20 || b.finishes.length > 20) return { status: 400, body: null };
      this.received.push(b);
      const early = await this.before?.(b);
      if (early) return early;
      const ack: SyncAck = { batchId: b.batchId, serverTime: new Date(T0).toISOString(), acked: { starts: [], points: [], events: [], finishes: [] }, rejected: [], config: DEFAULT_TRACKING, ...(this.epoch ? { epoch: this.epoch } : {}) };
      const put = (part: keyof SyncAck['acked'], id: string, tripId: string | null, store: Map<string, any>, v: unknown): void => {
        const r = this.reject?.(id, part);
        if (r) { ack.rejected.push({ id, ...r }); return; }
        if (this.save && !this.save(id)) return;
        if (part !== 'starts' && !this.starts.has(tripId!)) { ack.rejected.push({ id, code: 'VIAJE_DESCONOCIDO', message: 'Falta el inicio.', retryable: true }); return; }
        if (!store.has(id)) store.set(id, v);
        ack.acked[part].push(id);
      };
      for (const s of b.starts) put('starts', s.id, s.id, this.starts, s);
      for (const p of b.points) put('points', p.id, p.tripId, this.points, p);
      for (const e of b.events) put('events', e.id, e.tripId, this.events, e);
      for (const f of b.finishes) put('finishes', f.tripId, f.tripId, this.finishes, f);
      this.after?.(b);
      return { status: 200, body: ack };
    } finally { this.inFlight--; }
  };
}

export interface Phone { db: Db; store: Store; engine: SyncEngine; clock: Clock; session: { token: string; driverId: string } | null }
export function phone(server: FakeServer, o: { path?: string; clock?: Clock } = {}): Phone {
  const clock = o.clock ?? new Clock(), db = nodeDb(o.path);
  const store = new Store(db, { now: clock.now, uuid: randomUUID });
  const p: Phone = { db, store, clock, session: { token: 't1', driverId: DRIVER }, engine: null! };
  p.engine = new SyncEngine(store, { post: server.post, session: async () => p.session, onUnauthorized: async (t) => { if (p.session?.token === t) p.session = null; }, now: clock.now, uuid: randomUUID, rand: () => 0.5 });
  return p;
}
