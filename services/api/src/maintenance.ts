// Datos de prueba: cargar la demostración y borrar todo para empezar de verdad.
// Solo con DEMO_TOOLS=1. Con pagos reales hay que apagarlo: borrar saltea la inmutabilidad a propósito.
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { verify } from './auth.ts';
import type { Me } from './auth.ts';
import { audit } from './context.ts';
import type { Ctx } from './context.ts';
import { ApiError, conflict } from './errors.ts';

export type DataState = 'VACIA' | 'CARGANDO' | 'INCOMPLETA' | 'DEMO' | 'CON_DATOS';
export const DEMO_PREFIX = 'demo.';
const HISTORY = ['trips', 'gps_points', 'truck_live', 'stops', 'trip_events', 'alerts', 'km_adjustments', 'settlements', 'settlement_items', 'settlement_extras', 'payments', 'sync_batches', 'messages', 'message_reads', 'push_log', 'audit_log', 'login_failures'];
/** Quedan los administradores; se van las demás cuentas y las que cargaron la demo. */
const GONE = `(select id from users where role <> 'ADMIN' or username in ('${DEMO_PREFIX}admin', '${DEMO_PREFIX}gerencia'))`;

/** HISTORIAL: viajes, pagos, alertas, mensajes y auditoría. TODO: además los maestros y las cuentas que no son de administrador. */
export async function wipe(ctx: Ctx, me: Me, scope: 'HISTORIAL' | 'TODO') {
  await ctx.db.tx(async (q) => {
    // TRUNCATE no dispara los candados por fila, que existen para que nadie corrija un pago a mano.
    await q.query(`truncate ${[...HISTORY, ...(scope === 'TODO' ? ['tariffs', 'truck_assignments', 'devices'] : [])].join(', ')}`);
    for (const s of ['trip_code_seq', 'settlement_code_seq']) await q.query(`alter sequence ${s} restart`);
    await q.query('delete from sessions where revoked_at is not null or expires_at <= $1', [ctx.now()]);
    if (scope === 'TODO') {
      await q.query(`update settings set updated_by = null where updated_by in ${GONE}`);
      await q.query(`update app_releases set created_by = $1 where created_by in ${GONE}`, [me.id]);
      await q.query(`delete from push_subscriptions where user_id in ${GONE}`);
      await q.query(`delete from sessions where user_id in ${GONE} or preview_by in ${GONE}`);
      for (const t of ['drivers', 'trucks', 'routes', 'places']) await q.query(`delete from ${t}`);
      await q.query(`delete from users where id in ${GONE}`); await q.query('delete from providers');
    }
    await q.query(`delete from settings where key = 'demo'`);
    await audit(q, me, 'BORRAR_DATOS', 'settings', 'datos', null, { alcance: scope });
  });
}

export function maintenanceRoutes(app: FastifyInstance, ctx: Ctx, enabled: boolean) {
  let loading = false, error: string | null = null;
  const admin = { config: { roles: ['ADMIN'] } }, slow = { config: { roles: ['ADMIN'], rateLimit: { max: 5, timeWindow: '1 minute' } } };
  const open = () => { if (!enabled) throw new ApiError(403, 'APAGADO', 'Las herramientas de prueba están apagadas en el servidor.'); if (loading) throw conflict('CARGANDO', 'La demostración se está cargando.'); };
  const count = async () => (await ctx.db.query(`select (select count(*)::int from trips) as trips, (select count(*)::int from trucks) as trucks, (select count(*)::int from providers) as providers, (select count(*)::int from settlements) as settlements, (select count(*)::int from messages) as messages`))[0]!;
  const read = async () => {
    const [d] = await ctx.db.query(`select value from settings where key = 'demo'`), counts = await count();
    const state: DataState = loading ? 'CARGANDO' : d ? (d.value.loading ? 'INCOMPLETA' : 'DEMO') : counts.trips || counts.trucks || counts.providers ? 'CON_DATOS' : 'VACIA';
    return { enabled, state, error, counts };
  };
  app.get('/data', admin, read);
  app.post('/data/demo', slow, async (rq, rp) => {
    open(); loading = true; error = null;
    try {
      if ((await count()).trips + (await count()).trucks + (await count()).providers > 0) throw conflict('CON_DATOS', 'Ya hay datos cargados. Borralos primero.');
      await ctx.db.query(`insert into settings(key, value, updated_by) values ('demo', '{"loading":true}', $1)`, [rq.me.id]);
    } catch (e) { loading = false; throw e; }
    // Tarda más de lo que espera un navegador: se responde enseguida y la pantalla consulta el estado.
    // Las cuentas de la demo llevan una clave al azar que nadie conoce: se miran con "Ver como", o se les pone una en Usuarios.
    void (async () => {
      const { seedDemo } = await import('./demo.ts');
      const built = await seedDemo({ db: ctx.db, password: randomBytes(24).toString('base64url'), prefix: DEMO_PREFIX });
      await built.app.close();
      await ctx.db.query('update users set active = false where username = any($1::text[])', [[`${DEMO_PREFIX}admin`, `${DEMO_PREFIX}gerencia`]]);
      await ctx.db.query('update sessions set revoked_at = $1 where revoked_at is null and user_id in (select id from users where username like $2)', [ctx.now(), `${DEMO_PREFIX}%`]);
      await audit(ctx.db, rq.me, 'CARGAR_DEMO', 'settings', 'datos', null, null);
    })().catch((e) => { app.log.error(e, 'demo'); error = 'La demostración no terminó de cargarse. Borrá todo y probá de nuevo.'; }).finally(() => { loading = false; });
    rp.code(202); return { ok: true };
  });
  app.post('/data/wipe', slow, async (rq) => {
    open();
    const b = z.object({ scope: z.enum(['HISTORIAL', 'TODO']), confirm: z.literal('BORRAR'), password: z.string().min(1).max(200) }).parse(rq.body);
    const [u] = await ctx.db.query('select password_hash from users where id = $1', [rq.me.id]);
    // 403 y no 401: la sesión sigue siendo válida.
    if (!(await verify(b.password, u!.password_hash))) throw new ApiError(403, 'CLAVE', 'La contraseña no es correcta.');
    await wipe(ctx, rq.me, b.scope); error = null;
    return read();
  });
  return { busy: () => loading };
}
