-- Viaje de prueba borrado por el Administrador. Queda el número para que un teléfono que lo reenvíe no lo haga volver.
create table deleted_trips (id uuid primary key, deleted_at timestamptz not null, deleted_by uuid references users(id));
