# Base de datos en Supabase

Supabase guarda la base. La API (`services/api`) sigue corriendo en un servidor propio: hace la sincronización, el cálculo de km y los avisos en vivo.

## Conectar

1. En Supabase: **Database → Settings → Reset database password**. Guardá la clave en un gestor de contraseñas.
2. En esa misma página, **SSL Configuration → Download certificate**. Guardalo como `services/api/.data/supabase.crt`.
3. **Connect → Session pooler**: copiá la dirección (puerto 5432). La conexión directa pide IPv6.
4. Creá `services/api/.env` a partir de `.env.example`:

```
DATABASE_URL=postgresql://postgres.<proyecto>@<servidor>.pooler.supabase.com:5432/postgres?sslmode=verify-full&sslrootcert=.data/supabase.crt
DATABASE_PASSWORD='<clave>'
```

La clave va tal cual, entre comillas simples. `.env` y `.data` no se suben a Git. Nunca pongas la clave en el panel ni en la app.

## Revisar qué hay

```powershell
npm run check-db -w @alas/api
```

Solo lee: tablas con sus filas, tamaño, usuarios, archivos y demora por consulta.

## Crear las tablas

Al arrancar, la API crea lo que falta. El primer administrador se crea con `npm run create-admin` (ver [README](../README.md)).

## Seguridad

- Supabase publica `public` en internet para quien tenga la clave pública del proyecto. En cada arranque la API activa RLS en todas sus tablas y les quita los permisos a `anon` y `authenticated`. Un test lo comprueba.
- El sistema no usa la Data API: conviene apagarla en **Integrations → Data API → Enable Data API**.
- La API no se conecta a Supabase sin comprobar el certificado.

## Plan

Según [supabase.com/pricing](https://supabase.com/pricing), leído el 29/12/2026:

| | Gratis | Pro (desde USD 25 por mes) |
|---|---|---|
| Base | 500 MB | 8 GB |
| Copia de seguridad | No | Diaria, 7 días |
| Sin uso una semana | Se pausa | No se pausa |

Un punto GPS ocupa entre 340 y 430 bytes con sus índices (medido en PGlite, antes de sacar un índice sin uso). En 500 MB entran más de un millón: unos 400 viajes de 8 horas con un punto cada 10 segundos. El control "Espacio de la base" avisa al 70 %. Ajustes → Parámetros → Conservación borra los puntos viejos de viajes ya pagados o anulados; los km y las paradas quedan. Sin copias de seguridad no sirve para liquidar pagos: para datos reales, plan Pro.
