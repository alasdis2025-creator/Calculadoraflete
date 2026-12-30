import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { hashPassword, revokeAll } from './auth.ts';
import type { Me } from './auth.ts';
import { audit } from './context.ts';
import type { Ctx } from './context.ts';
import { snake, toApi } from './db.ts';
import type { Q, Row } from './db.ts';
import { bad, conflict, notFound } from './errors.ts';
import { uuid } from './schemas.ts';

const txt = (n = 200) => z.string().trim().max(n).nullish().transform((v) => v || null);
const req = (n = 200) => z.string().trim().min(1).max(n);
export const date = z.iso.date();
export const vehicleType = z.enum(['CAMIONETA', 'FURGON', 'CAMION_LIVIANO', 'CAMION_MEDIANO', 'CAMION_PESADO', 'TRACTO']);
export const currency = z.enum(['PYG', 'USD']);
export const price = z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^\d{1,10}(\.\d{1,4})?$/, 'Precio inválido').refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero'));
const fixed = z.string().regex(/^\d{1,15}$/, 'Precio inválido').refine((v) => /[1-9]/.test(v), 'Tiene que ser mayor que cero');
/** FINANZAS ya no se asigna: las cuentas viejas siguen andando hasta que se les cambie el rol. */
const role = z.enum(['ADMIN', 'OPERADOR', 'CONDUCTOR', 'PROVEEDOR'], 'Ese rol ya no se usa');
/** La cuenta de proveedor lleva uno; las demás, ninguno. */
const providerFor = (r: string, id: string | null | undefined): string | null => {
  if (r !== 'PROVEEDOR') return null;
  if (!id) throw bad('FALTA_PROVEEDOR', 'Elegí de qué proveedor es el usuario.');
  return id;
};

