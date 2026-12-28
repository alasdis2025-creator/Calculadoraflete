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
