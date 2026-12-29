// Muestra qué hay en la base de DATABASE_URL. Solo lee: no crea, cambia ni borra nada.
import { checkUrl, databaseUrl } from './db.ts';
const DATABASE_URL = databaseUrl();
if (!DATABASE_URL) { console.error('Falta DATABASE_URL en services/api/.env.'); process.exit(1); }
try { checkUrl(DATABASE_URL); } catch (e) { console.error((e as Error).message); process.exit(1); }
const { default: pg } = await import('pg');
let db: InstanceType<typeof pg.Client> | null = null;
try {
  db = new pg.Client({ connectionString: DATABASE_URL, connectionTimeoutMillis: 15_000 });
  await db.connect();
  await db.query('begin read only');
  const all = async (sql: string) => (await db!.query(sql)).rows as Record<string, any>[], mb = (n: unknown) => `${(Number(n) / 1_048_576).toFixed(1)} MB`;
  const [v] = await all(`select current_setting('server_version') as v, current_setting('TimeZone') as tz, pg_database_size(current_database()) as size`);
  console.log(`PostgreSQL ${v!.v} · hora ${v!.tz} · ${mb(v!.size)}`);
  const t0 = performance.now(); for (let i = 0; i < 5; i++) await db.query('select 1'); console.log(`Demora por consulta: ${Math.round((performance.now() - t0) / 5)} ms`);
  // Lo propio de Supabase (auth, storage…) no se lista: solo si tiene usuarios o archivos.
  const own = `not in ('pg_catalog','information_schema','auth','storage','realtime','vault','extensions','graphql','graphql_public','pgbouncer','supabase_functions','supabase_migrations','net','cron','pgsodium','pgsodium_masks','_realtime','_analytics','_supavisor') and n.nspname not like 'pg\\_%'`;
  const tables = await all(`select n.nspname as s, c.relname as t, pg_total_relation_size(c.oid) as size, c.relrowsecurity as rls from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r','p') and n.nspname ${own} order by 1, 2`);
  console.log(tables.length ? '\nTablas:' : '\nSin tablas.');
  for (const t of tables) { const id = (x: string) => `"${x.replaceAll('"', '""')}"`, [n] = await all(`select count(*) as n from ${id(t.s)}.${id(t.t)}`); console.log(`  ${t.s}.${t.t} · ${n!.n} filas · ${mb(t.size)}${t.rls ? '' : ' · abierta (sin RLS)'}`); }
  const [o] = await all(`select (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('v','m') and n.nspname ${own}) as views, (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname ${own} and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')) as functions`);
  console.log(`Vistas: ${o!.views} · Funciones: ${o!.functions}`);
  for (const [name, table] of [['Usuarios de Supabase', 'auth.users'], ['Archivos guardados', 'storage.objects']] as const) {
    const [x] = await all(`select exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname || '.' || c.relname = '${table}' and has_schema_privilege(n.oid, 'usage') and has_table_privilege(c.oid, 'select')) as ok`);
    if (x!.ok) console.log(`${name}: ${(await all(`select count(*) as n from ${table}`))[0]!.n}`);
  }
} catch (e: any) {
  // El detalle técnico puede traer la dirección con la clave.
  const why: Record<string, string> = { '28P01': 'Usuario o clave incorrectos.', ENOTFOUND: 'No se encontró el servidor. Usá la dirección de "Session pooler".', ENOENT: 'No está el archivo del certificado (sslrootcert).', ETIMEDOUT: 'El servidor no respondió.', SELF_SIGNED_CERT_IN_CHAIN: 'El certificado no corresponde a este servidor.' };
  console.error(why[e?.code] ?? `No se pudo revisar la base (${e?.code ?? 'sin código'}).`); process.exitCode = 1;
} finally { await db?.end().catch(() => {}); }
