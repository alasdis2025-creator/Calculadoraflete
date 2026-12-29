-- PASO 1 · Muestra qué hay en la base. Solo lee.
select c.relname as tabla,
  (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint as filas,
  pg_size_pretty(pg_total_relation_size(c.oid)) as tamano
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p')
order by 1;
