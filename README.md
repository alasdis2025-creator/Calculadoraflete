# ALAS FLEET

Seguimiento GPS de camiones tercerizados, control de recorridos y liquidación por km o por precio fijo.

| Carpeta | Qué es |
|---|---|
| `apps/web` | Panel administrativo |
| `apps/mobile` | App del conductor (Android e iOS). Se instala aparte: ver su README |
| `services/api` | Servidor, base de datos, sincronización y liquidaciones |
| `packages/core` | Medición GPS, paradas, tarifas e importes. Lo usan el teléfono y el servidor |
| `packages/routing` | Conexión con el motor de rutas (Valhalla u OSRM) |
| `docs` | [Arquitectura](docs/ARQUITECTURA.md) · [Contratos](docs/CONTRATOS.md) · [Mapas](docs/MAPAS.md) · [Rendimiento](docs/RENDIMIENTO.md) · [Estado y pendientes](docs/ESTADO.md) |

## Ver la demo

Hace falta Node 24 o posterior. En dos terminales, desde esta carpeta:

```powershell
npm install
npm run demo
```
```powershell
npm run dev:web
```

Abrí la dirección que muestra la segunda terminal. Usuarios: `admin`, `gerencia`, `operador`, `proveedor`. Clave: `demo-alas-2026`; la de `admin` es `1234`. Los proveedores, camiones, precios y recorridos son inventados y viven en una base aparte (`services/api/.data/demo`), que se crea de nuevo cada vez.

## Empezar con datos reales en esta PC

La base real arranca vacía. Creá el primer administrador y levantá el servidor:

```powershell
npm run create-admin -w @alas/api
```
```powershell
npm run dev:api
```

Después, en Ajustes: proveedores, conductores, camiones, asignaciones, lugares y tarifas, en ese orden.

Para que arranque con Windows y se cuide solo: [docs/SERVIDOR.md](docs/SERVIDOR.md).

## Demostración en el servidor

Con `DEMO_TOOLS=1`, un administrador tiene **Ajustes → Datos**: *Cargar demostración* (con el sistema vacío), *Borrar historial* (deja proveedores, camiones y usuarios) y *Empezar de cero* (deja solo los administradores y los parámetros). Las cuentas de la demo empiezan con `demo.` y no tienen clave conocida: se miran con la vista móvil o se les pone una en Usuarios.

**Sacar `DEMO_TOOLS` antes de trabajar con pagos reales**: borrar saltea a propósito los candados de liquidaciones, pagos y auditoría.

## Pruebas

```powershell
npm run test:core
npm run test:api
npm test -w @alas/routing
npm test -w @alas/web
```

## Pasar a producción

1. Servidor con PostgreSQL 15 o posterior y copia de seguridad diaria probada. Completar `services/api/.env` a partir de `.env.example`. Con Supabase: [docs/SUPABASE.md](docs/SUPABASE.md).
2. HTTPS obligatorio delante de la API (túnel, Caddy o nginx). La API también sirve el panel ya armado (`npm run build:web`), así que alcanza con apuntar todo a su puerto. Para `/v1/live/stream`, sin almacenamiento intermedio del proxy.
3. Notificaciones: funcionan solas con HTTPS; el servidor tiene que poder salir a internet. Las claves quedan en la base, así que van en la copia de seguridad: si se pierden, cada teléfono tiene que volver a entrar. En iPhone hay que agregar el sistema a la pantalla de inicio (iOS 16.4 o posterior). Completar `VAPID_SUBJECT` con un contacto propio.
4. Un solo proceso de la API: el envío en vivo y el recálculo corren dentro de él.
5. Mapa y motor de rutas propios según `docs/MAPAS.md`.
6. Rastreadores: Traccar con `forward.url=https://<servidor>/v1/telematics/traccar`, `forward.type=json` y `forward.header=X-Gateway-Key: <clave>`. Cargar cada IMEI en Ajustes → Rastreadores.
7. Antes de usar los km para pagar: completar el protocolo de prueba en teléfonos y camiones reales de `apps/mobile/README.md`.
