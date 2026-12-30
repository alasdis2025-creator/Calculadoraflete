import { retryDelayS } from '@alas/core/gps';
import type { DriverEvent, GpsPoint, SyncAck, SyncBatch, TripFinish, TripStart } from '@alas/core/types';
import { tx } from './db.ts';
import type { Store } from './store.ts';

/** Límites de `POST /v1/sync`. */
export const LIMITS = { starts: 20, points: 500, events: 200, finishes: 20 };
const LEASE_MS = 60_000;

export interface HttpReply { status: number; body: unknown }
export interface SyncDeps {
  /** Lanza si no hubo respuesta. Tiene que cortar antes de LEASE_MS. */
  post(batch: SyncBatch, token: string): Promise<HttpReply>;
  session(): Promise<{ token: string; driverId: string } | null>;
  /** El servidor rechazó el token. No borra datos: solo pide iniciar sesión. */
  onUnauthorized(token: string): Promise<void>;
  now(): number;
  uuid(): string;
  rand(): number;
}
export type SyncOutcome = 'AL_DIA' | 'PARCIAL' | 'ESPERANDO' | 'OCUPADO' | 'SIN_SESION' | 'SIN_RED' | 'ERROR';
export interface SyncState { attempt: number; nextAtMs: number; lastError: string | null; lastContactMs: number | null; clockSkewS: number | null }
const IDLE: SyncState = { attempt: 0, nextAtMs: 0, lastError: null, lastContactMs: null, clockSkewS: null };

type Built = { id: string; tripIds: string[]; batch: Omit<SyncBatch, 'sentAt' | 'pendingAfter'>; size: number };
const PARTS = [['starts', 'trips', 'id'], ['points', 'points', 'id'], ['events', 'events', 'id'], ['finishes', 'finishes', 'trip_id']] as const;

/**
 * Envía la cola. Reglas que no se rompen:
 * - Solo se marca confirmado lo que figura en `acked` y pertenece al lote enviado.
 * - Un lote queda abierto hasta tener respuesta: sin respuesta se reenvía con el mismo id y los mismos registros.
 * - Un solo envío a la vez, también entre la tarea en segundo plano y la pantalla (turno guardado en la base).
 */
export class SyncEngine {
  private readonly store: Store;
  private readonly deps: SyncDeps;
  private readonly owner: string;
  private running: Promise<SyncOutcome> | null = null;
  constructor(store: Store, deps: SyncDeps) { this.store = store; this.deps = deps; this.owner = deps.uuid(); }

  state(): SyncState { return { ...IDLE, ...this.store.get<SyncState>('sync') }; }
  private patch(p: Partial<SyncState>): void { this.store.set('sync', { ...this.state(), ...p }); }

  /** `force`: lo pidió la persona o volvió la conexión; no espera el próximo reintento. `budgetMs`: tiempo máximo para empezar otro lote. */
  sync(o: { force?: boolean; budgetMs?: number } = {}): Promise<SyncOutcome> {
    this.running ??= this.run(o).finally(() => { this.running = null; });
    return this.running;
  }

  private async run(o: { force?: boolean; budgetMs?: number }): Promise<SyncOutcome> {
    const started = this.deps.now();
    if (!o.force) {
      const wait = this.state().nextAtMs - started;
      // Una espera mayor al máximo configurado es un reloj que cambió, no un reintento pendiente.
      if (wait > 0 && wait <= this.store.tracking().syncRetryMaxS * 1000) return 'ESPERANDO';
    }
    const ses = await this.deps.session();
    if (!ses) return 'SIN_SESION';
    if (!this.lease()) return 'OCUPADO';
    try {
      for (;;) {
        const b = this.build(ses.driverId);
        if (!b) return 'AL_DIA';
        const r = await this.send(b, ses);
        if (r !== 'OK') return r;
        if (this.deps.now() - started > (o.budgetMs ?? Infinity)) return this.store.pendingCount(ses.driverId) ? 'PARCIAL' : 'AL_DIA';
        if (!this.lease()) return 'OCUPADO';
      }
    } finally {
      this.release();
    }
  }

