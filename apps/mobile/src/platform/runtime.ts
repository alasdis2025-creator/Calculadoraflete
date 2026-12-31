import { randomUUID } from 'expo-crypto';
import * as Network from 'expo-network';
import type { Db } from '../data/db.ts';
import { AppError, Store } from '../data/store.ts';
import type { TripRow } from '../data/store.ts';
import { SyncEngine } from '../data/sync.ts';
import type { SyncOutcome } from '../data/sync.ts';
import { OfflineDoor } from '../domain/offline-login.ts';
import { isOffice, panelProblem } from '../domain/panel.ts';
import { Recorder } from '../domain/recorder.ts';
import { call, http } from './api.ts';
import type { Bootstrap, ServerTrip } from './api.ts';
import { RETENTION_DAYS, SYNC_TIMEOUT_MS } from './config.ts';
import { openDb } from './database.ts';
import { link } from './link.ts';
import { native } from './native.ts';
import { isOnline, readPhone } from './phone.ts';
import { newSalt, readSession, vault, writeSession } from './secure.ts';
import type { Session, User } from './secure.ts';
import { remindUnsent } from './unsent.ts';

const SYNC_EVERY_MS = 30_000, PHONE_EVERY_MS = 10_000, BOOT_EVERY_MS = 5 * 60_000, BOOT_RETRY_MS = 60_000, LINK_EVERY_MS = 20_000, LOGIN_MS = 12_000, ROUNDS = 310_000;

/** Todo lo que comparten la tarea en segundo plano y las pantallas. Hay uno por proceso. */
export class Runtime {
  readonly store: Store;
  readonly recorder: Recorder;
  readonly engine: SyncEngine;
  session: Session | null;
  private lastSyncMs = 0;
  private lastPhoneMs = 0;
  private bootTriedMs = 0;
  private readonly door = new OfflineDoor<User>({ vault, salt: newSalt, now: Date.now, derive: async (p, s) => (await native?.derivar?.(p, s, ROUNDS).catch(() => null)) ?? null });
  /** Para confirmarse cuando vuelva el servidor. Solo en memoria: si la app se cierra, se pide de nuevo. */
  private secret: { username: string; password: string } | null = null;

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
    if (online === false) link.heard(false);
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
    // Entró sin servidor: también con la pantalla apagada se confirma y recién ahí envía.
    if (this.session?.offline) { await this.checkLink(); await this.confirm(); }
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

  /** ¿Está el servidor? Aprovecha lo último que contestó y pregunta solo si pasó un rato. true: acaba de volver. */
  async checkLink(): Promise<boolean> {
    const was = link.up();
    if (was !== true || Math.abs(Date.now() - link.at()) > LINK_EVERY_MS) await http('GET', '/health', { timeoutMs: 8_000 }).catch(() => link.heard(false));
    return was === false && link.up() === true;
  }

