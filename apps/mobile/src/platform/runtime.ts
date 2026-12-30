import { randomUUID } from 'expo-crypto';
import * as Network from 'expo-network';
import type { Db } from '../data/db.ts';
import { AppError, Store } from '../data/store.ts';
import type { TripRow } from '../data/store.ts';
import { SyncEngine } from '../data/sync.ts';
import type { SyncOutcome } from '../data/sync.ts';
import { Recorder } from '../domain/recorder.ts';
import { call, http } from './api.ts';
import type { Bootstrap, ServerTrip } from './api.ts';
import { RETENTION_DAYS, SYNC_TIMEOUT_MS } from './config.ts';
import { openDb } from './database.ts';
import { isOnline, readPhone } from './phone.ts';
import { readSession, writeSession } from './secure.ts';
import type { Session } from './secure.ts';
import { remindUnsent } from './unsent.ts';

const SYNC_EVERY_MS = 30_000, PHONE_EVERY_MS = 10_000, BOOT_EVERY_MS = 5 * 60_000, BOOT_RETRY_MS = 60_000;

/** Todo lo que comparten la tarea en segundo plano y las pantallas. Hay uno por proceso. */
export class Runtime {
  readonly store: Store;
  readonly recorder: Recorder;
  readonly engine: SyncEngine;
  session: Session | null;
  private lastSyncMs = 0;
  private lastPhoneMs = 0;
  private bootTriedMs = 0;

  constructor(db: Db, session: Session | null) {
    const deps = { now: Date.now, uuid: randomUUID };
    this.session = session;
    this.store = new Store(db, deps);
    this.recorder = new Recorder(this.store);
    this.engine = new SyncEngine(this.store, {
      ...deps, rand: Math.random,
      post: (b, token) => http('POST', '/sync', { token, body: b, timeoutMs: SYNC_TIMEOUT_MS }),
      session: async () => (this.session?.token && this.session.user.driverId ? { token: this.session.token, driverId: this.session.user.driverId } : null),
      onUnauthorized: (token) => this.expire(token),
    });
    Network.addNetworkStateListener((n) => { void this.onNetwork(isOnline(n)); });
  }

  private async onNetwork(online: boolean | null): Promise<void> {
    const back = online === true && this.recorder.phone.online === false;
    this.recorder.check({ ...this.recorder.phone, online });
    if (back) await this.sync({ force: true });
  }

  /** `full`: también avisos y batería, que solo importan con la app a la vista. */
  async refreshPhone(full = false): Promise<void> {
    if (!full && Math.abs(Date.now() - this.lastPhoneMs) < PHONE_EVERY_MS) return;
    this.lastPhoneMs = Date.now();
    const p = await readPhone(full), { notif, saver, autostart } = this.recorder.phone; this.recorder.check({ notif, saver, autostart, ...p });
  }

  /** Sin `force` respeta el ritmo y la espera entre reintentos. Nunca lanza: un error de envío no puede frenar la captura. */
  async sync(o: { force?: boolean; budgetMs?: number } = {}): Promise<SyncOutcome> {
    if (!o.force && Math.abs(Date.now() - this.lastSyncMs) < SYNC_EVERY_MS) return 'ESPERANDO';
    this.lastSyncMs = Date.now();
    try {
      const r = await this.engine.sync(o);
      if (r === 'AL_DIA' && Date.now() - (this.store.get<number>('purged_ms') ?? 0) > 86_400_000) {
        this.store.purge(RETENTION_DAYS);
        this.store.set('purged_ms', Date.now());
      }
      return r;
    } catch (e) {
      console.warn('sync', e);
      return 'ERROR';
    } finally {
      await remindUnsent(!this.store.activeTrip() && this.store.pendingCount(this.session?.user.driverId ?? undefined) > 0).catch((e) => console.warn('aviso', e));
    }
  }