  private lease(): boolean {
    return tx(this.store.db, () => {
      const l = this.store.get<{ owner: string; untilMs: number }>('sync_lease'), now = this.deps.now();
      if (l && l.owner !== this.owner && l.untilMs > now && l.untilMs <= now + LEASE_MS) return false;
      this.store.set('sync_lease', { owner: this.owner, untilMs: now + LEASE_MS });
      return true;
    });
  }
  private release(): void {
    tx(this.store.db, () => { if (this.store.get<{ owner: string }>('sync_lease')?.owner === this.owner) this.store.set('sync_lease', null); });
  }

  /** Retoma el lote abierto o arma uno: inicios, después puntos y eventos, y el fin solo cuando no queda nada del viaje fuera del lote. */
  private build(driverId: string): Built | null {
    const { db } = this.store;
    return tx(db, () => {
      const open = db.all<{ id: string }>('SELECT id FROM batches WHERE driver_id = ? AND closed_ms IS NULL', driverId)[0];
      if (open) {
        const b = this.read(open.id);
        if (b.size) return b;
        this.close(open.id, 'VACIO');
      }
      const id = this.deps.uuid();
      let room = this.store.get<number>('batch_room') ?? Infinity;
      const take = (max: number, sql: (n: number) => number) => { const n = Math.min(room, max); if (n > 0) room -= sql(n); };
      take(LIMITS.starts, (n) => db.run('UPDATE trips SET batch_id = ?1 WHERE id IN (SELECT id FROM trips WHERE sync = 0 AND driver_id = ?2 ORDER BY started_ms LIMIT ?3)', id, driverId, n));
      // Un viaje cuyo inicio fue rechazado conserva sus puntos en el teléfono: enviarlos solo los haría rechazar también.
      const ready = 'SELECT id FROM trips WHERE driver_id = ?2 AND (sync = 1 OR batch_id = ?1)';
      take(LIMITS.points, (n) => db.run(`UPDATE points SET batch_id = ?1 WHERE id IN (SELECT p.id FROM points p JOIN trips t ON t.id = p.trip_id
        WHERE p.sync = 0 AND t.id IN (${ready}) ORDER BY t.started_ms, p.seq LIMIT ?3)`, id, driverId, n));
      take(LIMITS.events, (n) => db.run(`UPDATE events SET batch_id = ?1 WHERE id IN (SELECT e.id FROM events e JOIN trips t ON t.id = e.trip_id
        WHERE e.sync = 0 AND t.id IN (${ready}) ORDER BY e.t_ms LIMIT ?3)`, id, driverId, n));
      take(LIMITS.finishes, (n) => db.run(`UPDATE finishes SET batch_id = ?1 WHERE trip_id IN (SELECT f.trip_id FROM finishes f WHERE f.sync = 0 AND f.trip_id IN (${ready})
        AND NOT EXISTS (SELECT 1 FROM points p WHERE p.trip_id = f.trip_id AND p.sync = 0 AND p.batch_id IS NOT ?1)
        AND NOT EXISTS (SELECT 1 FROM events e WHERE e.trip_id = f.trip_id AND e.sync = 0 AND e.batch_id IS NOT ?1) LIMIT ?3)`, id, driverId, n));
      const b = this.read(id);
      if (!b.size) return null;
      db.run('INSERT INTO batches(id, driver_id, created_ms) VALUES (?,?,?)', id, driverId, this.deps.now());
      return b;
    });
  }

  private read(batchId: string): Built {
    const { db } = this.store;
    const rows = <T>(sql: string): T[] => db.all<{ payload: string }>(sql, batchId).map((r) => JSON.parse(r.payload) as T);
    const starts = rows<TripStart>('SELECT payload FROM trips WHERE batch_id = ? AND sync = 0 ORDER BY started_ms');
    const points = rows<GpsPoint>('SELECT payload FROM points WHERE batch_id = ? AND sync = 0 ORDER BY trip_id, seq');
    const events = rows<DriverEvent>('SELECT payload FROM events WHERE batch_id = ? AND sync = 0 ORDER BY t_ms, id');
    const finishes = rows<TripFinish>('SELECT payload FROM finishes WHERE batch_id = ? AND sync = 0 ORDER BY trip_id');
    const tripIds = [...new Set([...points.map((p) => p.tripId!), ...events.map((e) => e.tripId), ...finishes.map((f) => f.tripId)])];
    return { id: batchId, tripIds, size: starts.length + points.length + events.length + finishes.length, batch: { batchId, deviceId: this.deviceId(), starts, points, events, finishes } };
  }

