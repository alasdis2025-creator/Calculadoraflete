// La base en Supabase: conexión comprobada y tablas cerradas a la clave pública del proyecto.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { buildSql, SQL_FILE } from '../src/build-sql.ts';
import { checkUrl, databaseUrl, migrate, openPglite } from '../src/db.ts';

test('a Supabase solo se conecta con el certificado comprobado', () => {
  const url = 'postgresql://postgres.abc:clave@aws-0-sa-east-1.pooler.supabase.com:5432/postgres';
  assert.throws(() => checkUrl(url), /verify-full/); assert.throws(() => checkUrl(`${url}?sslmode=require`), /verify-full/);
  assert.throws(() => checkUrl(`${url.replace('5432', '6543')}?sslmode=verify-full&sslrootcert=a.crt`), /Session pooler/);
  checkUrl(`${url}?sslmode=verify-full&sslrootcert=a.crt`); checkUrl('postgres://u:p@127.0.0.1:5432/x');
  // Un error de conexión no puede mostrar la clave.
  assert.throws(() => checkUrl('postgresql://postgres:secreta@@@:x/y'), (e: Error) => !e.message.includes('secreta'));
});
test('la clave va aparte y con cualquier símbolo', () => {
  const password = 'a@b#c%41/:?&ñ $', url = databaseUrl({ DATABASE_URL: 'postgresql://postgres.abc@h.pooler.supabase.com:5432/postgres?sslmode=verify-full', DATABASE_PASSWORD: password })!;
  assert.equal(decodeURIComponent(new URL(url).password), password); assert.equal(new URL(url).hostname, 'h.pooler.supabase.com'); assert.equal(databaseUrl({}), undefined); assert.equal(databaseUrl({ DATABASE_URL: 'postgres://u:p@h/x' }), 'postgres://u:p@h/x');
});
test('la clave pública no lee ni escribe ninguna tabla, tampoco las nuevas', async () => {
  const db = await openPglite();
  // Como un proyecto de Supabase: lo que se crea en public nace abierto.
  await db.exec('create role anon; create role authenticated; grant usage on schema public to anon, authenticated; alter default privileges in schema public grant all on tables to anon, authenticated;');
  await migrate(db);
  const open = () => db.query(`select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('anon', c.oid, 'select,insert,update,delete,truncate') or has_table_privilege('authenticated', c.oid, 'select,insert,update,delete,truncate'))`);
  assert.deepEqual(await open(), []);
  await db.exec('create table nueva(id int)'); assert.equal((await open()).length, 1);
  await migrate(db); assert.deepEqual(await open(), []);
  // La API, dueña de las tablas, sigue igual.
  await db.query(`insert into providers(legal_name, ruc) values ('X', '1')`); assert.equal((await db.query('select 1 from providers')).length, 1);
  await db.exec('set role anon'); await assert.rejects(db.query('select * from providers'), /permission denied/); await db.exec('reset role');
  await db.close();
});
test('los SQL para pegar en Supabase borran, crean lo mismo que las migraciones y no pisan una base con datos', async () => {
  const sql = (n: string) => readFile(new URL(`../../../supabase/${n}.sql`, import.meta.url), 'utf8'), create = await readFile(SQL_FILE, 'utf8');
  assert.equal(create.replaceAll('\r\n', '\n'), await buildSql(), 'Falta correr: npm run build-sql -w @alas/api');
  const db = await openPglite();
  await db.exec('create role anon; create role authenticated; create role service_role; alter default privileges grant all on tables to anon, authenticated; create table vieja(id int); insert into vieja values (1), (2);');
  await assert.rejects(db.exec(create), /no está vacía/); await db.exec('rollback'); assert.equal((await db.query('select 1 from vieja')).length, 2);
  await db.exec(await sql('2-borrar')); await db.exec(create);
  const shape = (d: typeof db) => d.query(`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' order by 1, 2`), rest = (d: typeof db) => d.query(`select (select count(*)::int from pg_trigger where not tgisinternal) as triggers, (select count(*)::int from pg_indexes where schemaname = 'public') as indexes, (select count(*)::int from pg_constraint where connamespace = 'public'::regnamespace) as rules, (select count(*)::int from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity) as open`);
  const own = await openPglite(); await migrate(own);
  assert.deepEqual(await shape(db), await shape(own)); assert.deepEqual(await rest(db), await rest(own)); assert.equal((await rest(db))[0]!.open, 0);
  assert.equal((await db.query("select 1 from pg_class c where relnamespace = 'public'::regnamespace and relkind = 'r' and has_table_privilege('anon', c.oid, 'select')")).length, 0);
  assert.deepEqual(await migrate(db), []);
  await db.close(); await own.close();
});
