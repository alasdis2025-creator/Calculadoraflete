-- PASO 3 · Crea la base de ALAS FLEET, vacía. Si algo falla, no queda nada a medias.
-- Archivo generado desde services/api/migrations: no editar a mano.
begin;
do $$ begin
  if exists (select 1 from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','p')) then
    raise exception 'La base no está vacía. No se cambió nada.';
  end if;
end $$;

-- ── 001_schema.sql
-- ALAS FLEET · esquema inicial. PostgreSQL 15+ (en desarrollo corre igual sobre PGlite).
-- Las reglas que no se pueden romper viven acá, no solo en la API.

create table users (
  id uuid primary key default gen_random_uuid(),
  username text not null unique check (username = lower(username)),
  full_name text not null,
  role text not null check (role in ('ADMIN','OPERADOR','FINANZAS','CONDUCTOR')),
  password_hash text not null,
  active boolean not null default true,
  failed_logins int not null default 0,
  locked_until timestamptz,
  privacy_accepted_at timestamptz,
  created_at timestamptz not null default now()
);
create table sessions (
  token_hash text primary key,
  user_id uuid not null references users(id),
  device_id text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create index on sessions(user_id);

create table providers (
  id uuid primary key default gen_random_uuid(),
  legal_name text not null,
  ruc text not null unique,
  contact text, phone text, email text, notes text, payment_terms text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table drivers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references users(id),
  provider_id uuid not null references providers(id),
  full_name text not null,
  phone text,
  active boolean not null default true
);
create table trucks (
  id uuid primary key default gen_random_uuid(),
  plate text not null unique check (plate = upper(plate)),
  brand text, model text, year int check (year between 1950 and 2100),
  provider_id uuid not null references providers(id),
  vehicle_type text not null check (vehicle_type in ('CAMIONETA','FURGON','CAMION_LIVIANO','CAMION_MEDIANO','CAMION_PESADO','TRACTO')),
  size text check (size in ('CHICO','GRANDE')), -- cómo se dibuja; vacío = según vehicle_type
  capacity_kg numeric(10,2),
  odometer_ref_km numeric(10,1),
  status text not null default 'ACTIVO' check (status in ('ACTIVO','MANTENIMIENTO','INACTIVO')),
  created_at timestamptz not null default now()
);
-- Historial de asignaciones: se cierra la fila vigente y se abre otra. Nunca se pisa.
create table truck_assignments (
  id uuid primary key default gen_random_uuid(),
  truck_id uuid not null references trucks(id),
  provider_id uuid not null references providers(id),
  driver_id uuid references drivers(id),
  valid_from timestamptz not null default now(),
  valid_to timestamptz,
  assigned_by uuid references users(id),
  check (valid_to is null or valid_to >= valid_from)
);
create unique index one_open_assignment on truck_assignments(truck_id) where valid_to is null;
create index on truck_assignments(driver_id) where valid_to is null;

create table places (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('DEPOSITO','SUCURSAL','CLIENTE','CARGA','DESCARGA','POI')),
  lat double precision not null check (lat between -90 and 90),
  lon double precision not null check (lon between -180 and 180),
  radius_m int not null default 150 check (radius_m between 20 and 5000),
  address text,
  active boolean not null default true
);
create table routes (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  origin_place_id uuid not null references places(id),
  destination_place_id uuid not null references places(id),
  -- Solo la completa un motor de rutas real; null = no disponible.
  planned_m int check (planned_m > 0),
  planned_source text,
  geometry jsonb,
  active boolean not null default true
);

create sequence trip_code_seq;
create table trips (
  id uuid primary key,
  code text not null unique default ('VJ-' || lpad(nextval('trip_code_seq')::text, 6, '0')),
  status text not null check (status in ('PROGRAMADO','EN_CURSO','FINALIZADO','EN_REVISION','APROBADO','LIQUIDADO','ANULADO')),
  provider_id uuid not null references providers(id),
  truck_id uuid not null references trucks(id),
  driver_id uuid not null references drivers(id),
  route_id uuid references routes(id),
  origin_place_id uuid references places(id),
  destination_place_id uuid references places(id),
  origin_text text, destination_text text,
  scheduled_for timestamptz,
  started_at timestamptz, finished_at timestamptz,
  start_lat double precision, start_lon double precision,
  odometer_start_km numeric(10,1) check (odometer_start_km >= 0),
  odometer_end_km numeric(10,1) check (odometer_end_km >= 0),
  -- Último seq que el teléfono dice haber capturado: permite saber si faltan puntos por llegar.
  last_seq int,
  gps_m int not null default 0,
  coverage numeric(5,4),
  route_m int,
  recognized_m int check (recognized_m >= 0),
  -- SUGERIDO: coincidencia de fuentes calculada por el motor. AJUSTE: lo fijó una persona, con motivo.
  recognized_source text check (recognized_source in ('SUGERIDO','AJUSTE')),
  -- De qué equipo salen los km GPS; teléfono y rastreador nunca se mezclan.
  gps_source text check (gps_source in ('APP','DISPOSITIVO')),
  validation jsonb,
  -- Llegaron datos y falta recalcular. Se marca en la misma transacción que los guarda.
  dirty boolean not null default false,
  -- Si el recálculo falla se posterga este viaje, sin frenar a los demás.
  process_error text, process_retry_at timestamptz,
  -- Otro viaje activo del mismo camión o conductor al sincronizar: se guarda igual y queda para revisar.
  conflict_with uuid references trips(id),
  review_reasons jsonb not null default '[]',
  notes text, operator_notes text,
  void_reason text,
  created_at timestamptz not null default now(),
  received_at timestamptz not null default now()
);
create unique index one_active_trip_per_truck on trips(truck_id) where status = 'EN_CURSO' and conflict_with is null;
create unique index one_active_trip_per_driver on trips(driver_id) where status = 'EN_CURSO' and conflict_with is null;
create index on trips(provider_id, started_at desc);
create index on trips(truck_id, started_at desc);
create index on trips(status);
create index on trips(id) where dirty;
-- Orden de la lista de viajes: con él se leen 100 filas y no la tabla entera.
create index trips_list on trips((coalesce(started_at, scheduled_for, created_at)) desc, id);

create table gps_points (
  id uuid primary key,
  trip_id uuid references trips(id),
  truck_id uuid not null references trucks(id),
  seq int not null,
  lat double precision not null, lon double precision not null,
  device_time timestamptz not null,
  received_at timestamptz not null default now(),
  accuracy_m double precision, speed_mps double precision, heading_deg double precision, altitude_m double precision,
  source text not null check (source in ('APP_ANDROID','APP_IOS','DISPOSITIVO')),
  battery_pct double precision, online boolean, mocked boolean,
  -- Lo calcula el motor; el dato crudo no se toca.
  verdict text
);
create index on gps_points(trip_id, device_time, seq);
create index on gps_points(truck_id, device_time desc);

create table truck_live (
  truck_id uuid primary key references trucks(id),
  trip_id uuid references trips(id),
  lat double precision, lon double precision,
  speed_mps double precision, heading_deg double precision, accuracy_m double precision, battery_pct double precision,
  gps_time timestamptz,          -- último punto GPS (hora del dispositivo)
  last_contact timestamptz,      -- última comunicación con el servidor
  pending_count int not null default 0,
  gps_state text not null default 'DESCONOCIDO'
);

create table stops (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references trips(id),
  lat double precision not null, lon double precision not null,
  started_at timestamptz not null, ended_at timestamptz,
  duration_s int not null,
  kind text not null check (kind in ('NORMAL','PROLONGADA','EN_DEPOSITO','EN_DESTINO','POSIBLE_INCIDENCIA')),
  place_id uuid references places(id),
  alert boolean not null default false,
  driver_note text, operator_note text,
  unique (trip_id, started_at)
);
create table trip_events (
  id uuid primary key,
  trip_id uuid not null references trips(id),
  kind text not null,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  lat double precision, lon double precision, note text
);
create index on trip_events(trip_id, occurred_at);
create table alerts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('PARADA_PROLONGADA','PERDIDA_GPS','SIN_SINCRONIZAR','DESVIO_RUTA','VIAJE_PROLONGADO','KM_INCONSISTENTE','SIN_MOVIMIENTO','FINALIZACION_PENDIENTE','CONFLICTO_VIAJE')),
  trip_id uuid references trips(id),
  truck_id uuid references trucks(id),
  provider_id uuid references providers(id),
  detail text not null,
  -- Evita repetir la misma alerta en cada evaluación.
  dedupe_key text not null unique,
  created_at timestamptz not null default now(),
  resolved_at timestamptz, resolved_by uuid references users(id), resolution text
);
create index on alerts(created_at desc, id);

