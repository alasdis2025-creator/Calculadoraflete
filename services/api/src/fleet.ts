// Armar la flota de un proveedor de una vez, y el precio por km de cada camión.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Me } from './auth.ts';
import { audit } from './context.ts';
import type { Ctx } from './context.ts';
import { currency, date, ENTITIES, plate, price, vehicleType } from './crud.ts';
import { toApi } from './db.ts';
import type { Q } from './db.ts';
import { bad, conflict, notFound } from './errors.ts';
import { uuid } from './schemas.ts';
import { localDay } from './trips.ts';

const name = z.string().trim().max(200).nullish().transform((v) => v || null);
const Unit = z.object({ plate: z.union([plate, z.literal('')]).nullish().transform((v) => v || null), vehicleType: vehicleType.nullish(), driverName: name, driverPhone: z.string().trim().max(40).nullish().transform((v) => v || null) })
  .refine((u) => u.plate || u.driverName, 'Cada fila lleva un camión, un chofer o los dos.').refine((u) => !u.plate || u.vehicleType, 'Falta el tipo del camión.');
const Setup = z.object({ provider: ENTITIES['providers']!.create.nullish(), providerId: uuid.nullish(), units: z.array(Unit).max(60) }).refine((b) => !b.provider !== !b.providerId, 'Va un proveedor nuevo o uno que ya existe.');

/** Todo o nada: si una chapa está repetida, no queda el proveedor a medio cargar. */
async function setupFleet(ctx: Ctx, me: Me, b: z.infer<typeof Setup>, ip: string) {
  return ctx.db.tx(async (q) => {
    const created = async (table: string, sql: string, values: unknown[]) => { const [r] = await q.query(`${sql} returning *`, values); await audit(q, me, 'CREAR', table, r!.id, null, toApi(r!), ip); return r!.id as string; };
    const plates = b.units.flatMap((u) => (u.plate ? [u.plate] : [])), twice = plates.find((p, i) => plates.indexOf(p) !== i);
    if (twice) throw bad('CHAPA_REPETIDA', `La chapa ${twice} está dos veces.`);
    const [taken] = plates.length ? await q.query('select plate from trucks where plate = any($1::text[]) order by plate limit 1', [plates]) : [];
    if (taken) throw conflict('CHAPA_REPETIDA', `La chapa ${taken.plate} ya está cargada.`);
    let providerId = b.providerId ?? null;
    if (providerId) { const [p] = await q.query('select active from providers where id = $1 for update', [providerId]); if (!p) throw notFound('el proveedor'); if (!p.active) throw conflict('PROVEEDOR_INACTIVO', 'El proveedor está inactivo.'); } else {
      const p = b.provider as Record<string, string | null>;
      if ((await q.query('select 1 from providers where ruc = $1', [p['ruc']]))[0]) throw conflict('RUC_REPETIDO', 'Ya hay un proveedor con ese RUC.');
      if ((await q.query('select 1 from providers where lower(legal_name) = lower($1)', [p['legalName']]))[0]) throw conflict('NOMBRE_REPETIDO', 'Ya hay un proveedor con ese nombre.');
      providerId = await created('providers', 'insert into providers(legal_name, ruc, contact, phone, email, notes, payment_terms) values ($1,$2,$3,$4,$5,$6,$7)', ['legalName', 'ruc', 'contact', 'phone', 'email', 'notes', 'paymentTerms'].map((k) => p[k] ?? null));
    }
    // El mismo nombre dos veces casi siempre es la misma persona: quedaría manejando dos camiones.
    const people = b.units.flatMap((u) => (u.driverName ? [u.driverName.toLowerCase()] : [])), same = people.find((n, i) => people.indexOf(n) !== i);
    if (same) throw bad('CHOFER_REPETIDO', `${b.units.find((u) => u.driverName?.toLowerCase() === same)!.driverName} está dos veces.`);
    const [known] = people.length ? await q.query('select full_name from drivers where provider_id = $1 and active and lower(full_name) = any($2::text[]) limit 1', [providerId, people]) : [];
    if (known) throw conflict('CHOFER_REPETIDO', `${known.full_name} ya es chofer de este proveedor. Unilo desde el tablero.`);
    for (const u of b.units) {
      const driverId = u.driverName ? await created('drivers', 'insert into drivers(full_name, provider_id, phone) values ($1,$2,$3)', [u.driverName, providerId, u.driverPhone]) : null;
      if (!u.plate) continue;
      const truckId = await created('trucks', 'insert into trucks(plate, provider_id, vehicle_type) values ($1,$2,$3)', [u.plate, providerId, u.vehicleType]);
      await q.query('insert into truck_assignments(truck_id, provider_id, driver_id, valid_from, assigned_by) values ($1,$2,$3,$4,$5)', [truckId, providerId, driverId, ctx.now(), me.id]);
    }
    return { id: providerId, trucks: plates.length, drivers: b.units.filter((u) => u.driverName).length };
  });
}

