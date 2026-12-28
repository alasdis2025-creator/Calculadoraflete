-- Conversación entre la oficina y cada proveedor. Los avisos (accidente, avería…) son mensajes que además abren una alerta.
create table messages (
  id uuid primary key,
  -- Orden de llegada: sirve para paginar y para saber hasta dónde se leyó.
  seq bigint generated always as identity unique,
  provider_id uuid not null references providers(id),
  sender_id uuid not null references users(id),
  from_office boolean not null,
  kind text not null default 'TEXTO' check (kind in ('TEXTO','ACCIDENTE','AVERIA','DEMORA','OTRO')),
  body text not null default '' check (length(body) <= 2000),
  trip_id uuid references trips(id), truck_id uuid references trucks(id), driver_id uuid references drivers(id),
  lat double precision, lon double precision,
  -- Cuándo se escribió: sin señal puede llegar mucho después.
  sent_at timestamptz not null, created_at timestamptz not null default now(),
  check (kind in ('ACCIDENTE','AVERIA','DEMORA') or length(btrim(body)) > 0),
  check ((lat is null) = (lon is null))
);
create index on messages(provider_id, seq desc);
create index on messages(sent_at desc) where kind <> 'TEXTO';
create table message_reads (
  user_id uuid not null references users(id), provider_id uuid not null references providers(id),
  last_seq bigint not null, read_at timestamptz not null,
  primary key (user_id, provider_id)
);

alter table alerts drop constraint alerts_kind_check;
alter table alerts add constraint alerts_kind_check check (kind in ('PARADA_PROLONGADA','PERDIDA_GPS','SIN_SINCRONIZAR','DESVIO_RUTA','VIAJE_PROLONGADO','KM_INCONSISTENTE','SIN_MOVIMIENTO','FINALIZACION_PENDIENTE','CONFLICTO_VIAJE','REPORTE'));

-- La actividad se arma por fecha.
create index on trips(started_at desc) where started_at is not null;
create index on trips(finished_at desc) where finished_at is not null;
create index on stops(started_at desc);
