// La app Android: el administrador publica cada versión y los teléfonos la bajan de acá.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ApkError, readApk } from './apk.ts';
import { audit } from './context.ts';
import type { Ctx } from './context.ts';
import { toApi } from './db.ts';
import type { Row } from './db.ts';
import { ApiError, bad, conflict, notFound } from './errors.ts';
import { uuid } from './schemas.ts';

const TYPE = 'application/vnd.android.package-archive', MAX_MB = 250;
/** Solo se publica nuestra app: subir otro APK por error le llegaría a todos los conductores. */
const PACKAGE = process.env.APP_PACKAGE || 'com.alas.fleet.conductor';
const LIST = 'select r.id, r.version_code, r.version_name, r.size_bytes::float8 as size_bytes, r.sha256, r.notes, r.active, r.created_at, u.full_name as created_by_name from app_releases r join users u on u.id = r.created_by';
const LATEST = 'select id, version_code, version_name, size_bytes::float8 as size_bytes, sha256, notes, created_at from app_releases where active order by version_code desc limit 1';

export function releaseRoutes(app: FastifyInstance, ctx: Ctx, dir = process.env.APP_DIR || '.data/app') {
  const roles = { roles: ['ADMIN'] }, file = (id: string) => join(dir, `${id}.apk`), open = { public: true, rateLimit: { max: 120, timeWindow: '1 minute' } };
  // El archivo pasa directo al disco, sin entrar a la memoria. Esta entrega solo la recibe la ruta de publicar.
  app.addContentTypeParser(TYPE, (_rq, body, done) => done(null, body));

  app.get('/app/releases', { config: roles }, async () => ({ package: PACKAGE, items: (await ctx.db.query(`${LIST} order by r.version_code desc`)).map((r) => toApi(r)) }));
  app.post('/app/releases', { config: roles }, async (rq) => {
    const { notes } = z.object({ notes: z.string().trim().max(200).optional() }).parse(rq.query);
    if (rq.headers['content-type'] !== TYPE) throw bad('APK_INVALIDO', 'Elegí un archivo APK.');
    if (Number(rq.headers['content-length'] ?? 0) > MAX_MB * 1024 * 1024) throw new ApiError(413, 'MUY_GRANDE', `Hasta ${MAX_MB} MB.`);
    await mkdir(dir, { recursive: true });
    const id = randomUUID(), part = join(dir, `${id}.part`), hash = createHash('sha256');
    let size = 0;
    const count = new Transform({ transform(chunk: Buffer, _e, next) { size += chunk.length; if (size > MAX_MB * 1024 * 1024) { next(new ApiError(413, 'MUY_GRANDE', `Hasta ${MAX_MB} MB.`)); return; } hash.update(chunk); next(null, chunk); } });
    try {
      await pipeline(rq.body as Readable, count, createWriteStream(part, { flags: 'wx' }));
      const apk = await readApk(part).catch((e: unknown) => { throw e instanceof ApkError ? bad(e.code, e.message) : e; });
      if (apk.package !== PACKAGE) throw bad('OTRA_APP', `Es otra app (${apk.package.slice(0, 80)}).`);
      // Lo instalado con la clave de prueba después no se puede actualizar sin desinstalar, y eso borra viajes sin enviar.
      if (apk.debug) throw bad('FIRMA_DE_PRUEBA', 'Está firmado con la clave de prueba. Compilalo con la clave de ALAS.');
      return await ctx.db.tx(async (q) => {
        await q.query('lock table app_releases in exclusive mode');
        const [last] = await q.query('select version_code, signer from app_releases order by version_code desc limit 1');
        if (last && apk.versionCode <= last.version_code) throw conflict('VERSION_VIEJA', `Tiene que ser posterior a la ${last.version_code}. Esta es la ${apk.versionCode}.`);
        if (last && apk.signer !== last.signer) throw conflict('OTRA_FIRMA', 'Está firmado con otra clave: los teléfonos no podrían actualizar.');
        await q.query('insert into app_releases(id, version_code, version_name, size_bytes, sha256, signer, notes, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [id, apk.versionCode, apk.versionName.slice(0, 60), size, hash.digest('hex'), apk.signer, notes || null, rq.me.id, ctx.now()]);
        await audit(q, rq.me, 'PUBLICAR_APP', 'app_releases', id, null, { versionName: apk.versionName, versionCode: apk.versionCode, notes: notes || null }, rq.ip);
        // Si no queda en su lugar, tampoco queda anotada.
        await rename(part, file(id));
        return toApi((await q.query(`${LIST} where r.id = $1`, [id]))[0]!);
      });
    } finally { await rm(part, { force: true }); }
  });
  /** Retirar una versión con fallas: deja de ofrecerse. Lo ya instalado sigue igual, porque Android no vuelve atrás. */
  app.patch('/app/releases/:id', { config: roles }, async (rq) => {
    const { id } = z.object({ id: uuid }).parse(rq.params), { active } = z.strictObject({ active: z.boolean() }).parse(rq.body);
    return ctx.db.tx(async (q) => {
      const [was] = await q.query('select active, version_name from app_releases where id = $1 for update', [id]);
      if (!was) throw notFound('la versión');
      if (was.active !== active) { await q.query('update app_releases set active = $2 where id = $1', [id, active]); await audit(q, rq.me, active ? 'REPONER_APP' : 'RETIRAR_APP', 'app_releases', id, { active: was.active, versionName: was.version_name }, { active, versionName: was.version_name }, rq.ip); }
      return toApi((await q.query(`${LIST} where r.id = $1`, [id]))[0]!);
    });
  });

  // Sin ingresar: el enlace se abre en teléfonos que todavía no tienen la app.
  app.get('/app/android', { config: open }, async () => { const [r] = await ctx.db.query(LATEST); if (!r) return { release: null }; const { id, ...release } = toApi<Row>(r); return { release }; });
  app.get('/app/android/download', { config: open }, async (rq, rp) => {
    const [r] = await ctx.db.query(LATEST);
    if (!r) throw notFound('la app');
    const size = await stat(file(r.id)).then((s) => s.size, () => null);
    if (size === null) throw notFound('el archivo de la app');
    rp.type(TYPE).header('content-disposition', `attachment; filename="ALAS-Fleet-${String(r.version_name).replace(/[^\w.-]/g, '')}.apk"`).header('accept-ranges', 'bytes').header('etag', `"${r.sha256}"`).header('cache-control', 'no-cache');
    // Con mala señal, el teléfono retoma la descarga donde quedó.
    const m = /^bytes=(\d+)-(\d*)$/.exec(rq.headers.range ?? ''), same = !rq.headers['if-range'] || rq.headers['if-range'] === `"${r.sha256}"`;
    if (m && same) {
      const from = Number(m[1]), to = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (from > to) { rp.header('content-range', `bytes */${size}`); throw new ApiError(416, 'RANGO', 'Pedido fuera del archivo.'); }
      return rp.code(206).header('content-range', `bytes ${from}-${to}/${size}`).header('content-length', to - from + 1).send(createReadStream(file(r.id), { start: from, end: to }));
    }
    return rp.header('content-length', size).send(createReadStream(file(r.id)));
  });
}
