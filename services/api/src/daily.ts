// Resumen del día: qué se hizo y qué quedó para revisar. Son cuentas sobre lo ya guardado; los viajes de prueba no entran.
import { z } from 'zod';
import type { Me } from './auth.ts';
import type { Ctx } from './context.ts';
import { date } from './crud.ts';
import { toApi } from './db.ts';
import { scopeOf } from './field.ts';
import { priceTrips } from './reports.ts';

export const DailyQuery = z.object({ day: date.optional() });
const TZ = 'America/Asuncion', DAY = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }), HOUR = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' });
export const dayOf = (t: Date) => DAY.format(t);
export const hourOf = (t: Date) => Number(HOUR.format(t));
/** Empieza a medianoche de Paraguay. */
const from = (p: string) => `((${p}::date)::timestamp at time zone '${TZ}')`;
const DONE = `t.finished_at is not null and t.status not in ('PROGRAMADO','EN_CURSO','ANULADO') and not t.demo`;

/** `providerId`: solo lo de esa empresa. `alerts`: las alertas son de la oficina. `prices`: importes con la misma cuenta que los reportes. */
export async function daily(ctx: Ctx, o: { day?: string | undefined; providerId?: string | undefined; prices: boolean; alerts: boolean }) {
  const now = ctx.now(), today = dayOf(now), day = o.day && o.day < today ? o.day : today, mine = o.providerId ?? null;
  // La semana que se muestra incluye el día elegido y, si se puede, termina hoy.
  const last = +new Date(today) - +new Date(day) < 7 * 86_400_000 ? today : day;
  const [week, trips, [on], alerts, open] = await Promise.all([
    ctx.db.query(`select g::date::text as day, count(t.id)::int as trips, coalesce(sum(coalesce(t.recognized_m, t.gps_m)), 0)::float8 as distance_m from generate_series(($1::date - 6)::timestamp, $1::date::timestamp, interval '1 day') g
      left join trips t on ${DONE} and t.finished_at >= ${from('g')} and t.finished_at < ${from('(g + interval \'1 day\')')} and ($2::uuid is null or t.provider_id = $2) group by g order by g`, [last, mine]),
    ctx.db.query(`select t.id, t.code, t.status, t.truck_id, t.provider_id, t.finished_at, t.review_reasons, coalesce(t.recognized_m, t.gps_m)::float8 as distance_m, k.plate, k.model as truck_name, p.legal_name as provider_name, d.full_name as driver_name
      from trips t join trucks k on k.id = t.truck_id join providers p on p.id = t.provider_id left join drivers d on d.id = t.driver_id
      where ${DONE} and t.finished_at >= ${from('$1')} and t.finished_at < ${from('($1::date + 1)')} and ($2::uuid is null or t.provider_id = $2) order by t.finished_at desc`, [day, mine]),
    ctx.db.query(`select count(distinct t.truck_id)::int as trucks, count(*) filter (where t.status = 'EN_CURSO')::int as on_road from trips t
      where not t.demo and t.status not in ('PROGRAMADO','ANULADO') and t.started_at < ${from('($1::date + 1)')} and coalesce(t.finished_at, $3) >= ${from('$1')} and ($2::uuid is null or t.provider_id = $2)`, [day, mine, now]),
    o.alerts ? ctx.db.query(`select a.id, a.kind, a.detail, a.created_at as at, a.trip_id, t.code as trip_code, a.truck_id, a.provider_id, k.plate, k.model as truck_name, p.legal_name as provider_name from alerts a
      left join trips t on t.id = a.trip_id left join trucks k on k.id = a.truck_id left join providers p on p.id = a.provider_id
      where a.resolved_at is null and (t.id is null or not t.demo) and a.created_at >= ${from('$1')} and a.created_at < ${from('($1::date + 1)')} and ($2::uuid is null or a.provider_id = $2) order by a.created_at desc limit 200`, [day, mine]) : [],
    // De un día anterior y todavía andando: seguramente se olvidaron de cerrarlo.
    day === today ? ctx.db.query(`select t.id, t.code, t.truck_id, t.provider_id, t.started_at as at, k.plate, k.model as truck_name, p.legal_name as provider_name from trips t join trucks k on k.id = t.truck_id join providers p on p.id = t.provider_id
      where t.status = 'EN_CURSO' and not t.demo and t.started_at < ${from('$1')} and ($2::uuid is null or t.provider_id = $2) order by t.started_at`, [day, mine]) : [],
  ]);
  const review = trips.filter((t) => t.status === 'EN_REVISION'), said = new Set(review.map((t) => t.id)), left = new Set(open.map((t) => t.id));
  const attention = [
    // El viaje ya dice por qué hay que revisarlo: su alerta de km o de choque sería lo mismo dos veces.
    ...alerts.filter((a) => !(said.has(a.trip_id) && ['KM_INCONSISTENTE', 'CONFLICTO_VIAJE'].includes(a.kind)) && !(left.has(a.trip_id) && ['VIAJE_PROLONGADO', 'FINALIZACION_PENDIENTE'].includes(a.kind))).map((a) => ({ ...a, reasons: [] })),
    ...open.map((t) => ({ ...t, id: `o:${t.id}`, kind: 'SIN_CERRAR', detail: null, trip_id: t.id, trip_code: t.code, reasons: [] })),
    ...review.map((t) => ({ id: `r:${t.id}`, kind: 'REVISAR', detail: null, at: t.finished_at, trip_id: t.id, trip_code: t.code, truck_id: t.truck_id, provider_id: t.provider_id, plate: t.plate, truck_name: t.truck_name, provider_name: t.provider_name, reasons: t.review_reasons })),
  ];
  const listed = trips.filter((t) => t.status !== 'EN_REVISION'), prices = o.prices ? await priceTrips(ctx.db, listed.map((t) => t.id)) : null;
  const zero = () => ({ PYG: 0n, USD: 0n }), total = zero(); let unpriced = 0;
  const groups = new Map<string, { id: string; name: string; plate: string | null; trips: number; distanceM: number; trucks: Set<string>; amount: { PYG: bigint; USD: bigint } }>();
  for (const t of trips) {
    // La oficina lo mira por empresa; el proveedor, por camión.
    const id = mine ? t.truck_id : t.provider_id, g = groups.get(id) ?? { id, name: mine ? t.truck_name || t.plate : t.provider_name, plate: mine ? t.plate : null, trips: 0, distanceM: 0, trucks: new Set<string>(), amount: zero() };
    g.trips++; g.distanceM += t.distance_m ?? 0; g.trucks.add(t.truck_id); groups.set(id, g);
    if (!prices || t.status === 'EN_REVISION') continue;
    const p = prices.get(t.id)?.price;
    if (p) { total[p.currency] += BigInt(p.totalMinor); g.amount[p.currency] += BigInt(p.totalMinor); } else unpriced++;
  }
  const text = (a: { PYG: bigint; USD: bigint }) => (prices ? { PYG: a.PYG.toString(), USD: a.USD.toString() } : null);
  return {
    day, today: day === today, trips: trips.length, distanceM: trips.reduce((n, t) => n + (t.distance_m ?? 0), 0), trucks: on!.trucks as number, onRoad: day === today ? (on!.on_road as number) : 0,
    amountMinor: text(total), unpriced, week: week.map((w) => toApi(w)), attention: attention.map((a) => toApi(a)),
    by: mine ? 'CAMION' : 'PROVEEDOR', groups: [...groups.values()].sort((a, b) => b.distanceM - a.distanceM || b.trips - a.trips || a.name.localeCompare(b.name, 'es')).map((g) => ({ ...g, trucks: g.trucks.size, amount: undefined, amountMinor: text(g.amount) })),
  };
}
/** Lo que ve cada uno: el supervisor sin importes, el proveedor solo lo suyo y sin las alertas de la oficina. */
export const dailyFor = (ctx: Ctx, me: Me, day?: string) => daily(ctx, { day, providerId: scopeOf(me), prices: me.role !== 'OPERADOR', alerts: me.role === 'ADMIN' || me.role === 'OPERADOR' });

/** La línea del aviso de cada tarde. Sin movimiento ni pendientes no hay aviso. */
export function dailyLine(d: { trips: number; distanceM: number; onRoad: number; attention: unknown[] }): string | null {
  const n = (x: number, one: string, many: string) => x > 0 && `${x.toLocaleString('es-PY')} ${x === 1 ? one : many}`;
  const parts = [n(d.trips, 'viaje', 'viajes'), d.trips > 0 && `${(d.distanceM / 1000).toLocaleString('es-PY', { maximumFractionDigits: 1 })} km`, n(d.onRoad, 'en camino', 'en camino'), n(d.attention.length, 'para revisar', 'para revisar')].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}