  deviceId(): string {
    const known = this.store.get<string>('device_id');
    if (known) return known;
    const id = this.deps.uuid();
    this.store.set('device_id', id);
    return id;
  }

  /** Deja un viaje entero como si nunca se hubiera mandado. Lo rechazado queda como está. */
  private again(tripId: string): void {
    this.store.db.run('UPDATE trips SET sync = 0, batch_id = NULL WHERE id = ? AND sync = 1', tripId);
    for (const t of ['points', 'events', 'finishes']) this.store.db.run(`UPDATE ${t} SET sync = 0, batch_id = NULL WHERE trip_id = ? AND sync = 1`, tripId);
  }

  private close(batchId: string, outcome: string): void {
    const { db } = this.store;
    for (const [, table] of PARTS) db.run(`UPDATE ${table} SET batch_id = NULL WHERE batch_id = ? AND sync = 0`, batchId);
    db.run('UPDATE batches SET closed_ms = ?, outcome = ? WHERE id = ?', this.deps.now(), outcome, batchId);
  }

  private async send(b: Built, ses: { token: string; driverId: string }): Promise<'OK' | SyncOutcome> {
    const { db } = this.store;
    db.run('UPDATE batches SET attempts = attempts + 1 WHERE id = ?', b.id);
    let reply: HttpReply;
    try {
      reply = await this.deps.post({ ...b.batch, sentAt: new Date(this.deps.now()).toISOString(), pendingAfter: this.store.pendingCount(ses.driverId) - b.size }, ses.token);
    } catch {
      return this.fail('SIN_RED', 'Sin conexión.');
    }
    if (reply.status === 401) {
      await this.deps.onUnauthorized(ses.token);
      this.patch({ lastError: 'Sesión vencida.' });
      return 'SIN_SESION';
    }
    if (reply.status === 400 || reply.status === 413 || reply.status === 422) return this.shrink(b, reply);
    if (reply.status !== 200) return this.fail('ERROR', serverMessage(reply));
    const ack = reply.body;
    // Un 200 que no es nuestro (portal cautivo de un wifi, por ejemplo) no confirma nada.
    if (!isAck(ack, b.id)) return this.fail('SIN_RED', 'Esta red bloquea el envío.');
    return this.apply(b, ack);
  }

