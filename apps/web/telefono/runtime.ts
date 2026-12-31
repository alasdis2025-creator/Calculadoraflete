// Lo que en el teléfono guarda y envía, acá en memoria: los datos son los de la cuenta; el viaje, simulado. No se envía nada.
import type { Bootstrap } from '../../mobile/src/platform/api.ts';
import { AppError } from '../../mobile/src/data/error.ts';
import { link } from '../../mobile/src/platform/link.ts';
import { advance, follow, here, phone, stop, type LonLat } from './gps.ts';
import { vencida, vista } from './vista.ts';

const STEP_S = 3, SPEED = 13, /** Sin destino, el viaje de muestra va para San Lorenzo. */ SAMPLE = { lat: -25.3397, lon: -57.5088 };
const kv = new Map<string, any>(), trips: any[] = [], points = new Map<string, any[]>(), wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let active: any = null, boot: (Bootstrap & { fetchedMs: number }) | null = null;

const store = {
  db: { all: () => [] }, get: (k: string) => kv.get(k) ?? null, set: (k: string, v: any) => { kv.set(k, v); }, tracking: () => kv.get('tracking') ?? { gapS: 90, maxAccuracyM: 100 },
  activeTrip: () => active, trip: (id: string) => trips.find((t) => t.id === id) ?? null, trips: () => [...trips].reverse(), usedPlannedIds: () => new Set(trips.map((t) => JSON.parse(t.payload).plannedTripId).filter(Boolean)),
  startTrip(n: any) {
    active = { id: crypto.randomUUID(), driver_id: boot?.driver.id, truck_id: n.truckId, plate: n.plate, started_ms: Date.now(), finished_ms: null, payload: JSON.stringify({ destinationPlaceId: n.destinationPlaceId, destinationLat: n.destinationSpot?.lat, destinationLon: n.destinationSpot?.lon, plannedTripId: n.plannedTripId }), odometer_start_km: n.odometerStartKm ?? 0, odometer_end_km: null, origin: n.originLabel, destination: n.destinationLabel, distance_m: 0, last_seq: 0, active: 1, adopted: 0 };
    trips.push(active); points.set(active.id, []); void drive(n.destinationSpot ?? boot?.places.find((p) => p.id === n.destinationPlaceId) ?? SAMPLE);
    return active;
  },
  finishTrip(id: string) { const t = store.trip(id); t.finished_ms = Date.now(); t.active = 0; active = null; stop(); }, lastPoint: (id: string) => points.get(id)?.at(-1) ?? null, points: (id: string) => points.get(id) ?? [], distanceM: () => {},
  movedTo: (id: string) => { const m = kv.get('destino'); return m?.tripId === id ? m.d : null; }, changeDestination(id: string, d: any, label: string) { store.trip(id).destination = label; kv.set('destino', { tripId: id, d: { ...d, text: label } }); if (d) void drive(d); },
  addEvent: () => {}, pendingCount: () => 0, rejected: () => [], retryRejected: () => {},
};
const recorder: any = {
  phone: { permission: null, servicesOn: null, online: null, batteryPct: 80, charging: false }, lastFix: null, lastFixAt: null, gpsState: () => (recorder.lastFix ? 'OK' : 'DESCONOCIDO'), check: () => {},
  record(list: any[]) { for (const p of list) { recorder.lastFix = p; recorder.lastFixAt = Date.now(); if (!active) continue; const l = points.get(active.id)!; l.push({ seq: l.length + 1, t_ms: p.t, lat: p.lat, lon: p.lon, speed_mps: p.speedMps, accuracy_m: p.accuracyM }); active.last_seq = l.length; } },
};
/** Pide el camino de verdad y el camión simulado lo recorre. */
async function drive(to: { lat: number; lon: number }) {
  const p = here(), r = await rt.authed('GET', `/geo/route?from=${p.lat.toFixed(6)},${p.lon.toFixed(6)}&to=${to.lat.toFixed(6)},${to.lon.toFixed(6)}`).catch(() => null);
  if (active && r?.path?.line?.length > 1) follow(r.path.line as LonLat[]);
}
setInterval(() => {
  if (!active) return;
  const m = advance(SPEED * STEP_S); active.distance_m += m;
  recorder.record([{ t: Date.now(), ...here(), accuracyM: 8, speedMps: m / STEP_S, altitudeM: 100, mocked: false }]);
}, STEP_S * 1000);

const session = () => (vista ? { token: vista.token, expiresAt: vista.expiresAt, user: { ...vista.user, privacyAcceptedAt: vista.user.privacyAcceptedAt ?? new Date().toISOString() } } : null);
const rt: any = {
  store, recorder, session: session(), engine: { state: () => ({ lastContactMs: Date.now() - 8000, lastError: null, clockSkewS: 0 }), deviceId: () => 'vista-movil' },
  async checkLink() { link.heard(true); return false; }, async confirm() {}, async sync() { return 'AL_DIA'; }, async freshen() {}, foreignTrip: () => null, adopt() {}, async acceptPrivacy() {},
  async refreshPhone() { recorder.phone = { ...recorder.phone, permission: !phone.fg ? 'NEGADO' : phone.bg ? 'SIEMPRE' : 'EN_USO', servicesOn: phone.gps, precise: phone.fg ? true : null, notif: phone.notif, saver: phone.saver, online: true }; },
  bootstrap: () => boot, usesOdometer: () => boot?.odometer !== false,
  async refreshBootstrap() { boot = { ...(await rt.authed('GET', '/driver/bootstrap')), activeTrip: null, fetchedMs: Date.now() }; kv.set('tracking', boot!.config); },
  // Salir y entrar no usan la clave: la cuenta es la misma.
  async logout() { if (active) throw new AppError('VIAJE_ACTIVO', 'Primero finalizá el viaje.'); rt.session = null; }, async login() { await wait(500); rt.session = session(); },
  async authed(method: string, path: string) {
    if (method !== 'GET') return { ready: false, steps: [] };
    const r = await fetch(`/v1${path}`, { headers: { authorization: `Bearer ${vista!.token}` } }), body = await r.json().catch(() => null);
    if (r.status === 401) vencida();
    if (!r.ok) throw new AppError(body?.error?.code ?? 'ERROR', body?.error?.message ?? 'No se pudo. Probá de nuevo.');
    return body;
  },
};
let ready: Promise<any> | null = null;
/** Abre con los datos ya cargados, como un teléfono que se usa todos los días. */
export const getRuntime = () => (ready ??= rt.refreshBootstrap().then(() => rt, (e: unknown) => { ready = null; throw e; }));
export type Runtime = any;
