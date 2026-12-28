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