interface Entity { table: string; select: string; order: string; search: string[]; create: z.ZodObject; read: string[]; name: string; noPatch?: boolean; after?: (q: Q, ctx: Ctx, me: Me, id: string, body: Row, before: Row | null) => Promise<void>; }
export const plate = req(12).transform((v) => v.toUpperCase().replace(/\s+/g, ''));
export const ENTITIES: Record<string, Entity> = {
  providers: {
    name: 'el proveedor', table: 'providers', read: ['ADMIN', 'OPERADOR', 'FINANZAS'], order: 'x.legal_name', search: ['x.legal_name', 'x.ruc'],
    select: 'select x.*, (select count(*)::int from trucks k where k.provider_id = x.id) as truck_count from providers x',
    create: z.object({ legalName: req(), ruc: txt(20), contact: txt(), phone: txt(40), email: z.union([z.email(), z.literal('')]).nullish().transform((v) => v || null), notes: txt(2000), paymentTerms: txt(500), active: z.boolean().optional() }),
  },
  trucks: {
    name: 'el camión', table: 'trucks', read: ['ADMIN', 'OPERADOR', 'FINANZAS'], order: 'x.plate', search: ['x.plate', 'x.brand', 'x.model'],
    select: `select x.id, x.plate, x.brand, x.model, x.year, x.provider_id, x.vehicle_type, coalesce(x.size, case when x.vehicle_type in ('CAMIONETA','FURGON','CAMION_LIVIANO') then 'CHICO' else 'GRANDE' end) as size, x.capacity_kg::float8 as capacity_kg, x.odometer_ref_km::float8 as odometer_ref_km, x.status, p.legal_name as provider_name, a.driver_id, d.full_name as driver_name
      from trucks x join providers p on p.id = x.provider_id left join truck_assignments a on a.truck_id = x.id and a.valid_to is null left join drivers d on d.id = a.driver_id`,
    create: z.object({ plate, brand: txt(60), model: txt(60), year: z.int().min(1950).max(2100).nullish(), providerId: uuid, vehicleType, size: z.enum(['CHICO', 'GRANDE', 'ABIERTO']).nullish(), capacityKg: z.number().positive().nullish(), odometerRefKm: z.number().min(0).nullish(), status: z.enum(['ACTIVO', 'MANTENIMIENTO', 'INACTIVO']).optional() }),
    async after(q, ctx, me, id, body, before) {
      if (!before) await q.query('insert into truck_assignments(truck_id, provider_id, valid_from, assigned_by) values ($1,$2,$3,$4)', [id, body.providerId, ctx.now(), me.id]);
      else if (body.providerId && body.providerId !== before.provider_id) await reassign(q, ctx, me, id, body.providerId, null);
    },
  },
  drivers: {
    name: 'el conductor', table: 'drivers', read: ['ADMIN', 'OPERADOR', 'FINANZAS'], order: 'x.full_name', search: ['x.full_name'],
    select: 'select x.*, p.legal_name as provider_name, u.username from drivers x join providers p on p.id = x.provider_id left join users u on u.id = x.user_id',
    create: z.object({ fullName: req(), providerId: uuid, phone: txt(40), userId: uuid.nullish(), active: z.boolean().optional() }),
    // Dado de baja o en otra empresa, no sigue figurando en el camión de antes.
    async after(q, ctx, me, id, body, before) { if (before && (body.active === false || (body.providerId && body.providerId !== before.provider_id))) await releaseDriver(q, ctx, me, id, null); },
  },
  places: {
    name: 'el lugar', table: 'places', read: ['ADMIN', 'OPERADOR', 'FINANZAS', 'PROVEEDOR'], order: 'x.name', search: ['x.name', 'x.address'], select: 'select x.* from places x',
    create: z.object({ name: req(), kind: z.enum(['CENTRAL', 'DEPOSITO', 'SUCURSAL', 'CLIENTE', 'CARGA', 'DESCARGA', 'POI']), lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), radiusM: z.int().min(20).max(5000).optional(), address: txt(300), active: z.boolean().optional() }),
  },
  routes: {
    name: 'la ruta', table: 'routes', read: ['ADMIN', 'OPERADOR', 'FINANZAS'], order: 'x.name', search: ['x.name'],
    select: 'select x.*, a.name as origin_name, b.name as destination_name from routes x join places a on a.id = x.origin_place_id join places b on b.id = x.destination_place_id',
    create: z.object({ name: req(), originPlaceId: uuid, destinationPlaceId: uuid, active: z.boolean().optional() }),
  },
  tariffs: {
    name: 'la tarifa', table: 'tariffs', read: ['ADMIN', 'OPERADOR', 'FINANZAS'], order: 'x.active desc, x.valid_from desc', search: ['p.legal_name', 'k.plate', 'k.model'], noPatch: true,
    select: `select x.id, x.truck_id, x.provider_id, x.vehicle_type, x.route_id, x.price_per_km::text, x.fixed_minor::text, x.currency, x.valid_from::text, x.valid_to::text, x.active, x.notes, x.created_at, p.legal_name as provider_name, k.plate, k.model as truck_name, r.name as route_name
      from tariffs x left join providers p on p.id = x.provider_id left join trucks k on k.id = x.truck_id left join routes r on r.id = x.route_id`,
    create: z.object({ truckId: uuid.nullish(), providerId: uuid.nullish(), vehicleType: vehicleType.nullish(), routeId: uuid.nullish(), pricePerKm: price.nullish(), fixedMinor: fixed.nullish(), currency, validFrom: date, validTo: date.nullish(), notes: txt(1000) }).refine((b) => (b.pricePerKm == null) !== (b.fixedMinor == null), 'Cargá precio por km o precio fijo, uno de los dos.'),
    async after(q, _c, _m, id) {
      await q.query('select pg_advisory_xact_lock(7101)'); // dos altas a la vez no se cruzan sin verse
      const [o] = await q.query(`select o.id from tariffs x join tariffs o on o.id <> x.id and o.active and o.truck_id is not distinct from x.truck_id and o.provider_id is not distinct from x.provider_id and o.vehicle_type is not distinct from x.vehicle_type and o.route_id is not distinct from x.route_id
        and daterange(o.valid_from, o.valid_to, '[]') && daterange(x.valid_from, x.valid_to, '[]') where x.id = $1 limit 1`, [id]);
      if (o) throw conflict('TARIFA_SUPERPUESTA', 'Ya hay una tarifa vigente en esas fechas.');
    },
  },
  devices: {
    name: 'el rastreador', table: 'devices', read: ['ADMIN'], order: 'x.imei', search: ['x.imei', 'k.plate'], select: 'select x.*, k.plate from devices x left join trucks k on k.id = x.truck_id',
    create: z.object({ imei: z.string().regex(/^\d{14,16}$/, 'El IMEI tiene 15 dígitos'), truckId: uuid.nullish(), model: txt(80), simIccid: txt(24), active: z.boolean().optional() }),
  },
};
/** Una persona maneja un solo camión: lo suelta en cualquier otro donde figure. Un turno por vez, para que dos cambios juntos no la dejen en dos. */
export async function releaseDriver(q: Q, ctx: Ctx, me: Me, driverId: string, keepTruck: string | null, ip?: string) {
  await q.query('select pg_advisory_xact_lock(7102)');
  for (const a of await q.query('select * from truck_assignments where driver_id = $1 and valid_to is null and truck_id is distinct from $2::uuid for update', [driverId, keepTruck])) {
    await reassign(q, ctx, me, a.truck_id, a.provider_id, null);
    await audit(q, me, 'ASIGNAR', 'trucks', a.truck_id, toApi(a), { driverId: null, providerId: a.provider_id }, ip);
  }
}
export async function reassign(q: Q, ctx: Ctx, me: Me, truckId: string, providerId: string, driverId: string | null) {
  // Con el viaje en marcha, el proveedor nuevo vería el recorrido y el chofer de otro.
  if ((await q.query(`select 1 from trips where truck_id = $1 and status = 'EN_CURSO' and provider_id <> $2 limit 1`, [truckId, providerId]))[0]) throw conflict('CAMION_EN_VIAJE', 'Está en viaje. Cambiá el proveedor cuando termine.');
  await q.query('update truck_assignments set valid_to = $2 where truck_id = $1 and valid_to is null', [truckId, ctx.now()]);
  await q.query('insert into truck_assignments(truck_id, provider_id, driver_id, valid_from, assigned_by) values ($1,$2,$3,$4,$5)', [truckId, providerId, driverId, ctx.now(), me.id]);
}