create table tariffs (
  id uuid primary key default gen_random_uuid(),
  truck_id uuid references trucks(id),
  provider_id uuid references providers(id),
  vehicle_type text, route_id uuid references routes(id),
  price_per_km numeric(14,4) not null check (price_per_km > 0),
  currency text not null check (currency in ('PYG','USD')),
  valid_from date not null, valid_to date,
  active boolean not null default true,
  notes text,
  created_by uuid references users(id), created_at timestamptz not null default now(),
  check (valid_to is null or valid_to >= valid_from),
  check (truck_id is null or (provider_id is null and vehicle_type is null and route_id is null)),
  check (vehicle_type is null or route_id is null)
);

-- Correcciones de km: motivo obligatorio, valor anterior y nuevo. Solo se agregan.
create table km_adjustments (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references trips(id),
  previous_m int, corrected_m int not null check (corrected_m >= 0),
  reason text not null check (length(trim(reason)) >= 10),
  user_id uuid not null references users(id),
  created_at timestamptz not null default now()
);

create sequence settlement_code_seq;
create table settlements (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default ('LQ-' || lpad(nextval('settlement_code_seq')::text, 6, '0')),
  provider_id uuid not null references providers(id),
  period_from date not null, period_to date not null,
  currency text not null check (currency in ('PYG','USD')),
  status text not null default 'BORRADOR' check (status in ('BORRADOR','APROBADA','PAGADA','ANULADA')),
  total_minor bigint not null default 0,
  created_by uuid not null references users(id), created_at timestamptz not null default now(),
  approved_by uuid references users(id), approved_at timestamptz,
  void_reason text
);
-- Copia congelada de todo lo que determinó el importe.
create table settlement_items (
  id uuid primary key default gen_random_uuid(),
  settlement_id uuid not null references settlements(id),
  trip_id uuid not null references trips(id),
  gps_m int not null, odometer_m int, recognized_m int not null,
  tariff_id uuid not null references tariffs(id),
  tariff_level text not null, price_per_km numeric(14,4) not null, currency text not null,
  base_minor bigint not null, extras_minor bigint not null default 0, total_minor bigint not null,
  -- Detalle de los adicionales tal como se liquidaron.
  extras jsonb not null default '[]',
  voided boolean not null default false,
  check (total_minor = base_minor + extras_minor)
);
-- Un viaje no se puede liquidar dos veces.
create unique index one_live_item_per_trip on settlement_items(trip_id) where not voided;
create index on settlement_items(settlement_id);
create table settlement_extras (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references trips(id),
  kind text not null check (kind in ('VIATICO','PEAJE','AJUSTE')),
  amount_minor bigint not null, currency text not null,
  reason text not null check (length(trim(reason)) >= 5),
  created_by uuid not null references users(id), created_at timestamptz not null default now(),
  settlement_item_id uuid references settlement_items(id),
  check (kind = 'AJUSTE' or amount_minor > 0)
);
create table payments (
  id uuid primary key default gen_random_uuid(),
  settlement_id uuid not null unique references settlements(id),
  paid_on date not null, method text not null, reference text not null,
  amount_minor bigint not null, currency text not null,
  registered_by uuid not null references users(id), registered_at timestamptz not null default now()
);

