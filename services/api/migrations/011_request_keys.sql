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
