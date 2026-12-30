-- Un proveedor se puede cargar antes de tener su RUC: queda marcado como pendiente.
alter table providers alter column ruc drop not null;
-- Viajes de prueba sobre camiones reales: se ven, pero no entran en pagos, reportes ni avisos.
alter table trips add column demo boolean not null default false;
alter table drivers add column demo boolean not null default false;
create index trips_demo on trips(truck_id) where demo;