create table settings (key text primary key, value jsonb not null, updated_by uuid references users(id), updated_at timestamptz not null default now());
create table sync_batches (batch_id uuid primary key, user_id uuid not null references users(id), device_id text not null, received_at timestamptz not null default now(), counts jsonb not null);
-- Rastreadores dedicados: IMEI ↔ camión.
create table devices (
  id uuid primary key default gen_random_uuid(),
  imei text not null unique, truck_id uuid references trucks(id),
  model text, sim_iccid text, active boolean not null default true, last_contact timestamptz
);

create table audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid references users(id),
  action text not null, entity text not null, entity_id text,
  before jsonb, after jsonb, ip text
);
create index on audit_log(entity, entity_id);

-- ───────── Inmutabilidad ─────────
create function forbid_change() returns trigger language plpgsql as $$
begin raise exception 'INMUTABLE: % no admite %', tg_table_name, tg_op using errcode = 'P0001'; end $$;
create trigger audit_immutable before update or delete on audit_log for each row execute function forbid_change();
create trigger km_adj_immutable before update or delete on km_adjustments for each row execute function forbid_change();
create trigger payments_immutable before update or delete on payments for each row execute function forbid_change();

-- El crudo GPS no cambia: solo se puede escribir el veredicto.
create function gps_raw_immutable() returns trigger language plpgsql as $$
begin
  if (to_jsonb(new) - 'verdict') is distinct from (to_jsonb(old) - 'verdict') then
    raise exception 'INMUTABLE: el punto GPS original no se modifica' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger gps_raw before update on gps_points for each row execute function gps_raw_immutable();

