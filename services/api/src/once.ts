/** Un cambio con clave se aplica una sola vez, aunque el panel lo mande de nuevo porque se cortó antes de la respuesta. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Ctx } from './context.ts';
import { ApiError } from './errors.ts';
import { uuid } from './schemas.ts';

export const ONCE = 'idempotency-key';
/** Lo que tarda como mucho un pedido: pasado eso, el que no terminó quedó por la mitad. */
const WORKING_MS = 60_000, KEEP_MS = 365 * 86_400_000;

export function onceHooks(r: FastifyInstance, ctx: Ctx) {
  const mine = new WeakMap<FastifyRequest, string>();
  r.addHook('preHandler', async (rq, rp) => {
    const sent = rq.headers[ONCE];
    if (sent === undefined || rq.method === 'GET' || rq.method === 'HEAD' || !rq.me) return;
    const key = uuid.parse(sent), route = `${rq.method} ${rq.url.split('?')[0]}`, now = ctx.now();
    const [first] = await ctx.db.query('insert into request_keys(user_id, key, route, created_at) values ($1,$2,$3,$4) on conflict do nothing returning key', [rq.me.id, key, route, now]);
    if (first) { mine.set(rq, key); return; }
    const [had] = await ctx.db.query('select route, status, created_at from request_keys where user_id = $1 and key = $2', [rq.me.id, key]);
    if (!had) throw new ApiError(503, 'EN_PROCESO', 'Se está guardando.');
    if (had.route !== route) throw new ApiError(400, 'CLAVE_REPETIDA', 'El envío no es válido.');
    if (had.status !== null) return rp.code(200).send({ ok: true, repeated: true });
    if (+now - +new Date(had.created_at) < WORKING_MS) throw new ApiError(503, 'EN_PROCESO', 'Se está guardando.');
    throw new ApiError(409, 'REVISAR', 'Se cortó mientras se guardaba. Revisá si quedó antes de repetirlo.');
  });
  // Antes de contestar: si la respuesta se pierde, la próxima vez ya se sabe que se aplicó.
  r.addHook('onSend', async (rq, rp) => {
    const key = mine.get(rq); if (!key) return;
    mine.delete(rq);
    const at = [rq.me.id, key];
    if (rp.statusCode < 300) await ctx.db.query('update request_keys set status = $3 where user_id = $1 and key = $2', [...at, rp.statusCode]).catch((e) => rq.log.error(e));
    // Rechazado: no cambió nada y se puede volver a probar. Con un error del servidor no se sabe: queda sin terminar.
    else if (rp.statusCode < 500) await ctx.db.query('delete from request_keys where user_id = $1 and key = $2', at).catch((e) => rq.log.error(e));
  });
}
export const cleanOnce = (ctx: Ctx) => ctx.db.query('delete from request_keys where created_at < $1', [new Date(+ctx.now() - KEEP_MS)]);