export const page = z.object({ limit: z.coerce.number().int().min(1).max(200).default(100), cursor: z.coerce.number().int().min(0).default(0) });
const idParam = z.object({ id: uuid });

export function crudRoutes(app: FastifyInstance, ctx: Ctx) {
  for (const [path, e] of Object.entries(ENTITIES)) {
    const one = async (q: Q, id: string) => { const [r] = await q.query(`${e.select} where x.id = $1`, [id]); if (!r) throw notFound(e.name); return toApi(r); };
    app.get(`/${path}`, { config: { roles: e.read } }, async (rq) => {
      const f = page.extend({ q: z.string().max(100).optional(), active: z.enum(['true', 'false']).optional() }).parse(rq.query);
      const v: unknown[] = [], w: string[] = [];
      if (f.q) { v.push(`%${f.q.replace(/[\\%_]/g, '\\$&')}%`); w.push(`(${e.search.map((s) => `${s} ilike $1`).join(' or ')})`); }
      if (f.active && 'active' in e.create.shape) w.push(`x.active = ${f.active}`);
      const rows = await ctx.db.query(`${e.select} ${w.length ? 'where ' + w.join(' and ') : ''} order by ${e.order}, x.id limit ${f.limit + 1} offset ${f.cursor}`, v);
      return { items: rows.slice(0, f.limit).map((r) => toApi(r)), nextCursor: rows.length > f.limit ? String(f.cursor + f.limit) : null };
    });
    const write = async (me: Me, id: string | null, body: Row, ip: string) => ctx.db.tx(async (q) => {
      const before = id ? (await q.query(`select * from ${e.table} where id = $1 for update`, [id]))[0] ?? null : null;
      if (id && !before) throw notFound(e.name);
      // Las claves vienen del esquema zod, nunca del pedido: no hay nombres de columna de afuera.
      const keys = Object.keys(e.create.shape).filter((k) => body[k] !== undefined), vals = keys.map((k) => body[k]);
      let rowId = id;
      if (path === 'tariffs') { keys.push('createdBy'); vals.push(me.id); }
      if (id) { if (keys.length) await q.query(`update ${e.table} set ${keys.map((k, i) => `${snake(k)} = $${i + 2}`).join(', ')} where id = $1`, [id, ...vals]); } else
        rowId = (await q.query(`insert into ${e.table}(${keys.map(snake).join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning id`, vals))[0]!.id;
      await e.after?.(q, ctx, me, rowId!, body, before);
      const after = await one(q, rowId!);
      await audit(q, me, id ? 'EDITAR' : 'CREAR', e.table, rowId, before && toApi(before), after, ip);
      return after;
    });
    const planRoute = async (row: any) => {
      if (path !== 'routes') return row;
      const pl = await ctx.db.query('select id, lat, lon from places where id = any($1::uuid[])', [[row.originPlaceId, row.destinationPlaceId]]);
      const at = (id: string) => pl.find((p) => p.id === id)!;
      const r = await ctx.routing.route([at(row.originPlaceId), at(row.destinationPlaceId)].map((p) => ({ lat: p.lat, lon: p.lon })));
      const ok = 'distanceM' in r;
      await ctx.db.query('update routes set planned_m = $2, planned_source = $3, geometry = $4::jsonb where id = $1', [row.id, ok ? Math.round(r.distanceM) : null, ok ? r.source : null, ok ? JSON.stringify(r.geometry) : null]);
      return one(ctx.db, row.id);
    };
    app.post(`/${path}`, { config: { roles: ['ADMIN'] } }, async (rq, rp) => { rp.code(201); return planRoute(await write(rq.me, null, e.create.parse(rq.body), rq.ip)); });
    if (!e.noPatch) app.patch(`/${path}/:id`, { config: { roles: ['ADMIN'] } }, async (rq) => {
      const sent = Object.keys((rq.body ?? {}) as object), parsed: Row = e.create.partial().parse(rq.body);
      const body = Object.fromEntries(Object.entries(parsed).filter(([k]) => sent.includes(k)));
      const row: any = await write(rq.me, idParam.parse(rq.params).id, body, rq.ip);
      return 'originPlaceId' in body || 'destinationPlaceId' in body ? planRoute(row) : row;
    });
  }

  app.post('/trucks/:id/assign', { config: { roles: ['ADMIN'] } }, async (rq) => {
    const { id } = idParam.parse(rq.params), b = z.object({ driverId: uuid.nullable(), providerId: uuid }).parse(rq.body);
    await ctx.db.tx(async (q) => {
      await q.query('select pg_advisory_xact_lock(7102)');
      const [t] = await q.query('select * from trucks where id = $1 for update', [id]);
      if (!t) throw notFound('el camión');
      if (b.driverId && !(await q.query('select 1 from drivers where id = $1 and provider_id = $2 and active', [b.driverId, b.providerId]))[0]) throw conflict('CONDUCTOR_DE_OTRO_PROVEEDOR', 'Conductor inactivo o de otro proveedor.');
      const [prev] = await q.query('select * from truck_assignments where truck_id = $1 and valid_to is null', [id]);
      if (b.driverId) await releaseDriver(q, ctx, rq.me, b.driverId, id, rq.ip);
      await reassign(q, ctx, rq.me, id, b.providerId, b.driverId);
      await q.query('update trucks set provider_id = $2 where id = $1', [id, b.providerId]);
      await audit(q, rq.me, 'ASIGNAR', 'trucks', id, prev && toApi(prev), b, rq.ip);
    });
    return { ok: true };
  });
  app.get('/trucks/:id/assignments', { config: { roles: ['ADMIN'] } }, async (rq) => ({
    items: (await ctx.db.query('select a.*, p.legal_name as provider_name, d.full_name as driver_name, u.full_name as assigned_by_name from truck_assignments a join providers p on p.id = a.provider_id left join drivers d on d.id = a.driver_id left join users u on u.id = a.assigned_by where a.truck_id = $1 order by a.valid_from desc', [idParam.parse(rq.params).id])).map((r) => toApi(r)), nextCursor: null,
  }));
  app.post('/tariffs/:id/close', { config: { roles: ['ADMIN'] } }, async (rq) => {
    const { id } = idParam.parse(rq.params), { validTo } = z.object({ validTo: date }).parse(rq.body);
    return ctx.db.tx(async (q) => {
      const [t] = await q.query('select id, valid_from::text, valid_to::text from tariffs where id = $1 for update', [id]);
      if (!t) throw notFound('la tarifa');
      if (validTo < t.valid_from) throw conflict('VIGENCIA', 'El cierre es anterior al inicio.');
      if (t.valid_to && validTo > t.valid_to) throw conflict('VIGENCIA', 'Para extenderla, creá una tarifa nueva.');
      await q.query('update tariffs set valid_to = $2 where id = $1', [id, validTo]);
      await audit(q, rq.me, 'CERRAR_TARIFA', 'tariffs', id, toApi(t), { validTo }, rq.ip);
      return { ok: true };
    });
  });

  /** Quien maneja necesita su ficha: sin ella la app no le deja iniciar viajes. Si ya la tiene, cambia de empresa. Si no, usa la que ya esté con ese nombre y sin usuario; si no hay, la crea. */
  const driverFile = async (q: Q, me: Me, userId: string, fullName: string, providerId: string, ip: string) => {
    const [file] = await q.query('select * from drivers where user_id = $1 for update', [userId]);
    if (file?.provider_id === providerId) return;
    if (!(await q.query('select 1 from providers where id = $1 and active', [providerId]))[0]) throw notFound('el proveedor');
    if (file) {
      if ((await q.query("select 1 from trips where driver_id = $1 and status = 'EN_CURSO' and not demo limit 1", [file.id]))[0]) throw conflict('CONDUCTOR_EN_VIAJE', 'Está en viaje. Cambiá el proveedor cuando termine.');
      await releaseDriver(q, ctx, me, file.id, null, ip);
      const [now] = await q.query('update drivers set provider_id = $2 where id = $1 returning *', [file.id, providerId]);
      await audit(q, me, 'EDITAR', 'drivers', file.id, toApi(file), toApi(now!), ip);
      return;
    }
    const same = await q.query("select id from drivers where provider_id = $1 and user_id is null and active and lower(regexp_replace(trim(full_name), '\\s+', ' ', 'g')) = lower(regexp_replace(trim($2), '\\s+', ' ', 'g')) for update", [providerId, fullName]);
    const [d] = same.length === 1 ? await q.query('update drivers set user_id = $2 where id = $1 returning *', [same[0]!.id, userId]) : await q.query('insert into drivers(full_name, provider_id, user_id) values ($1,$2,$3) returning *', [fullName, providerId, userId]);
    await audit(q, me, same.length === 1 ? 'EDITAR' : 'CREAR', 'drivers', d!.id, null, toApi(d!), ip);
  };
  const USER = 'select id, username, full_name, role, provider_id, active, created_at, privacy_accepted_at from users';
  const pwd = z.string().min(10, 'La contraseña necesita al menos 10 caracteres').max(200);
  app.get('/users', { config: { roles: ['ADMIN'] } }, async () => ({ items: (await ctx.db.query(`${USER} where deleted_at is null order by full_name`)).map((r) => toApi(r)), nextCursor: null }));
  app.post('/users', { config: { roles: ['ADMIN'] } }, async (rq, rp) => {
    const b = z.object({ username: req(40).transform((v) => v.toLowerCase()), fullName: req(), role, providerId: uuid.nullish(), password: pwd }).parse(rq.body), hash = await hashPassword(b.password);
    rp.code(201);
    return ctx.db.tx(async (q) => {
      const [u] = await q.query('insert into users(username, full_name, role, password_hash, provider_id) values ($1,$2,$3,$4,$5) returning id', [b.username, b.fullName, b.role, hash, providerFor(b.role, b.providerId)]);
      if (b.role === 'CONDUCTOR' && b.providerId) await driverFile(q, rq.me, u!.id, b.fullName, b.providerId, rq.ip);
      const out = toApi((await q.query(`${USER} where id = $1`, [u!.id]))[0]!);
      await audit(q, rq.me, 'CREAR', 'users', u!.id, null, out, rq.ip);
      return out;
    });
  });
  app.patch('/users/:id', { config: { roles: ['ADMIN'] } }, async (rq) => {
    const { id } = idParam.parse(rq.params), b = z.object({ fullName: req().optional(), role: role.optional(), providerId: uuid.nullish(), active: z.boolean().optional(), password: pwd.optional() }).parse(rq.body);
    if (id === rq.me.id && (b.active === false || (b.role && b.role !== 'ADMIN'))) throw conflict('PROPIO_USUARIO', 'No podés quitarte el acceso a vos mismo.');
    const hash = b.password ? await hashPassword(b.password) : null;
    return ctx.db.tx(async (q) => {
      const [u] = await q.query(`${USER} where id = $1 and deleted_at is null for update`, [id]);
      if (!u) throw notFound('el usuario');
      const providerId = providerFor(b.role ?? u.role, b.providerId === undefined ? u.provider_id : b.providerId);
      await q.query('update users set full_name = coalesce($2, full_name), role = coalesce($3, role), active = coalesce($4, active), password_hash = coalesce($5, password_hash), provider_id = $6 where id = $1', [id, b.fullName ?? null, b.role ?? null, b.active ?? null, hash, providerId]);
      if ((b.role ?? u.role) === 'CONDUCTOR' && b.providerId) await driverFile(q, rq.me, id, b.fullName ?? u.full_name, b.providerId, rq.ip);
      if (hash || b.active === false || (b.role && b.role !== u.role) || providerId !== u.provider_id) await revokeAll(q, id, ctx.now());
      const out = toApi((await q.query(`${USER} where id = $1`, [id]))[0]!);
      await audit(q, rq.me, hash ? 'EDITAR_Y_CAMBIAR_CLAVE' : 'EDITAR', 'users', id, toApi(u), out, rq.ip);
      return out;
    });
  });
  /** La fila queda, sin clave y con el nombre de usuario libre: viajes, pagos y auditoría apuntan a ella. */
  app.delete('/users/:id', { config: { roles: ['ADMIN'] } }, async (rq) => {
    const { id } = idParam.parse(rq.params);
    if (id === rq.me.id) throw conflict('PROPIO_USUARIO', 'No podés borrar tu propio usuario.');
    return ctx.db.tx(async (q) => {
      const [u] = await q.query(`${USER} where id = $1 and deleted_at is null for update`, [id]);
      if (!u) throw notFound('el usuario');
      // Sin su cuenta, el teléfono no puede enviar los puntos que tenga guardados.
      if ((await q.query("select 1 from trips where status = 'EN_CURSO' and not demo and (started_by = $1 or driver_id in (select id from drivers where user_id = $1)) limit 1", [id]))[0]) throw conflict('VIAJE_EN_CURSO', 'Tiene un viaje en curso. Terminalo primero.');
      await revokeAll(q, id, ctx.now());
      await q.query('delete from push_subscriptions where user_id = $1', [id]);
      await q.query('update drivers set user_id = null where user_id = $1', [id]);
      await q.query("update users set deleted_at = $2, active = false, password_hash = '', locked_until = null, username = username || ' · borrado ' || left(id::text, 8) where id = $1", [id, ctx.now()]);
      await audit(q, rq.me, 'BORRAR', 'users', id, toApi(u), null, rq.ip);
      return { ok: true };
    });
  });
}