-- Los importes de una liquidación quedan fijos desde que se crean; solo se puede anular la línea, y no si está pagada.
create function settlement_item_guard() returns trigger language plpgsql as $$
declare st text;
begin
  if tg_op = 'DELETE' then raise exception 'INMUTABLE: las líneas de liquidación no se borran' using errcode = 'P0001'; end if;
  if (to_jsonb(new) - 'voided') is distinct from (to_jsonb(old) - 'voided') or (old.voided and not new.voided) then
    raise exception 'INMUTABLE: la línea de liquidación está congelada' using errcode = 'P0001';
  end if;
  select status into st from settlements where id = old.settlement_id;
  if st = 'PAGADA' then raise exception 'INMUTABLE: liquidación pagada' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger settlement_item_frozen before update or delete on settlement_items for each row execute function settlement_item_guard();

create function settlement_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'INMUTABLE: las liquidaciones no se borran' using errcode = 'P0001'; end if;
  if old.status in ('PAGADA','ANULADA') then raise exception 'INMUTABLE: liquidación %', old.status using errcode = 'P0001'; end if;
  if not ((old.status = new.status) or (old.status = 'BORRADOR' and new.status in ('APROBADA','ANULADA')) or (old.status = 'APROBADA' and new.status in ('PAGADA','ANULADA'))) then
    raise exception 'TRANSICION: % -> %', old.status, new.status using errcode = 'P0001';
  end if;
  if old.status = 'APROBADA' and (new.total_minor <> old.total_minor or new.provider_id <> old.provider_id or new.currency <> old.currency) then
    raise exception 'INMUTABLE: liquidación aprobada' using errcode = 'P0001';
  end if;
  if new.status = 'PAGADA' and not exists (select 1 from payments p where p.settlement_id = new.id and p.amount_minor = new.total_minor and p.currency = new.currency) then
    raise exception 'PAGO: falta el registro de pago por el total' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger settlement_transitions before update or delete on settlements for each row execute function settlement_guard();

-- Los km reconocidos solo cambian junto con un ajuste registrado, y nunca después de aprobar.
create function trip_km_guard() returns trigger language plpgsql as $$
begin
  if new.recognized_m is distinct from old.recognized_m then
    if old.status in ('APROBADO','LIQUIDADO','ANULADO') then
      raise exception 'INMUTABLE: km de un viaje %', old.status using errcode = 'P0001';
    end if;
    -- El motor puede recalcular su sugerencia mientras ninguna persona haya ajustado los km.
    if new.recognized_source is not distinct from 'SUGERIDO' and not exists (select 1 from km_adjustments a where a.trip_id = new.id) then
      return new;
    end if;
    if not exists (select 1 from km_adjustments a where a.trip_id = new.id and a.corrected_m = new.recognized_m
                   and a.previous_m is not distinct from old.recognized_m) then
      raise exception 'AUDITORIA: cambio de km sin ajuste registrado' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger trip_km before update on trips for each row execute function trip_km_guard();

-- Una tarifa ya usada no cambia de precio ni alcance: se cierra y se crea otra.
create function tariff_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' or (to_jsonb(new) - 'valid_to' - 'active' - 'notes') is distinct from (to_jsonb(old) - 'valid_to' - 'active' - 'notes') then
    raise exception 'INMUTABLE: cerrá la vigencia y creá una tarifa nueva' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger tariff_frozen before update or delete on tariffs for each row execute function tariff_guard();

-- ── 002_fixed_price_and_office_close.sql
-- Tarifa por km o precio fijo por viaje: exactamente uno de los dos.
alter table tariffs alter column price_per_km drop not null;
alter table tariffs add column fixed_minor bigint check (fixed_minor > 0);
alter table tariffs add constraint tariff_one_price check ((price_per_km is null) <> (fixed_minor is null));

