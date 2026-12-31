// Mensajes entre la oficina y cada proveedor, y la actividad de la flota.
import { z } from 'zod';
import type { Me } from './auth.ts';
import { raiseAlert } from './context.ts';
import type { Ctx } from './context.ts';
import { date, page } from './crud.ts';
import { toApi } from './db.ts';
import type { Q, Row } from './db.ts';
import { bad, conflict, notFound } from './errors.ts';
import { scopeOf } from './field.ts';
import { uuid } from './schemas.ts';

export const REPORT = { ACCIDENTE: 'Accidente', AVERIA: 'Avería', DEMORA: 'Demora', OTRO: 'Aviso' } as const;
const lat = z.number().min(-90).max(90), lon = z.number().min(-180).max(180);
export const MessageBody = z.object({
  id: uuid, kind: z.enum(['TEXTO', 'ACCIDENTE', 'AVERIA', 'DEMORA', 'OTRO']).default('TEXTO'), body: z.string().trim().max(2000).default(''), tripId: uuid.nullish(), lat: lat.nullish(), lon: lon.nullish(), sentAt: z.iso.datetime({ offset: true }).nullish(),
}).refine((m) => m.body || !['TEXTO', 'OTRO'].includes(m.kind), { message: 'Escribí el mensaje', path: ['body'] }).refine((m) => (m.lat == null) === (m.lon == null), { message: 'Falta una coordenada', path: ['lat'] });
export const ThreadQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(40), before: z.coerce.number().int().min(1).optional() });

/** Una conversación ajena se responde igual que una que no existe. */
async function assertChat(q: Q, me: Me, providerId: string) {
  const scope = scopeOf(me);
  if ((scope && scope !== providerId) || !(await q.query('select 1 from providers where id = $1', [providerId]))[0]) throw notFound('la conversación');
}
const SELECT = `select m.id, m.seq::float8 as seq, m.provider_id, m.from_office, m.kind, m.body, m.trip_id, t.code as trip_code, m.truck_id, k.plate, k.model as truck_name, m.lat, m.lon, m.sent_at, m.created_at,
    case when m.from_office then u.full_name else coalesce(d.full_name, u.full_name) end as sender_name, (a.resolved_at is not null) as resolved
  from messages m join users u on u.id = m.sender_id left join trips t on t.id = m.trip_id left join trucks k on k.id = m.truck_id left join drivers d on d.id = m.driver_id left join alerts a on m.kind <> 'TEXTO' and a.dedupe_key = 'reporte:' || m.id::text`;

/**
 * Lo que el sistema cuenta solo en una conversación: el viaje y qué pasó con cada aviso. Sale de los datos, no se guarda ni cuenta como sin leer.
 * `from`/`to` siguen a la página de mensajes: páginas vecinas no repiten ni saltean.
 */
async function autoMessages(q: Q, providerId: string, from: Date | null, to: Date | null) {
  const rows = await q.query(`with e as (
      select 'INICIO' as kind, t.id as ref, t.started_at as at, t.id as trip_id, null::text as sub from trips t where t.provider_id = $1 and t.started_at is not null and t.status <> 'ANULADO'
      union all select 'FIN', t.id, t.finished_at, t.id, null from trips t where t.provider_id = $1 and t.finished_at is not null and t.status <> 'ANULADO'
      union all select case when s.kind = 'EN_DESTINO' then 'LLEGADA' else 'PARADA' end, s.id, s.started_at, t.id, null from stops s join trips t on t.id = s.trip_id where t.provider_id = $1 and t.status <> 'ANULADO' and s.kind in ('EN_DESTINO','PROLONGADA','POSIBLE_INCIDENCIA')
      union all select 'RECIBIDO', m.id, m.created_at, m.trip_id, m.kind from messages m where m.provider_id = $1 and m.kind <> 'TEXTO'
      union all select 'RESUELTO', m.id, a.resolved_at, m.trip_id, m.kind from messages m join alerts a on a.dedupe_key = 'reporte:' || m.id::text where m.provider_id = $1 and m.kind <> 'TEXTO' and a.resolved_at is not null
    ) select e.kind || ':' || e.ref as id, e.kind, e.at, e.sub, k.plate, k.model as truck_name, coalesce(pd.name, t.destination_text) as destination, case when e.kind = 'FIN' then coalesce(t.recognized_m, t.gps_m)::float8 end as distance_m
      from e left join trips t on t.id = e.trip_id left join trucks k on k.id = t.truck_id left join places pd on pd.id = t.destination_place_id
      where ($2::timestamptz is null or e.at >= $2) and ($3::timestamptz is null or e.at < $3) order by e.at desc, e.kind limit 40`, [providerId, from, to]);
  return rows.reverse().map((r) => toApi(r));
}

