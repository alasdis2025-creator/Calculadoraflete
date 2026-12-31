-- Cada reporte que se saca queda guardado: qué viajes tenía, quién lo sacó y cada vez que se volvió a descargar.
create sequence trip_report_seq;
create table trip_reports (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  -- null: la oficina sacó uno con viajes de varios proveedores.
  provider_id uuid references providers(id),
  -- Lo que saca la oficina no cuenta como hecho por el proveedor, ni él lo ve.
  by_office boolean not null,
  format text not null check (format in ('LISTA','HOJAS','COMPLETO')),
  date_from date not null, date_to date not null,
  trips int not null check (trips > 0),
  distance_m bigint not null,
  amount_pyg bigint not null default 0, amount_usd bigint not null default 0,
  -- Si muestra importes o por dónde anduvo cada viaje: no todos los roles ven las dos cosas.
  prices boolean not null, located boolean not null,
  -- Cuántos de sus viajes ya estaban en otro.
  repeated int not null default 0,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  -- El mismo archivo que se entregó: volver a bajarlo no lo recalcula.
  pdf bytea not null
);
create index on trip_reports(created_at desc, id);
create index on trip_reports(provider_id, created_at desc);
-- `trip_id` sin referencia: si se borra un viaje de prueba, el reporte sigue diciendo qué tenía.
create table trip_report_items (
  report_id uuid not null references trip_reports(id) on delete cascade,
  trip_id uuid not null,
  position int not null,
  repeated boolean not null,
  row jsonb not null,
  primary key (report_id, trip_id)
);
create index on trip_report_items(trip_id);
create table trip_report_downloads (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references trip_reports(id) on delete cascade,
  user_id uuid not null references users(id),
  by_office boolean not null,
  at timestamptz not null default now()
);
create index on trip_report_downloads(report_id, at desc);
create index on trip_report_downloads(at desc);
