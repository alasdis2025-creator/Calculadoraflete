import { DEFAULT_TRACKING, DEFAULT_VALIDATION } from '@alas/core/types';
import type { TrackingConfig, ValidationConfig } from '@alas/core/types';
import type { RoutingProvider } from '@alas/routing';
import type { Db, Q } from './db.ts';
import type { Me } from './auth.ts';
import type { Fix, Step } from './roads.ts';

export interface AlertConfig { offlineMin: number; syncLateMin: number; gpsLostMin: number; maxTripHours: number; noMovementHours: number; finishPendingHours: number; routeDeviationM: number; /** A qué hora sale el resumen del día, en Paraguay. null = apagado. */ dailyHour: number | null; }
export const DEFAULT_ALERTS: AlertConfig = { offlineMin: 5, syncLateMin: 60, gpsLostMin: 10, maxTripHours: 18, noMovementHours: 6, finishPendingHours: 2, routeDeviationM: 1500, dailyHour: 18 };
export interface Settings { tracking: TrackingConfig; validation: ValidationConfig; alerts: AlertConfig; map: { styleUrl: string | null; /** Clave de ArcGIS Location Platform. El nombre termina en Token para que la auditoría no la guarde. */ satelliteToken: string | null }; retention: { gpsDays: number | null }; }
export const DEFAULT_SETTINGS: Settings = { tracking: DEFAULT_TRACKING, validation: DEFAULT_VALIDATION, alerts: DEFAULT_ALERTS, map: { styleUrl: null, satelliteToken: null }, retention: { gpsDays: null } };

export interface Ctx { db: Db; now: () => Date; routing: RoutingProvider; gatewayKey: string | null; emitTruck: (truckId: string) => void; /** Lleva recorridos a las calles, para dibujar. null = no hay con qué. */ streets?: (runs: Fix[][]) => Promise<Step[][] | null>; }

export async function loadSettings(q: Q): Promise<Settings> {
  const s: any = structuredClone(DEFAULT_SETTINGS);
  for (const r of await q.query('select key, value from settings')) if (r.key in s) Object.assign(s[r.key], r.value);
  return s;
}
export async function audit(q: Q, me: Me | null, action: string, entity: string, id: string | null, before: unknown, after: unknown, ip?: string) {
  const j = (v: unknown) => (v == null ? null : JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : /password|token/i.test(k) ? undefined : x)));
  await q.query('insert into audit_log(user_id, action, entity, entity_id, before, after, ip) values ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)', [/* En una vista previa lo hizo quien mira. */ me?.previewBy ?? me?.id ?? null, action, entity, id, j(before), j(after), ip ?? me?.ip ?? null]);
}
/** dedupeKey repetida = la alerta ya existe y no se vuelve a crear. */
export async function raiseAlert(q: Q, a: { kind: string; tripId?: string | null; truckId?: string | null; providerId?: string | null; detail: string; key: string }, now: Date) {
  await q.query(`insert into alerts(kind, trip_id, truck_id, provider_id, detail, dedupe_key, created_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict (dedupe_key) do nothing`,
    [a.kind, a.tripId ?? null, a.truckId ?? null, a.providerId ?? null, a.detail, a.key, now]);
}