/** Una conversación por proveedor, con lo que este usuario todavía no leyó. */
export async function listChats(ctx: Ctx, me: Me) {
  const scope = scopeOf(me) ?? null, office = !scope;
  const rows = await ctx.db.query(`select p.id as provider_id, p.legal_name as provider_name, l.kind as last_kind, l.body as last_body, l.sent_at as last_at, l.from_office as last_from_office, coalesce(l.seq, 0)::float8 as last_seq,
      (select count(*)::int from trips t where t.provider_id = p.id and t.status = 'EN_CURSO') as on_trip,
      (select count(*)::int from messages m where m.provider_id = p.id and m.from_office <> $2 and m.seq > coalesce(r.last_seq, 0)) as unread,
      (select count(*)::int from messages m where m.provider_id = p.id and m.from_office <> $2 and m.kind <> 'TEXTO' and m.seq > coalesce(r.last_seq, 0)) as unread_reports
    from providers p left join message_reads r on r.provider_id = p.id and r.user_id = $3 left join lateral (select * from messages m where m.provider_id = p.id order by m.seq desc limit 1) l on true
    where ($1::uuid is null or p.id = $1) and (p.active or l.id is not null) order by l.seq desc nulls last, p.legal_name`, [scope, office, me.id]);
  return { items: rows.map((r) => toApi(r)) };
}
export async function listMessages(ctx: Ctx, me: Me, providerId: string, f: z.infer<typeof ThreadQuery>) {
  await assertChat(ctx.db, me, providerId);
  const rows = await ctx.db.query(`${SELECT} where m.provider_id = $1 and ($2::bigint is null or m.seq < $2) order by m.seq desc limit $3`, [providerId, f.before ?? null, f.limit + 1]), items = rows.slice(0, f.limit).reverse();
  // Hasta dónde leyó el otro lado.
  const [seen] = await ctx.db.query(`select coalesce(max(r.last_seq), 0)::float8 as seq from message_reads r join users u on u.id = r.user_id where r.provider_id = $1 and (u.role = 'PROVEEDOR') <> $2`, [providerId, me.role === 'PROVEEDOR']);
  const more = rows.length > f.limit, [edge] = f.before ? await ctx.db.query('select sent_at from messages where provider_id = $1 and seq = $2', [providerId, f.before]) : [];
  return { items: items.map((r) => toApi(r)), auto: await autoMessages(ctx.db, providerId, more ? items[0]!.sent_at : null, edge?.sent_at ?? null), nextCursor: more ? String(items[0]!.seq) : null, seenSeq: seen!.seq };
}
export async function sendMessage(ctx: Ctx, me: Me, providerId: string, b: z.infer<typeof MessageBody>) {
  await assertChat(ctx.db, me, providerId);
  const office = me.role !== 'PROVEEDOR', now = ctx.now();
  if (office && b.kind !== 'TEXTO') throw bad('AVISO', 'Los avisos los manda el proveedor.');
  await ctx.db.tx(async (q) => {
    // La respuesta anterior se perdió y el teléfono vuelve a mandar: es el mismo mensaje.
    const [old] = await q.query('select provider_id, sender_id from messages where id = $1', [b.id]);
    if (old) { if (old.provider_id !== providerId || old.sender_id !== me.id) throw conflict('DUPLICADO', 'Ya existe un mensaje con ese identificador.'); return; }
    const [t] = b.tripId ? await q.query('select t.id, t.code, t.truck_id, t.driver_id, k.plate from trips t join trucks k on k.id = t.truck_id where t.id = $1 and t.provider_id = $2', [b.tripId, providerId]) : [];
    if (b.tripId && !t) throw notFound('el viaje');
    const sentAt = b.sentAt ? new Date(Math.min(Date.parse(b.sentAt), +now)) : now;
    const [made] = await q.query(`insert into messages(id, provider_id, sender_id, from_office, kind, body, trip_id, truck_id, driver_id, lat, lon, sent_at, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) on conflict (id) do nothing returning id`,
      [b.id, providerId, me.id, office, b.kind, b.body, t?.id ?? null, t?.truck_id ?? null, t?.driver_id ?? null, b.lat ?? null, b.lon ?? null, sentAt, now]);
    if (made && b.kind !== 'TEXTO') await raiseAlert(q, { kind: 'REPORTE', tripId: t?.id, truckId: t?.truck_id, providerId, detail: [REPORT[b.kind], b.body].filter(Boolean).join(': ').slice(0, 500), key: `reporte:${b.id}` }, now);
  });
  return toApi((await ctx.db.query(`${SELECT} where m.id = $1`, [b.id]))[0]!);
}
export async function markRead(ctx: Ctx, me: Me, providerId: string, seq: number) {
  await assertChat(ctx.db, me, providerId);
  // Nunca más allá del último mensaje que existe, ni para atrás.
  await ctx.db.query(`insert into message_reads(user_id, provider_id, last_seq, read_at) select $1, $2, least($3::bigint, coalesce(max(seq), 0)), $4 from messages where provider_id = $2
    on conflict (user_id, provider_id) do update set last_seq = greatest(message_reads.last_seq, excluded.last_seq), read_at = excluded.read_at`, [me.id, providerId, seq, ctx.now()]);
  return { ok: true };
}

