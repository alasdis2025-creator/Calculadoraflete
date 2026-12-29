-- PASO 2 · BORRA TODO lo que hay en "public": tablas, datos, vistas y funciones.
-- NO SE PUEDE DESHACER. Mirá antes el resultado del paso 1.
-- No toca los usuarios (Authentication) ni los archivos (Storage) de Supabase.
begin;
drop schema public cascade;
create schema public;
grant usage on schema public to postgres, anon, authenticated, service_role;
grant all on schema public to postgres, service_role;
commit;
