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