  // ───────── Sesión ─────────
  async login(username: string, password: string): Promise<void> {
    const s = await call<Session>('POST', '/auth/login', { body: { username, password, deviceId: this.engine.deviceId() } });
    const busy = this.store.activeTrip();
    const problem = s.user.role !== 'CONDUCTOR' || !s.user.driverId ? new AppError('NO_ES_CONDUCTOR', 'Tu usuario no es de conductor.')
      : busy && busy.driver_id !== s.user.driverId ? new AppError('VIAJE_DE_OTRO', `Otro conductor tiene un viaje en curso (${busy.plate}).`) : null;
    if (problem) { call('POST', '/auth/logout', { token: s.token, body: {} }).catch(() => {}); throw problem; }
    if (this.session?.user.id !== s.user.id) this.store.set('bootstrap', null);
    await writeSession(s);
    this.session = s;
    void this.sync({ force: true });
  }
  async acceptPrivacy(): Promise<void> {
    const s = this.session!;
    await this.authed('POST', '/auth/privacy-accept', {});
    this.session = { ...s, user: { ...s.user, privacyAcceptedAt: new Date().toISOString() } };
    await writeSession(this.session);
  }
  async logout(): Promise<void> {
    if (this.store.activeTrip()) throw new AppError('VIAJE_ACTIVO', 'Primero finalizá el viaje.');
    const token = this.session?.token;
    if (token) call('POST', '/auth/logout', { token, body: {} }).catch(() => {});
    await writeSession(null);
    this.session = null;
  }
  private async expire(token: string): Promise<void> {
    if (this.session?.token !== token) return;
    this.session = { ...this.session, token: null };
    await writeSession(this.session);
  }
  async authed<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const token = this.session?.token;
    if (!token) throw new AppError('SESION', 'Sesión vencida. Entrá de nuevo.');
    try { return await call<T>(method, path, { token, body }); } catch (e) {
      if (e instanceof AppError && e.code === 'SESION') await this.expire(token);
      throw e;
    }
  }

  // ───────── Datos del conductor ─────────
  /** Lo último descargado: sin señal se puede iniciar un viaje igual. */
  bootstrap(): (Bootstrap & { fetchedMs: number }) | null { return this.store.get('bootstrap'); }
  /** Un servidor viejo no lo dice y todavía exige el odómetro. */
  usesOdometer(): boolean { return this.bootstrap()?.odometer !== false; }
  async refreshBootstrap(): Promise<void> {
    this.bootTriedMs = Date.now();
    const b = await this.authed<Bootstrap>('GET', '/driver/bootstrap');
    this.store.set('bootstrap', { ...b, fetchedMs: Date.now() });
    this.store.set('tracking', b.config);
  }
  /** Con la app a la vista: camiones, viajes asignados y ajustes que cambió la oficina. Sin señal reintenta al minuto. */
  async freshen(back: boolean): Promise<void> {
    if (!this.session?.token || Math.abs(Date.now() - this.bootTriedMs) < BOOT_RETRY_MS) return;
    if (!back && Math.abs(Date.now() - (this.bootstrap()?.fetchedMs ?? 0)) < BOOT_EVERY_MS) return;
    await this.refreshBootstrap().catch(() => {});
  }
  /** Viaje en curso que está en el servidor pero no en este teléfono. */
  foreignTrip(): ServerTrip | null {
    const t = this.bootstrap()?.activeTrip ?? null;
    return t && !this.store.trip(t.id) && !this.store.activeTrip() ? t : null;
  }
  adopt(t: ServerTrip): TripRow {
    return this.store.adoptTrip({ id: t.id, driverId: t.driverId, truckId: t.truckId, plate: t.plate, startedAt: t.startedAt!, odometerStartKm: t.odometerStartKm ?? 0, origin: t.originName, destination: t.destinationName });
  }
}

let current: Promise<Runtime> | null = null;
/** Si la base no se pudo abrir, la próxima llamada lo intenta de nuevo. */
export function getRuntime(): Promise<Runtime> {
  current ??= Promise.all([openDb(), readSession()]).then(([db, s]) => new Runtime(db, s)).catch((e) => { current = null; throw e; });
  return current;
}