const Price = z.object({ pricePerKm: price.nullable(), currency, validFrom: date });
/** Deja un solo precio propio a partir de `validFrom`. Lo anterior se cierra el día antes: los viajes de antes siguen con el suyo. */
async function setPrice(ctx: Ctx, me: Me, truckId: string, b: z.infer<typeof Price>, ip: string) {
  if (b.validFrom < localDay.format(ctx.now())) throw bad('FECHA', 'El precio nuevo vale desde hoy o más adelante.');
  await ctx.db.tx(async (q: Q) => {
    const [t] = await q.query('select id, plate from trucks where id = $1 for update', [truckId]);
    if (!t) throw notFound('el camión');
    await q.query('select pg_advisory_xact_lock(7101)'); // el mismo turno que el alta de tarifas
    const old = await q.query(`select id, price_per_km::text, fixed_minor::text, currency, valid_from::text, valid_to::text from tariffs where truck_id = $1 and active and (valid_to is null or valid_to >= $2) order by valid_from`, [truckId, b.validFrom]);
    for (const o of old) {
      const drop = o.valid_from >= b.validFrom;
      const [now] = await q.query(`update tariffs set ${drop ? 'active = false' : 'valid_to = $2::date - 1'} where id = $1 returning valid_to::text, active`, drop ? [o.id] : [o.id, b.validFrom]);
      await audit(q, me, drop ? 'ANULAR_TARIFA' : 'CERRAR_TARIFA', 'tariffs', o.id, { ...(toApi(o) as object), plate: t.plate, active: true }, drop ? { active: false } : { validTo: now!.valid_to }, ip);
    }
    if (b.pricePerKm) await q.query('insert into tariffs(truck_id, price_per_km, currency, valid_from, created_by) values ($1,$2,$3,$4,$5)', [truckId, b.pricePerKm, b.currency, b.validFrom, me.id]);
    await audit(q, me, 'CAMBIAR_PRECIO', 'trucks', truckId, { plate: t.plate, pricePerKm: old[0]?.price_per_km ?? null, ...(old[0]?.fixed_minor ? { fixedMinor: old[0].fixed_minor } : {}), currency: old[0]?.currency ?? null }, { plate: t.plate, pricePerKm: b.pricePerKm, ...(old[0]?.fixed_minor ? { fixedMinor: null } : {}), currency: b.pricePerKm ? b.currency : null, validFrom: b.validFrom }, ip);
  });
  return { ok: true };
}

export function fleetRoutes(app: FastifyInstance, ctx: Ctx) {
  const admin = { config: { roles: ['ADMIN'] } };
  app.post('/providers/setup', admin, async (rq, rp) => { rp.code(201); return setupFleet(ctx, rq.me, Setup.parse(rq.body), rq.ip); });
  app.post('/trucks/:id/price', admin, async (rq) => setPrice(ctx, rq.me, z.object({ id: uuid }).parse(rq.params).id, Price.parse(rq.body), rq.ip));
}
