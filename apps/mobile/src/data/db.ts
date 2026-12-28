import { AppError } from './error.ts';

/** Puerto mínimo de SQLite. Lo implementan expo-sqlite (teléfono) y node:sqlite (tests). Síncrono a propósito: una transacción no se puede entrelazar con otra. */
export type SqlValue = string | number | null;
export interface Db {
  exec(sql: string): void;
  /** Devuelve filas modificadas. */
  run(sql: string, ...params: SqlValue[]): number;
  all<T>(sql: string, ...params: SqlValue[]): T[];
  close(): void;
}

const depth = new WeakMap<Db, number>();

/** BEGIN IMMEDIATE: toma el turno de escritura al empezar, no a mitad de camino. Admite anidar. */
export function tx<T>(db: Db, fn: () => T): T {
  const d = depth.get(db) ?? 0;
  if (d > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  depth.set(db, 1);
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* SQLite ya la deshizo (p. ej. disco lleno) */ }
    throw e;
  } finally {
    depth.set(db, 0);
  }
}

/** FULL + WAL: cada commit llega al disco; un corte de batería no se lleva puntos ya confirmados. */
const PRAGMAS = `
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = FULL;
  PRAGMA fullfsync = ON;
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;`;

// sync: 0 pendiente · 1 confirmado por el servidor · 2 rechazado sin reintento (se conserva)
const MIGRATIONS: string[] = [`
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE trips (
    id TEXT PRIMARY KEY,
    driver_id TEXT NOT NULL,
    truck_id TEXT NOT NULL,
    plate TEXT NOT NULL,
    started_ms INTEGER NOT NULL,
    finished_ms INTEGER,
    odometer_start_km REAL NOT NULL,
    odometer_end_km REAL,
    origin TEXT, destination TEXT,
    start_fix_ms INTEGER,
    active INTEGER CHECK (active = 1),
    last_seq INTEGER NOT NULL DEFAULT 0,
    distance_m REAL NOT NULL DEFAULT 0,
    adopted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    sync INTEGER NOT NULL DEFAULT 0, batch_id TEXT, synced_ms INTEGER, reject_code TEXT, reject_msg TEXT
  );
  CREATE UNIQUE INDEX one_active_trip ON trips(active) WHERE active = 1;
  CREATE TABLE points (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL REFERENCES trips(id),
    seq INTEGER NOT NULL,
    t_ms INTEGER NOT NULL,
    lat REAL NOT NULL, lon REAL NOT NULL,
    speed_mps REAL, accuracy_m REAL,
    payload TEXT NOT NULL,
    sync INTEGER NOT NULL DEFAULT 0, batch_id TEXT, synced_ms INTEGER, reject_code TEXT, reject_msg TEXT,
    UNIQUE (trip_id, seq),
    UNIQUE (trip_id, t_ms, lat, lon)
  );
  CREATE INDEX points_pending ON points(trip_id, seq) WHERE sync = 0;
  CREATE INDEX points_batch ON points(batch_id) WHERE batch_id IS NOT NULL;
  CREATE TABLE events (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL REFERENCES trips(id),
    kind TEXT NOT NULL,
    t_ms INTEGER NOT NULL,
    payload TEXT NOT NULL,
    sync INTEGER NOT NULL DEFAULT 0, batch_id TEXT, synced_ms INTEGER, reject_code TEXT, reject_msg TEXT
  );
  CREATE INDEX events_pending ON events(trip_id) WHERE sync = 0;
  CREATE TABLE finishes (
    trip_id TEXT PRIMARY KEY REFERENCES trips(id),
    payload TEXT NOT NULL,
    sync INTEGER NOT NULL DEFAULT 0, batch_id TEXT, synced_ms INTEGER, reject_code TEXT, reject_msg TEXT
  );
  CREATE TABLE accumulators (trip_id TEXT PRIMARY KEY REFERENCES trips(id), last_seq INTEGER NOT NULL, snapshot TEXT NOT NULL);
  CREATE TABLE batches (
    id TEXT PRIMARY KEY, driver_id TEXT NOT NULL, created_ms INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
    closed_ms INTEGER, outcome TEXT
  );
  CREATE UNIQUE INDEX one_open_batch ON batches(driver_id) WHERE closed_ms IS NULL;
`];

export function prepare(db: Db): void {
  db.exec(PRAGMAS);
  tx(db, () => {
    const v = db.all<{ user_version: number }>('PRAGMA user_version')[0]!.user_version;
    if (v > MIGRATIONS.length) throw new AppError('VERSION', 'Actualizá la app.');
    for (let i = v; i < MIGRATIONS.length; i++) db.exec(MIGRATIONS[i]!);
    db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`);
  });
}