  // ───────── Sesión ─────────
  private ask(username: string, password: string): Promise<Session> { return call<Session>('POST', '/auth/login', { body: { username, password, deviceId: this.engine.deviceId() }, timeoutMs: LOGIN_MS }); }
  async login(username: string, password: string): Promise<void> {
    let s: Session;
    try { s = await this.ask(username, password); } catch (e) {
      const code = e instanceof AppError ? e.code : '';
      // La cambiaron: con la vieja tampoco se entra sin servidor.
      if (code === 'CREDENCIALES' && (await this.door.enter(username, password)).ok) await this.door.close(username);
      if (code !== 'SIN_RED') throw e;
      const had = await this.door.enter(username, password);
      if (!had.ok) throw had.why === 'CLAVE' ? new AppError('CREDENCIALES', 'Usuario o contraseña incorrectos.') : new AppError('SIN_RED', 'La primera vez en este teléfono hace falta conexión.');
      s = { token: null, offline: true, expiresAt: '', user: had.user };
    }
    await this.admit(s);
    const office = isOffice(s.user); this.handed = office ? { username, password } : null;
    if (s.offline) { this.secret = office ? null : { username, password }; return; }
    this.secret = null;
    await this.door.enroll(username, password, s.user).catch((e) => console.warn('puerta', e));
    if (!office) void this.sync({ force: true });
  }
  /** Para el panel, una sola vez: con la contraseña abre lo que esa persona vio la última vez, sin servidor. */
  handOver(): { username: string; password: string } | null { const x = this.handed; this.handed = null; return x; }
  private handed: { username: string; password: string } | null = null;
  /** La página del panel renovó su sesión, o la cerró. `vencida`: queda el nombre puesto para volver a entrar. */
  async panelSession(s: Session | null, expired = false): Promise<void> {
    const was = this.session; if (!was || !isOffice(was.user)) return;
    this.session = s ?? (expired ? { token: null, expiresAt: '', user: was.user } : null);
    await writeSession(this.session);
  }
  /** Volvió el servidor: quien entró sin él se confirma solo. Mientras tanto nada se pierde: queda guardado. */
  async confirm(): Promise<void> {
    const was = this.session;
    // El panel se confirma solo, desde su propia página.
    if (!was?.offline || isOffice(was.user) || link.up() !== true) return;
    const again = async () => { this.session = { token: null, expiresAt: '', user: was.user }; await writeSession(this.session); };
    if (!this.secret) { await again(); return; }
    const { username, password } = this.secret;
    try {
      const s = await this.ask(username, password);
      if (this.session !== was) return;
      await this.admit(s); this.secret = null;
      await this.door.enroll(username, password, s.user).catch((e) => console.warn('puerta', e));
    } catch (e) {
      if ((e instanceof AppError && e.code === 'SIN_RED') || this.session !== was) return;
      await this.door.close(username); this.secret = null; await again();
    }
  }
  private async admit(s: Session): Promise<void> {
    const busy = this.store.activeTrip();
    const problem = isOffice(s.user) ? panelProblem(native?.visor?.() ?? null) : !s.user.driverId ? new AppError('NO_ES_CONDUCTOR', 'Tu usuario no tiene un conductor asignado.') : null;
    const other =       busy && busy.driver_id !== s.user.driverId ? new AppError('VIAJE_DE_OTRO', `Otro conductor tiene un viaje en curso (${busy.plate}).`) : null;
    if (problem ?? other) { if (s.token) call('POST', '/auth/logout', { token: s.token, body: {} }).catch(() => {}); throw problem ?? other; }
    await writeSession(s);
    this.session = s;
  }
  async acceptPrivacy(): Promise<void> {
    const s = this.session!;
    await this.authed('POST', '/auth/privacy-accept', {});
    this.session = { ...s, user: { ...s.user, privacyAcceptedAt: new Date().toISOString() } };
    await writeSession(this.session);
    await this.door.update(s.user.username, this.session.user).catch(() => {});
  }
  async logout(): Promise<void> {
    if (this.store.activeTrip()) throw new AppError('VIAJE_ACTIVO', 'Primero finalizá el viaje.');
    const token = this.session?.token;
    if (token) call('POST', '/auth/logout', { token, body: {} }).catch(() => {});
    await writeSession(null);
    this.session = null; this.secret = null;
  }
  private async expire(token: string): Promise<void> {
    if (this.session?.token !== token) return;
    this.session = { ...this.session, token: null };
    await writeSession(this.session);
  }
  async authed<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const token = this.session?.token;
    if (!token && this.session?.offline) throw new AppError('SIN_RED', 'No disponible por el momento. Probá en un rato.');
    if (!token) throw new AppError('SESION', 'Sesión vencida. Entrá de nuevo.');
    try { return await call<T>(method, path, { token, body }); } catch (e) {
      if (e instanceof AppError && e.code === 'SESION') await this.expire(token);
      throw e;
    }
  }

  // ───────── Datos del conductor ─────────
  /** Lo último descargado: sin señal se puede iniciar un viaje igual. */
  bootstrap(): (Bootstrap & { fetchedMs: number }) | null {
    // Cada conductor conserva lo suyo: al entrar sin servidor encuentra sus camiones. Las versiones anteriores guardaban uno solo.
    const who = this.session?.user.driverId; if (!who) return null;
    const own = this.store.get<Bootstrap & { fetchedMs: number }>(`bootstrap:${who}`); if (own) return own;
    const old = this.store.get<Bootstrap & { fetchedMs: number }>('bootstrap'); return old?.driver.id === who ? old : null;
  }
  /** Un servidor viejo no lo dice y todavía exige el odómetro. */
  usesOdometer(): boolean { return this.bootstrap()?.odometer !== false; }
  async refreshBootstrap(): Promise<void> {
    this.bootTriedMs = Date.now();
    const b = await this.authed<Bootstrap>('GET', '/driver/bootstrap');
    this.store.set(`bootstrap:${b.driver.id}`, { ...b, fetchedMs: Date.now() });
    this.store.set('tracking', b.config);
  }
  /** Con la app a la vista: camiones, viajes asignados y ajustes que cambió la oficina. Sin señal reintenta al minuto. */
  async freshen(back: boolean): Promise<void> {
    if (!this.session?.token || !this.session.user.driverId || Math.abs(Date.now() - this.bootTriedMs) < BOOT_RETRY_MS) return;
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
