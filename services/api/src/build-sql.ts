// Junta las migraciones en supabase/3-crear.sql, para pegar en el SQL Editor. Se vuelve a generar con cada migración nueva: npm run build-sql -w @alas/api
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { CLOSE_TABLES } from './db.ts';

export const SQL_FILE = fileURLToPath(new URL('../../../supabase/3-crear.sql', import.meta.url));
export async function buildSql() {
  const dir = fileURLToPath(new URL('../migrations/', import.meta.url)), names = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const files = await Promise.all(names.map(async (n) => `-- ── ${n}\n${(await readFile(dir + n, 'utf8')).replaceAll('\r\n', '\n').trim()}\n`));
  return `-- PASO 3 · Crea la base de ALAS FLEET, vacía. Si algo falla, no queda nada a medias.
-- Archivo generado desde services/api/migrations: no editar a mano.
begin;
do $$ begin
  if exists (select 1 from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','p')) then
    raise exception 'La base no está vacía. No se cambió nada.';
  end if;
end $$;

${files.join('\n')}
-- ── Qué migraciones ya están: la API no las repite.
create table schema_migrations (name text primary key, applied_at timestamptz not null default now());
insert into schema_migrations(name) values ${names.map((n) => `('${n}')`).join(', ')};

-- ── Cierra las tablas a la clave pública de Supabase.
${CLOSE_TABLES};
commit;

select count(*) as tablas_creadas from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','p');
`;
}
if (import.meta.main) { await writeFile(SQL_FILE, await buildSql()); console.log('Listo: supabase/3-crear.sql'); }
