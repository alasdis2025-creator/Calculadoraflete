// Auditoría: qué se tocó, quién entró y quién está conectado.
import { z } from 'zod';
import type { Ctx } from './context.ts';
import { date, page } from './crud.ts';
import { toApi } from './db.ts';
import type { Q, Row } from './db.ts';
import { uuid } from './schemas.ts';

/** Con el panel abierto hay pedidos cada pocos segundos: pasado este rato, ya no está. */
export const ONLINE_MS = 2 * 60_000;
const between = (col: string, from: string, to: string) => `(${from}::date is null or ${col} >= (${from}::date)::timestamp at time zone 'America/Asuncion') and (${to}::date is null or ${col} < (${to}::date + 1)::timestamp at time zone 'America/Asuncion')`;
const like = (s: string | undefined) => (s ? s.replace(/[\\%_]/g, '\\$&') : null);
const base = page.extend({ q: z.string().trim().max(100).optional(), userId: uuid.optional(), from: date.optional(), to: date.optional() });

export const AuditQuery = base.extend({ entity: z.string().max(40).optional(), entityId: z.string().max(80).optional() });
export async function listAudit(ctx: Ctx, f: z.infer<typeof AuditQuery>) {
  const rows = await ctx.db.query(`select a.id::text, a.at, a.user_id, a.action, a.entity, a.entity_id, a.before, a.after, a.ip, u.full_name as user_name, u.role as user_role
    from audit_log a left join users u on u.id = a.user_id where ($1::text is null or a.entity = $1) and ($2::text is null or a.entity_id = $2) and ($3::uuid is null or a.user_id = $3) and ${between('a.at', '$4', '$5')}
      and ($6::text is null or concat_ws(' ', u.full_name, u.username, a.before::text, a.after::text) ilike '%' || $6 || '%') order by a.id desc limit $7 offset $8`,
    [f.entity ?? null, f.entityId ?? null, f.userId ?? null, f.from ?? null, f.to ?? null, like(f.q), f.limit + 1, f.cursor]);
  const items = rows.slice(0, f.limit);
  return { items: items.map((x) => toApi(x)), names: await namesIn(ctx.db, items), nextCursor: rows.length > f.limit ? String(f.cursor + f.limit) : null };
}
/** Los identificadores que aparecen en la página, con el nombre de lo que son. */
async function namesIn(q: Q, rows: Row[]): Promise<Record<string, string>> {
  const ids = [...new Set(JSON.stringify(rows.map((r) => [r.entity_id, r.before, r.after])).match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) ?? [])];
  if (!ids.length) return {};
  const found = await q.query(`select id::text, legal_name as name from providers where id = any($1::uuid[]) union all select id::text, plate from trucks where id = any($1::uuid[]) union all select id::text, full_name from drivers where id = any($1::uuid[])
    union all select id::text, full_name from users where id = any($1::uuid[]) union all select id::text, name from places where id = any($1::uuid[]) union all select id::text, name from routes where id = any($1::uuid[])
    union all select id::text, code from trips where id = any($1::uuid[]) and code is not null union all select id::text, code from settlements where id = any($1::uuid[]) and code is not null
    union all select a.id::text, coalesce(k.plate, p.legal_name) from alerts a left join trucks k on k.id = a.truck_id left join providers p on p.id = a.provider_id where a.id = any($1::uuid[]) and coalesce(k.plate, p.legal_name) is not null`, [ids]);
  return Object.fromEntries(found.map((r) => [r.id, r.name]));
}

export const AccessQuery = base.extend({ kind: z.enum(['EN_LINEA', 'ENTRADA', 'FALLIDO']).optional() });
/** Una fila por entrada al sistema o intento fallido. La sesión no se identifica: su clave no sale de la base. */
export async function listAccess(ctx: Ctx, f: z.infer<typeof AccessQuery>) {
  const now = ctx.now();
  const rows = await ctx.db.query(`with e as (
      select 's' || left(md5(s.token_hash), 20) as id, s.created_at as at, s.user_id, s.ip, s.user_agent, s.last_seen_at, s.revoked_at as left_at, s.expires_at,
        case when s.revoked_at is null and s.expires_at > $1 and s.last_seen_at > $2 then 'EN_LINEA' when s.revoked_at is not null or s.expires_at <= $1 then 'CERRADA' else 'ABIERTA' end as state from sessions s where s.preview_by is null
      union all select 'f' || x.id, x.at, x.user_id, x.ip, x.user_agent, null, null, null, case when x.locked then 'BLOQUEADO' else 'FALLIDO' end from login_failures x
    ) select e.id, e.at, e.user_id, e.ip, e.user_agent, e.last_seen_at, e.left_at, e.state, u.full_name as user_name, u.username, u.role as user_role, p.legal_name as provider_name
      from e left join users u on u.id = e.user_id left join providers p on p.id = u.provider_id
      where ($3::text is null or ($3 = 'EN_LINEA' and e.state = 'EN_LINEA') or ($3 = 'ENTRADA' and e.state in ('EN_LINEA','ABIERTA','CERRADA')) or ($3 = 'FALLIDO' and e.state in ('FALLIDO','BLOQUEADO')))
        and ($4::uuid is null or e.user_id = $4) and ${between('e.at', '$5', '$6')} and ($7::text is null or concat_ws(' ', u.full_name, u.username, p.legal_name, e.ip) ilike '%' || $7 || '%')
      order by e.at desc, e.id limit $8 offset $9`, [now, new Date(+now - ONLINE_MS), f.kind ?? null, f.userId ?? null, f.from ?? null, f.to ?? null, like(f.q), f.limit + 1, f.cursor]);
  return { items: rows.slice(0, f.limit).map((r) => toApi(r)), nextCursor: rows.length > f.limit ? String(f.cursor + f.limit) : null };
}
export const cleanAccess = (ctx: Ctx) => ctx.db.query('delete from login_failures where at < $1', [new Date(+ctx.now() - 180 * 86_400_000)]);
