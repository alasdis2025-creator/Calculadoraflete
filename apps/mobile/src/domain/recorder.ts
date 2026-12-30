import { nextIntervalS } from '@alas/core/gps';
import type { GpsState, TrackingConfig } from '@alas/core/types';
import { tx } from '../data/db.ts';
import type { FixContext, RawFix, Store, TripRow } from '../data/store.ts';

export interface PhoneState { permission: 'SIEMPRE' | 'EN_USO' | 'NEGADO' | null; servicesOn: boolean | null; online: boolean | null; batteryPct: number | null; charging: boolean;
  /** Solo se leen con la app a la vista. */ precise?: boolean | null; notif?: boolean | null; saver?: boolean | null; /** false: esta marca corta las apps y falta pasar por su ajuste. */ autostart?: boolean | null }
export const UNKNOWN_PHONE: PhoneState = { permission: null, servicesOn: null, online: null, batteryPct: null, charging: false };

/** Situación que ya se informó, para registrar cada cambio una sola vez. Vive en la base: sobrevive al cierre de la app. */
interface Noted { tripId: string; gpsLost: boolean; netLost: boolean; denied: boolean }

/**
 * Convierte lo que entrega el sistema en puntos y eventos guardados. GPS, internet y permiso son tres cosas distintas:
 * cada una tiene su estado y sus eventos.
 */
export class Recorder {
  phone: PhoneState = UNKNOWN_PHONE;
  /** Hora del teléfono en que llegó la última ubicación a este proceso. */
  lastFixAt: number | null = null;
  lastFix: RawFix | null = null;
  private readonly store: Store;
  private readonly bootMs: number;
  /** El proceso arrancó con un viaje en curso y todavía no se registró el corte. */
  private restarted: string | null;

  constructor(store: Store) {
    this.store = store;
    this.bootMs = store.deps.now();
    this.restarted = store.activeTrip()?.id ?? null;
  }

  /** Lo primero que hace es guardar. Cualquier otro paso viene después del commit. */
  record(fixes: RawFix[], ctx: Pick<FixContext, 'source'>): number {
    const usable = fixes.filter((f) => Number.isFinite(f.t) && Number.isFinite(f.lat) && Number.isFinite(f.lon)).sort((a, b) => a.t - b.t);
    if (!usable.length) return 0;
    const cfg = this.store.tracking();
    const byTrip = new Map<string, { trip: TripRow; before: number | null; prev: number | null; keep: RawFix[] }>();
    for (const f of usable) {
      const trip = this.store.tripForFix(f.t);
      if (!trip) continue;
      let g = byTrip.get(trip.id);
      if (!g) { const last = this.store.lastPoint(trip.id)?.t_ms ?? null; g = { trip, before: last, prev: last, keep: [] }; byTrip.set(trip.id, g); }
      if (worthKeeping(g.prev, f, this.phone, cfg)) { g.keep.push(f); g.prev = f.t; }
    }
    let added = 0;
    for (const g of byTrip.values()) added += this.store.addPoints(g.trip.id, g.keep, { source: ctx.source, batteryPct: this.phone.batteryPct, online: this.phone.online });

    const firstHere = this.lastFixAt === null;
    this.lastFixAt = this.store.deps.now();
    this.lastFix = usable.at(-1)!;
    for (const g of byTrip.values()) if (g.trip.active) this.afterFix(g.trip, g.before, g.keep[0]?.t ?? null, firstHere, cfg);
    return added;
  }

  /** Android no ejecuta nada mientras no hay señal con la pantalla bloqueada: el corte se detecta al volver y se anota con su hora real. */
  private afterFix(trip: TripRow, before: number | null, first: number | null, firstHere: boolean, cfg: TrackingConfig): void {
    this.noteRestart(before);
    const n = this.noted(trip.id);
    // El hueco que deja un cierre ya queda explicado por APP_REINICIADA: no es pérdida de GPS.
    const gap = !firstHere && before !== null && first !== null && first - before > cfg.gapS * 1000;
    if (!n.gpsLost && !gap) return;
    tx(this.store.db, () => {
      if (!n.gpsLost) this.store.addEvent(trip.id, 'GPS_PERDIDO', 'Detectado al volver la señal.', before!);
      this.store.addEvent(trip.id, 'GPS_RECUPERADO', null, first ?? this.store.deps.now());
      this.note({ ...n, gpsLost: false });
    });
  }

