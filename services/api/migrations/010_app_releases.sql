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