-- La línea guarda la forma de cobro con la que se calculó. A precio fijo, los km pueden no estar reconocidos.
alter table settlement_items alter column price_per_km drop not null;
alter table settlement_items alter column recognized_m drop not null;
alter table settlement_items add column fixed_minor bigint;
alter table settlement_items add constraint item_one_price check ((price_per_km is null) <> (fixed_minor is null));
alter table settlement_items add constraint item_km check (price_per_km is null or recognized_m is not null);
alter table settlement_items add constraint item_fixed_base check (fixed_minor is null or base_minor = fixed_minor);

-- Viaje cerrado desde la oficina porque el teléfono no pudo hacerlo.
alter table trips add column closed_by uuid references users(id);
alter table trips add column close_reason text;
alter table trips add constraint close_needs_reason check (closed_by is null or length(trim(close_reason)) >= 10);

-- ── 003_provider_accounts.sql
-- Cuenta del proveedor: la comparten sus choferes y solo ve lo suyo.
alter table users drop constraint users_role_check;
alter table users add constraint users_role_check check (role in ('ADMIN','OPERADOR','FINANZAS','CONDUCTOR','PROVEEDOR'));
alter table users add column provider_id uuid references providers(id);
alter table users add constraint user_provider check ((role = 'PROVEEDOR') = (provider_id is not null));

-- Viaje iniciado desde el mapa: quién lo inició y qué equipo manda la ubicación. Vacío = lo inició la app del conductor.
alter table trips add column started_by uuid references users(id);
alter table trips add column device_id text;
-- Un teléfono sigue un solo viaje. Que un camión no esté en dos lo asegura one_active_trip_per_truck.
create unique index one_active_trip_per_device on trips(device_id) where status = 'EN_CURSO' and device_id is not null;

-- WEB: teléfono con el mapa abierto en el navegador.
alter table gps_points drop constraint gps_points_source_check;
alter table gps_points add constraint gps_points_source_check check (source in ('APP_ANDROID','APP_IOS','WEB','DISPOSITIVO'));

-- ── 004_messages.sql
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

-- ── 005_push.sql
-- Notificaciones al teléfono, aunque esté bloqueado o con el navegador cerrado.
-- Claves del servidor que se crean solas la primera vez.
create table app_keys (name text primary key, value jsonb not null, created_at timestamptz not null default now());
create table push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  -- Un navegador tiene una sola suscripción: si entra otra persona, pasa a ser suya.
  endpoint text not null unique,
  p256dh text not null, auth text not null,
  user_id uuid not null references users(id),
  -- Al salir de esa sesión deja de recibir.
  session_hash text not null,
  -- También salidas, paradas, llegadas y cierres; si no, solo mensajes y avisos.
  trips boolean not null default true,
  created_at timestamptz not null
);
create index on push_subscriptions(user_id);
-- Lo ya notificado: ni un reinicio ni dos vueltas a la vez lo repiten.
create table push_log (key text primary key, at timestamptz not null);

-- ── 006_access.sql
-- Quién entra, desde dónde y hasta cuándo. Los intentos fallidos van aparte: no llegan a tener sesión.
alter table sessions add column ip text, add column user_agent text, add column last_seen_at timestamptz;
create index on sessions(created_at desc);
create table login_failures (
  id bigint generated always as identity primary key,
  at timestamptz not null,
  -- Vacío: ese usuario no existe. Lo que se escribió no se guarda, porque a veces ahí va la contraseña.
  user_id uuid references users(id),
  locked boolean not null default false,
  ip text, user_agent text
);
create index on login_failures(at desc);
create index on audit_log(at desc);
create index on audit_log(user_id, id desc);

-- ── 007_home.sql
-- La casa central de ALAS: un tipo de lugar propio, con su dibujo en el mapa.
alter table places drop constraint places_kind_check;
alter table places add constraint places_kind_check check (kind in ('CENTRAL','DEPOSITO','SUCURSAL','CLIENTE','CARGA','DESCARGA','POI'));

-- ── 008_open_truck.sql
-- Tercer modelo del mapa: camión de carrocería abierta. No interviene en las tarifas.
alter table trucks drop constraint trucks_size_check;
alter table trucks add constraint trucks_size_check check (size in ('CHICO','GRANDE','ABIERTO'));

-- ── 009_preview.sql
-- Vista previa: un administrador mira el sistema como otra cuenta. Es de solo lectura y no cuenta como entrada de esa persona.
alter table sessions add column preview_by uuid references users(id);
create index on sessions(preview_by) where preview_by is not null;

