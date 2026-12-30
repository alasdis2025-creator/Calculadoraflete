// Lo que el proveedor mantiene al día: sus camiones, sus conductores y su contacto.
// Chapa, tipo, odómetro y tarifas son de la oficina, porque definen cuánto se paga.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Me } from './auth.ts';
import { audit } from './context.ts';
import type { Ctx } from './context.ts';
import { reassign, releaseDriver } from './crud.ts';
import { snake, toApi } from './db.ts';
import type { Q, Row } from './db.ts';
import { conflict, notFound } from './errors.ts';
import { scopeOf } from './field.ts';
import { uuid } from './schemas.ts';

const text = (n: number) => z.string().trim().max(n).nullable().transform((v) => v || null).optional();
// Estricto: un dato de más se rechaza, no se ignora.
const TruckPatch = z.strictObject({
  size: z.enum(['CHICO', 'GRANDE', 'ABIERTO']).optional(), brand: text(60), model: text(60), year: z.int().min(1950).max(2100).nullable().optional(),
  capacityKg: z.number().positive().max(100_000).nullable().optional(), status: z.enum(['ACTIVO', 'MANTENIMIENTO']).optional(), driverId: uuid.nullable().optional(),
});
const DriverPatch = z.strictObject({ phone: text(40) });
const ContactPatch = z.strictObject({ contact: text(200), phone: text(40), email: z.union([z.email(), z.literal('')]).nullable().transform((v) => v || null).optional() });

const TRUCK = `select k.id, k.plate, k.brand, k.model, k.year, k.vehicle_type, coalesce(k.size, case when k.vehicle_type in ('CAMIONETA','FURGON','CAMION_LIVIANO') then 'CHICO' else 'GRANDE' end) as size,
    k.capacity_kg::float8 as capacity_kg, k.odometer_ref_km::float8 as odometer_ref_km, k.status, a.driver_id, d.full_name as driver_name, exists (select 1 from trips t where t.truck_id = k.id and t.status = 'EN_CURSO') as in_trip
  from trucks k left join truck_assignments a on a.truck_id = k.id and a.valid_to is null left join drivers d on d.id = a.driver_id where k.provider_id = $1`;
const DRIVER = 'select id, full_name, phone from drivers where provider_id = $1 and active';
const CONTACT = 'select id, legal_name, ruc, contact, phone, email from providers where id = $1';

export function accountRoutes(app: FastifyInstance, ctx: Ctx) {
  const roles = { config: { roles: ['PROVEEDOR'] } }, idOf = (p: unknown) => z.object({ id: uuid }).parse(p).id;
  /** Guarda lo que cambió. `done` deja constancia en la auditoría y devuelve cómo quedó. */
  const save = async (q: Q, me: Me, table: string, id: string, body: Row, read: () => Promise<Row>) => {
    const keys = Object.keys(body).filter((k) => body[k] !== undefined), before = await read();
    // Las claves vienen del esquema, nunca del pedido.
    if (keys.length) await q.query(`update ${table} set ${keys.map((k, i) => `${snake(k)} = $${i + 2}`).join(', ')} where id = $1`, [id, ...keys.map((k) => body[k])]);
    return async () => { const after = await read(); await audit(q, me, 'EDITAR', table, id, toApi(before), toApi(after)); return toApi(after); };
  };

  app.get('/account', roles, async (rq) => {
    const p = scopeOf(rq.me)!, [provider] = await ctx.db.query(CONTACT, [p]);
    const trucks = await ctx.db.query(`${TRUCK} and k.status <> 'INACTIVO' order by k.plate`, [p]), drivers = await ctx.db.query(`${DRIVER} order by full_name`, [p]);
    return { provider: toApi(provider!), trucks: trucks.map((r) => toApi(r)), drivers: drivers.map((r) => toApi(r)) };
  });
  app.patch('/account', roles, async (rq) => {
    const p = scopeOf(rq.me)!, b = ContactPatch.parse(rq.body);
    return ctx.db.tx(async (q) => {
      await q.query('select 1 from providers where id = $1 for update', [p]);
      return (await save(q, rq.me, 'providers', p, b, async () => (await q.query(CONTACT, [p]))[0]!))();
    });
  });
  app.patch('/account/drivers/:id', roles, async (rq) => {
    const p = scopeOf(rq.me)!, d = idOf(rq.params), b = DriverPatch.parse(rq.body);
    return ctx.db.tx(async (q) => {
      if (!(await q.query('select 1 from drivers where id = $1 and provider_id = $2 and active for update', [d, p]))[0]) throw notFound('el conductor');
      return (await save(q, rq.me, 'drivers', d, b, async () => (await q.query(`${DRIVER} and id = $2`, [p, d]))[0]!))();
    });
  });
  app.patch('/account/trucks/:id', roles, async (rq) => {
    const p = scopeOf(rq.me)!, k = idOf(rq.params), { driverId, ...b } = TruckPatch.parse(rq.body);
    const out = await ctx.db.tx(async (q) => {
      const [t] = await q.query('select id, status from trucks where id = $1 and provider_id = $2 for update', [k, p]);
      // Uno dado de baja por la oficina no se ve ni se reactiva desde acá.
      if (!t || t.status === 'INACTIVO') throw notFound('el camión');
      const read = async () => (await q.query(`${TRUCK} and k.id = $2`, [p, k]))[0]!, now = await read();
      const stops = b.status === 'MANTENIMIENTO' && t.status !== 'MANTENIMIENTO', swaps = driverId !== undefined && driverId !== now.driver_id;
      if ((stops || swaps) && now.in_trip) throw conflict('EN_VIAJE', 'El camión está en viaje.');
      if (stops && (await q.query(`select 1 from trips where truck_id = $1 and status = 'PROGRAMADO' and scheduled_for > $2 limit 1`, [k, ctx.now()]))[0]) throw conflict('CON_SALIDA', 'Tiene una salida programada. Avisá a la oficina.');
      if (swaps && driverId && !(await q.query('select 1 from drivers where id = $1 and provider_id = $2 and active', [driverId, p]))[0]) throw notFound('el conductor');
      const done = await save(q, rq.me, 'trucks', k, b, read);
      if (swaps && driverId) await releaseDriver(q, ctx, rq.me, driverId, k, rq.ip);
      if (swaps) await reassign(q, ctx, rq.me, k, p, driverId ?? null);
      return done();
    });
    ctx.emitTruck(k);
    return out;
  });
}