  private apply(b: Built, ack: SyncAck): 'OK' | SyncOutcome {
    const { db } = this.store, now = this.deps.now();
    const done = tx(db, () => {
      let progress = 0;
      for (const [part, table, key] of PARTS) {
        progress += db.run(`UPDATE ${table} SET sync = 1, synced_ms = ?1, reject_code = NULL, reject_msg = NULL WHERE batch_id = ?2 AND sync = 0 AND ${key} IN (SELECT value FROM json_each(?3))`, now, b.id, JSON.stringify(ack.acked[part]));
      }
      const waiting: string[] = [];
      for (const r of ack.rejected) {
        if (r.retryable) { waiting.push(r.message); continue; }
        for (const [part, table, key] of PARTS) {
          // El inicio y el fin comparten el id del viaje: el rechazo es de la parte que no figura confirmada.
          if (ack.acked[part].includes(r.id)) continue;
          progress += db.run(`UPDATE ${table} SET sync = 2, reject_code = ?, reject_msg = ? WHERE batch_id = ? AND sync = 0 AND ${key} = ?`, r.code, r.message, b.id, r.id);
        }
      }
      // El servidor no conoce un viaje que ya había confirmado (por ejemplo, restauraron una copia): se vuelve a enviar el inicio.
      const lost = ack.rejected.filter((r) => r.retryable && r.code === 'VIAJE_DESCONOCIDO').map((r) => r.id);
      if (lost.length) {
        const trips = db.all<{ id: string; adopted: number }>(`SELECT id, adopted FROM trips WHERE sync = 1 AND id IN (
          SELECT trip_id FROM points WHERE id IN (SELECT value FROM json_each(?1)) UNION SELECT trip_id FROM events WHERE id IN (SELECT value FROM json_each(?1)) UNION SELECT value FROM json_each(?1))`, JSON.stringify(lost));
        for (const t of trips) {
          // Con el inicio solo no alcanza: lo ya confirmado tampoco está más allá. El servidor descarta lo repetido por su id.
          if (!t.adopted) this.again(t.id);
          // Empezó en otro teléfono y acá no está su inicio: se aparta, a la vista, para que no frene los viajes que siguen.
          else for (const table of ['points', 'events', 'finishes']) progress += db.run(`UPDATE ${table} SET sync = 2, reject_code = 'VIAJE_DESCONOCIDO', reject_msg = 'El servidor ya no tiene este viaje.' WHERE sync = 0 AND trip_id = ?`, t.id);
        }
      }
      this.close(b.id, `confirmados ${Object.values(ack.acked).reduce((n, a) => n + a.length, 0)}, rechazados ${ack.rejected.length}`);
      // La base del servidor volvió a una copia: se manda de nuevo todo lo que este teléfono todavía guarda.
      if (ack.epoch) {
        const known = this.store.get<string>('epoch');
        if (known !== ack.epoch) { this.store.set('epoch', ack.epoch); if (known || this.store.get<boolean>('epoch_ready')) for (const t of db.all<{ id: string }>('SELECT id FROM trips WHERE sync = 1 AND adopted = 0')) this.again(t.id); }
      }
      this.store.set('epoch_ready', true);
      this.store.set('tracking', ack.config);
      if (progress) this.store.set('quarantined', null);
      const room = this.store.get<number>('batch_room');
      if (room) this.store.set('batch_room', room * 2 >= LIMITS.points ? null : room * 2);
      const skew = Math.round((now - Date.parse(ack.serverTime)) / 1000);
      this.patch({ lastContactMs: now, clockSkewS: Number.isFinite(skew) ? skew : null, ...(progress ? { attempt: 0, nextAtMs: 0, lastError: null } : {}) });
      return { progress, why: waiting[0] };
    });
    // Sin avance no se insiste en el acto: evitaría que el teléfono y el servidor giren en vacío.
    return done.progress ? 'OK' : this.fail('ERROR', done.why ?? 'Envío sin confirmar.');
  }

  /** El servidor no pudo leer el lote entero. Se achica hasta aislar el registro que lo rompe, para que uno solo no frene a los demás. */
  private shrink(b: Built, reply: HttpReply): 'OK' | SyncOutcome {
    const n = this.store.get<number>('quarantined') ?? 0;
    const isolated = b.size === 1 && !b.batch.starts.length && !b.batch.finishes.length && n < 3;
    tx(this.store.db, () => {
      if (isolated) {
        for (const t of ['points', 'events']) this.store.db.run(`UPDATE ${t} SET sync = 2, reject_code = 'LOTE_INVALIDO', reject_msg = ? WHERE batch_id = ? AND sync = 0`, serverMessage(reply), b.id);
        this.store.set('quarantined', n + 1);
        this.store.set('batch_room', null);
      } else if (b.size > 1) this.store.set('batch_room', Math.floor(b.size / 2));
      this.close(b.id, `HTTP ${reply.status}`);
    });
    return isolated || b.size > 1 ? 'OK' : this.fail('ERROR', serverMessage(reply));
  }

  private fail(kind: 'SIN_RED' | 'ERROR', message: string): SyncOutcome {
    const s = this.state();
    this.patch({ attempt: s.attempt + 1, nextAtMs: this.deps.now() + retryDelayS(s.attempt, this.store.tracking(), this.deps.rand()) * 1000, lastError: message });
    return kind;
  }
}

function serverMessage(r: HttpReply): string {
  const m = (r.body as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof m === 'string' ? m.slice(0, 300) : `Error del servidor (${r.status}).`;
}

function isAck(b: unknown, batchId: string): b is SyncAck {
  const a = b as Partial<SyncAck> | null;
  return typeof a === 'object' && a !== null && a.batchId === batchId && typeof a.config === 'object' && a.config !== null && Array.isArray(a.rejected)
    && !!a.acked && [a.acked.starts, a.acked.points, a.acked.events, a.acked.finishes].every(Array.isArray);
}
