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