-- ── 010_app_releases.sql
-- Versiones de la app Android. El archivo queda en el disco del servidor; acá, qué es y quién lo publicó.
create table app_releases (
  id uuid primary key default gen_random_uuid(),
  version_code integer not null unique check (version_code > 0),
  version_name text not null,
  size_bytes bigint not null,
  sha256 text not null,
  -- Huella del certificado con el que está firmada: Android solo actualiza con la misma.
  signer text not null,
  notes text,
  active boolean not null default true,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);

-- ── 011_request_keys.sql
-- Cambios que el panel guardó sin conexión: cada uno trae su clave, y repetir el envío no lo aplica dos veces.
create table request_keys (
  user_id uuid not null references users(id) on delete cascade,
  key uuid not null,
  route text not null,
  -- null: empezó y no se sabe cómo terminó.
  status integer,
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- ── 012_gps_only.sql
-- Los km pasan a reconocerse por GPS: lo que esperaba revisión se vuelve a medir. Lo aprobado, lo pagado y lo ajustado a mano no se toca.
update trips set dirty = true where status = 'EN_REVISION' and recognized_source is distinct from 'AJUSTE';

-- ── 013_phones.sql
-- Qué teléfono tomó cada punto. Dos en el mismo viaje no se suman: con relojes corridos unos segundos, el camión parecía ir y volver.
alter table trips add column phones text[] not null default '{}';
alter table gps_points add column phone smallint;
-- El recálculo atiende primero al que hace más que espera.
alter table trips add column processed_at timestamptz;
-- Ninguna consulta lo usa y ocupaba casi la quinta parte de cada punto.
drop index if exists gps_points_truck_id_device_time_idx;

-- ── 014_destination_point.sql
-- Destino marcado en el mapa o elegido en el buscador, sin ser un lugar de ALAS.
alter table trips add column destination_lat double precision, add column destination_lon double precision;

-- ── 015_demo_and_ruc.sql
-- Un proveedor se puede cargar antes de tener su RUC: queda marcado como pendiente.
alter table providers alter column ruc drop not null;
-- Viajes de prueba sobre camiones reales: se ven, pero no entran en pagos, reportes ni avisos.
alter table trips add column demo boolean not null default false;
alter table drivers add column demo boolean not null default false;
create index trips_demo on trips(truck_id) where demo;

-- ── 016_delete_users.sql
-- Usuario borrado: no entra más ni figura en la lista. La fila queda para que viajes, pagos y auditoría sigan diciendo quién fue.
alter table users add column deleted_at timestamptz;

-- ── 017_deleted_trips.sql
-- Viaje de prueba borrado por el Administrador. Queda el número para que un teléfono que lo reenvíe no lo haga volver.
create table deleted_trips (id uuid primary key, deleted_at timestamptz not null, deleted_by uuid references users(id));

-- ── 018_trip_reports.sql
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

-- ── Qué migraciones ya están: la API no las repite.
create table schema_migrations (name text primary key, applied_at timestamptz not null default now());
insert into schema_migrations(name) values ('001_schema.sql'), ('002_fixed_price_and_office_close.sql'), ('003_provider_accounts.sql'), ('004_messages.sql'), ('005_push.sql'), ('006_access.sql'), ('007_home.sql'), ('008_open_truck.sql'), ('009_preview.sql'), ('010_app_releases.sql'), ('011_request_keys.sql'), ('012_gps_only.sql'), ('013_phones.sql'), ('014_destination_point.sql'), ('015_demo_and_ruc.sql'), ('016_delete_users.sql'), ('017_deleted_trips.sql'), ('018_trip_reports.sql');

-- ── Cierra las tablas a la clave pública de Supabase.
do $$ declare t record; r text; begin
    for t in select c.oid::regclass as name, c.relrowsecurity as closed from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and pg_get_userbyid(c.relowner) = current_user loop
      if not t.closed then execute format('alter table %s enable row level security', t.name); end if;
      foreach r in array array['anon','authenticated'] loop
        if exists (select 1 from pg_roles where rolname = r) and has_table_privilege(r, t.name::oid, 'select,insert,update,delete,truncate') then execute format('revoke all on table %s from %I', t.name, r); end if;
      end loop;
    end loop; end $$;
commit;

select count(*) as tablas_creadas from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','p');