  /** Registra una sola vez por arranque que la app se había cerrado, y desde cuándo no hay registro. */
  noteRestart(lastPointMs?: number | null): void {
    const trip = this.store.activeTrip();
    if (!this.restarted || trip?.id !== this.restarted) { this.restarted = null; return; }
    const last = lastPointMs === undefined ? this.store.lastPoint(trip.id)?.t_ms ?? null : lastPointMs;
    const mins = last === null ? null : Math.max(0, Math.round((this.bootMs - last) / 60_000));
    this.store.addEvent(trip.id, 'APP_REINICIADA', last === null ? 'La app se cerró antes del primer punto.' : `Último punto antes del cierre: ${new Date(last).toISOString()} (${mins} min sin registro).`, this.bootMs);
    this.restarted = null;
  }

  /** Revisión periódica. La llaman la pantalla y la tarea; no depende de que lleguen ubicaciones. */
  check(phone: PhoneState): void {
    this.phone = phone;
    const trip = this.store.activeTrip();
    if (!trip) return;
    this.noteRestart();
    const n = this.noted(trip.id), next = { ...n }, now = this.store.deps.now();
    tx(this.store.db, () => {
      // Con el GPS apagado el permiso no se puede saber: iPhone lo informa como negado.
      if (phone.permission && phone.servicesOn !== false) {
        next.denied = phone.permission === 'NEGADO';
        if (next.denied && !n.denied) this.store.addEvent(trip.id, 'PERMISO_REVOCADO', 'El permiso de ubicación está desactivado.');
      }
      if (phone.online !== null) {
        next.netLost = !phone.online;
        if (next.netLost !== n.netLost) this.store.addEvent(trip.id, next.netLost ? 'RED_PERDIDA' : 'RED_RECUPERADA', null);
      }
      const silent = now - Math.max(this.lastFixAt ?? 0, this.bootMs, trip.started_ms) > this.store.tracking().gapS * 1000;
      if (!n.gpsLost && !next.denied && (phone.servicesOn === false || silent)) {
        next.gpsLost = true;
        this.store.addEvent(trip.id, 'GPS_PERDIDO', phone.servicesOn === false ? 'La ubicación del teléfono está apagada.' : null);
      }
      if (JSON.stringify(next) !== JSON.stringify(n)) this.note(next);
    });
  }

  gpsState(): GpsState {
    const cfg = this.store.tracking(), now = this.store.deps.now();
    if (this.phone.servicesOn === false || this.phone.permission === 'NEGADO') return 'SIN_SENAL';
    if (this.lastFixAt === null) return now - this.bootMs > cfg.gapS * 1000 ? 'SIN_SENAL' : 'DESCONOCIDO';
    if (now - this.lastFixAt > cfg.gapS * 1000) return 'SIN_SENAL';
    return this.lastFix?.accuracyM != null && this.lastFix.accuracyM > cfg.maxAccuracyM ? 'IMPRECISO' : 'OK';
  }

  private noted(tripId: string): Noted {
    const n = this.store.get<Noted>('noted');
    return n?.tripId === tripId ? n : { tripId, gpsLost: false, netLost: false, denied: false };
  }
  private note(n: Noted): void { this.store.set('noted', n); }
}

/**
 * El sistema entrega siempre al ritmo de movimiento (Android no deja cambiar el intervalo con la pantalla bloqueada),
 * así que el ritmo de detenido se aplica acá. La primera ubicación con velocidad entra en el acto.
 */
export function worthKeeping(prevMs: number | null, f: RawFix, phone: PhoneState, cfg: TrackingConfig): boolean {
  if (prevMs === null || f.t < prevMs) return true;
  const every = nextIntervalS({ speedKmh: f.speedMps === null ? null : f.speedMps * 3.6, accuracyM: f.accuracyM, batteryPct: phone.batteryPct, charging: phone.charging }, cfg);
  // Margen: el sistema no entrega con puntualidad exacta y no hay que saltear uno por un segundo.
  return f.t - prevMs >= every * 800;
}

/** Intervalo que se le pide al sistema: ritmo de movimiento, más espaciado solo con batería baja. */
export function systemIntervalS(phone: PhoneState, cfg: TrackingConfig): number {
  return Math.max(1, Math.round(nextIntervalS({ speedKmh: null, accuracyM: null, batteryPct: phone.batteryPct, charging: phone.charging }, cfg)));
}