export const ActivityQuery = page.extend({ kind: z.enum(['INICIO', 'PARADA', 'LLEGADA', 'FIN', 'REPORTE', 'ALERTA', 'INFORME']).optional(), providerId: uuid.optional(), truckId: uuid.optional(), q: z.string().trim().max(100).optional(), from: date.optional(), to: date.optional() });
/** Qué pasó en la flota, de lo último a lo primero. Sale de los viajes, las paradas, los avisos y las alertas: no se guarda aparte. */
export async function listActivity(ctx: Ctx, f: z.infer<typeof ActivityQuery>) {
  const day = (col: string) => `($5::date is null or ${col} >= ($5::date)::timestamp at time zone 'America/Asuncion') and ($6::date is null or ${col} < ($6::date + 1)::timestamp at time zone 'America/Asuncion')`;
  const own = (x: string) => `($2::uuid is null or ${x}.provider_id = $2) and ($3::uuid is null or ${x}.truck_id = $3)`, want = (k: string) => `($1::text is null or $1 = '${k}')`;
  const rows: Row[] = await ctx.db.query(`with e as (
      select 'INICIO:' || t.id as id, 'INICIO' as kind, t.started_at as at, null::timestamptz as ended_at, t.id as trip_id, t.truck_id, t.provider_id, t.driver_id, null::text as detail, null::text as sub, null::float8 as lat, null::float8 as lon, null::timestamptz as resolved_at
        from trips t where ${want('INICIO')} and t.started_at is not null and t.status <> 'ANULADO' and ${own('t')} and ${day('t.started_at')}
      union all select 'FIN:' || t.id, 'FIN', t.finished_at, null, t.id, t.truck_id, t.provider_id, t.driver_id, null, null, null, null, null
        from trips t where ${want('FIN')} and t.finished_at is not null and t.status <> 'ANULADO' and ${own('t')} and ${day('t.finished_at')}
      union all select 'PARADA:' || s.id, x.kind, s.started_at, s.ended_at, t.id, t.truck_id, t.provider_id, t.driver_id, pl.name, s.kind, s.lat, s.lon, null
        from stops s join trips t on t.id = s.trip_id left join places pl on pl.id = s.place_id cross join lateral (select case when s.kind = 'EN_DESTINO' then 'LLEGADA' else 'PARADA' end as kind) x
        where ($1::text is null or $1 = x.kind) and s.kind <> 'EN_DEPOSITO' and t.status <> 'ANULADO' and ${own('t')} and ${day('s.started_at')}
      union all select 'REPORTE:' || m.id, 'REPORTE', m.sent_at, null, m.trip_id, m.truck_id, m.provider_id, m.driver_id, m.body, m.kind, m.lat, m.lon, (select a.resolved_at from alerts a where a.dedupe_key = 'reporte:' || m.id::text)
        from messages m where ${want('REPORTE')} and m.kind <> 'TEXTO' and ${own('m')} and ${day('m.sent_at')}
      union all select 'ALERTA:' || a.id, 'ALERTA', a.created_at, null, a.trip_id, a.truck_id, a.provider_id, (select t.driver_id from trips t where t.id = a.trip_id), a.detail, a.kind, null, null, a.resolved_at
        from alerts a where ${want('ALERTA')} and a.kind not in ('REPORTE','PARADA_PROLONGADA') and ${own('a')} and ${day('a.created_at')}
      union all select 'INFORME:' || x.id, 'INFORME', x.at, null, null, null, r.provider_id, null, concat_ws(' · ', r.code, r.trips || case when r.trips = 1 then ' viaje' else ' viajes' end, u.full_name), case when x.by_office then 'OFICINA_' else '' end || x.what, null, null, null
        from (select id, id as report_id, created_at as at, created_by as user_id, by_office, case when repeated > 0 then 'REPETIDO' else 'NUEVO' end as what from trip_reports union all select id, report_id, at, user_id, by_office, 'DESCARGA' from trip_report_downloads) x
        join trip_reports r on r.id = x.report_id join users u on u.id = x.user_id where ${want('INFORME')} and ($2::uuid is null or r.provider_id = $2) and $3::uuid is null and ${day('x.at')}
    ) select e.id, e.kind, e.at, e.ended_at, e.trip_id, e.truck_id, e.provider_id, e.detail, e.sub, e.lat, e.lon, e.resolved_at, t.code as trip_code, t.status as trip_status, coalesce(po.name, t.origin_text) as origin_name, coalesce(pd.name, t.destination_text) as destination_name,
        t.started_at, t.finished_at, coalesce(t.recognized_m, t.gps_m)::float8 as distance_m, k.plate, k.model as truck_name, d.full_name as driver_name, p.legal_name as provider_name
      from e left join trips t on t.id = e.trip_id left join trucks k on k.id = e.truck_id left join drivers d on d.id = e.driver_id left join providers p on p.id = e.provider_id left join places po on po.id = t.origin_place_id left join places pd on pd.id = t.destination_place_id
      where $4::text is null or concat_ws(' ', k.plate, k.model, d.full_name, p.legal_name, t.code, e.detail) ilike '%' || $4 || '%' order by e.at desc, e.id limit $7 offset $8`,
    [f.kind ?? null, f.providerId ?? null, f.truckId ?? null, f.q ? f.q.replace(/[\\%_]/g, '\\$&') : null, f.from ?? null, f.to ?? null, f.limit + 1, f.cursor]);
  return { items: rows.slice(0, f.limit).map((r) => toApi(r)), nextCursor: rows.length > f.limit ? String(f.cursor + f.limit) : null };
}
