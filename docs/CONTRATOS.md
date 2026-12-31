# Contratos entre módulos

Fuente de verdad de tipos: `packages/core/src/types.ts`. De datos: `services/api/migrations/001_schema.sql`.
Solo el arquitecto edita esos dos archivos y este documento. Si un contrato no alcanza, el agente lo informa en su entrega; no lo cambia.

## Propiedad de archivos

| Agente | Carpeta propia |
|---|---|
| 1 Arquitecto (principal) | `docs/`, `services/api/`, `packages/core/src/types.ts`, `package.json` raíz |
| 2 GIS | `apps/web/src/map/`, `packages/routing/` |
| 3 GPS | `packages/core/src/gps/`, `packages/core/test/gps*` |
| 4 Móvil | `apps/mobile/` |
| 5 Finanzas | `packages/core/src/settlement/`, `packages/core/test/settlement*` |
| 6 UI | `apps/web/` salvo `src/map/` |
| 7 Rendimiento / 8 QA y seguridad | segunda ronda, sobre lo integrado |

## Reglas técnicas

- Node 24 ejecuta TypeScript directo: sin `enum`, sin `namespace`, sin propiedades en el constructor, imports con extensión `.ts`, `import type` para tipos.
- `packages/core` no tiene dependencias, no usa APIs de Node ni del navegador (corre también en React Native) y no lee el reloj: la hora entra por parámetro.
- Tests con `node:test` y `node:assert/strict`.
- Textos de interfaz en español de Paraguay (voseo). Hora mostrada en `America/Asuncion`; guardada en UTC.
- Un dato que no existe se muestra como "Sin dato" o "No disponible", nunca como 0 ni inventado.
- Los datos de prueba viven solo en tests o en `services/api/src/seed-demo.ts`.

## `@alas/core/gps`

```ts
haversineM(a: {lat,lon}, b: {lat,lon}): number
processTrack(points: GpsPoint[], cfg: TrackingConfig): TrackResult      // ordena por deviceTime+seq; determinista e idempotente
class TrackAccumulator { constructor(cfg, restored?); push(p: GpsPoint): PointVerdict; get distanceM(): number; snapshot(): unknown }  // en vivo, móvil
detectStops(points: GpsPoint[], geofences: Geofence[], cfg: TrackingConfig, now: IsoTime | null): DetectedStop[]  // now=null si el viaje terminó
nextIntervalS(s: { speedKmh: number | null; accuracyM: number | null; batteryPct: number | null; charging: boolean }, cfg): number
retryDelayS(attempt: number, cfg, rand: number): number                  // exponencial con jitter; rand en [0,1)
simplify(points: {lat,lon}[], toleranceM: number): {lat,lon}[]           // solo para dibujar, nunca para medir
```

## `@alas/core/settlement`

```ts
resolveTariff(q: TariffQuery, tariffs: Tariff[]): { tariff: Tariff; level: TariffLevel } | { error: 'SIN_TARIFA' | 'TARIFA_AMBIGUA'; candidates: Uuid[] }
validateDistance(input: DistanceInput, cfg: ValidationConfig): DistanceValidation
computeLine(i: { recognizedM: number | null; pricePerKm: string | null; fixedMinor: bigint | string | null; currency: Currency; extras: SettlementLine['extras'] }): SettlementLine  // un solo precio: por km o fijo por viaje. bigint, mitad hacia arriba, una sola vez
formatMinor(v: bigint, c: Currency): string                               // "Gs. 1.234.567" / "US$ 1.234,56"
canTransition(from: TripStatus, to: TripStatus): boolean
```

Prioridad de tarifas: camión → proveedor (primero la específica por ruta, después por tipo, después la general del proveedor) → sistema (ruta → tipo → general). Dos vigentes en el mismo nivel = `TARIFA_AMBIGUA`: no se elige una en silencio.

## API HTTP (`/v1`, JSON, camelCase)

`Authorization: Bearer <token>`. Errores: `{ error: { code, message } }`. Listas: `{ items, nextCursor }`, `?limit=` (máx. 200) y `?cursor=`. Importes como texto en unidad mínima (`totalMinor: "1234567"`). Distancias en metros.

| Método y ruta | Roles | Notas |
|---|---|---|
| POST `/auth/login` `{username,password,deviceId?}` | — | `{ token, expiresAt, user:{id,username,fullName,role,driverId?,privacyAcceptedAt} }` |
| POST `/auth/logout`, GET `/auth/me`, POST `/auth/privacy-accept` | todos | `/auth/me` incluye `odometer`: se trabaja con odómetro |
| GET `/driver/bootstrap` | CONDUCTOR | `{ driver, trucks[], places[], plannedTrips[], activeTrip|null, config }`. `trucks`: los activos de su proveedor (id, plate, brand, model, vehicleType, size, odometerRefKm, `mine`: el que suele llevar, `inUse`: en viaje con otro conductor). `places`: id, name, kind, lat, lon, radiusM. `plannedTrips` y `activeTrip`: `Trip` |
| POST `/sync` `SyncBatch` | CONDUCTOR | responde `SyncAck`; idempotente; máx. 500 puntos. Un evento con `destination` mueve el destino del viaje y queda en auditoría |
| GET `/driver/trips` | CONDUCTOR | solo los propios |
| GET `/dashboard` | A O F | `{ activeTrucks, tripsInProgress, stoppedTrucks, longStops, tripsFinished, distanceM, activeProviders, estimatedMinor:{PYG,USD}, openAlerts, pendingSync, tripsWithoutTariff, offlineAfterMin, generatedAt }` del mes en curso |
| GET `/live` | A O | `{ items: LiveTruck[] }` |
| GET `/live/tracks` | A O | `{ items: [{ truckId, tripId, lines: [lon,lat][][] }] }` de los viajes en curso; cada tramo entre huecos es una línea aparte, dibujada sobre las calles si está la red. `/live` agrega `road: [lon,lat][]`: por dónde viene el camión, sobre la calle; `lat` y `lon` siguen siendo los del GPS. En `/trips/:id/track` cada punto suma `via` con la forma de la calle desde el anterior. Solo dibujo: no cambia km ni importes |
| GET `/geo/search?q=&limit=&lat=&lon=` | A O | `{ ready, items: [{ id, name, kind, detail, lat, lon }] }`. `lat`/`lon` acercan los resultados a esa zona. `ready: false` = falta la base de lugares |
| GET `/geo/pois` | A O | `{ ready, items: { COMBUSTIBLE, TALLER, SALUD, POLICIA, COMIDA: [lon, lat, nombre, detalle][] } }` |
| GET `/geo/route?from=lat,lon&to=lat,lon&heading=` | A O P C | `{ ready, path: { distanceM, durationS, line: [lon, lat][] } \| null }`. Guía por las calles; no suma km. `ready: false` = falta la red de calles; `path: null` = no hay camino |
| POST `/geo/match` | A O P C | `{ points: [lat, lon, precisión \| null][] }` (1 a 500) → `{ ready, steps: [lon, lat][][] }`: por punto, el camino por la calle desde el anterior. Solo dibujo; no guarda nada. `ready: false` = falta la red de calles |
| GET `/live/stream` | A O | Server-Sent Events, `event: truck`, dato `LiveTruck` (usar fetch con Bearer, no EventSource) |
| GET `/trips` `?status&providerId&truckId&from&to&q` | A O F | |
| POST `/trips` | A O | crea PROGRAMADO. Alcanza con camión, conductor y `scheduledFor`; origen, destino y ruta son opcionales |
| GET `/trips/upcoming` | A O Proveedor | próximas salidas, con chapa, proveedor y conductor. Las notificaciones salen al programar, 30 min antes y a la hora |
| GET `/trips/start-options` `?deviceId` | A O Proveedor | camiones, conductores y viajes programados para salir; cada camión dice si está en viaje |
| POST `/trips/start` | A O Proveedor | inicia desde el mapa. Con `id` y `startedAt` acepta un viaje que salió sin servidor: conserva su hora, repetirlo devuelve el mismo viaje, y si choca con otro entra igual y queda para revisar. Con `here: true` la oficina avisa que ese mismo equipo (`deviceId`) va en el camión y manda la ubicación. Un camión o conductor en viaje no se puede usar hasta que se libere |
| POST `/trips/:id/points` · POST `/trips/:id/take` | Proveedor; `/points` también A O, solo desde el equipo que sigue el viaje | puntos GPS del teléfono que sigue el viaje, y pasar el seguimiento a otro teléfono. `/points` responde `{ ok, status, following }` y guarda también lo atrasado del teléfono anterior o de un viaje que cerró la oficina (menos los anulados). `following: false` = ese teléfono ya no sigue. Sin puntos sirve de señal de vida |
| POST `/trips/:id/finish` | A O Proveedor | finaliza el viaje |
| GET `/trips/:id` | A O F | `Trip` + `stops[]`, `events[]`, `adjustments[]`, `extras[]`, `validation`. FINANZAS los recibe sin coordenadas ni lugares |
| GET `/trips/:id/track` | A O | `{ points:[{id,lat,lon,t,speedMps,accuracyM,verdict,cumM}], gaps[] }`. Más de 2.000 puntos: manda los que dan forma, las puntas de cada hueco y uno por minuto; `cumM` se calcula con todos |
| GET `/trips/:id/cities` | A O Proveedor | `{ ready, distanceM, items:[{name,detail,atM,at}] }`: ciudades a menos de 3,5 km del recorrido, con los metros por GPS al pasar |
| POST `/trips/:id/adjust-km` `{correctedM,reason}` | A | motivo ≥ 10 caracteres |
| POST `/trips/:id/approve` | A | exige tarifa resuelta y, si es por km, `recognizedM` |
| POST `/trips/:id/close` `{finishedAt,odometerEndKm|null,reason}` | A O | solo EN_CURSO; motivo ≥ 10 caracteres. Queda en revisión y sin km reconocidos. Si después llega el cierre del teléfono, lo reemplaza, salvo que haya ajuste de km o aprobación; las dos cosas quedan en la auditoría |
| DELETE `/trips/:id` | A | borra un viaje de prueba con su recorrido; no si está EN_CURSO, aprobado, en un pago o con km ajustados. Lo que un teléfono reenvíe de ese viaje se confirma y se descarta |
| POST `/trips/:id/void` `{reason}` · POST `/trips/:id/notes` `{operatorNotes}` · POST `/stops/:id/notes` `{operatorNote}` | A O | |
| POST `/trips/:id/extras` `{kind,amountMinor,currency,reason}` | A F | antes de liquidar; en la moneda de la tarifa |
| GET/POST `/providers`, PATCH `/providers/:id` | leer A O F · escribir A | igual para `/trucks`, `/drivers`, `/places`, `/routes`, `/tariffs`, `/users` (solo A), `/devices` (solo A) |
| POST `/providers/setup` | A | proveedor nuevo o existente con sus camiones y choferes ya unidos, todo o nada |
| POST `/trucks/:id/price` `{pricePerKm|null,currency,validFrom}` | A | precio por km de ese camión, de hoy en adelante. Cierra el anterior el día antes; `null` vuelve al precio general |
| POST `/users/:id/preview` | A | sesión para mirar como esa cuenta (o la propia): `{ token, expiresAt, user }`, 30 min, solo GET. La de un conductor abre `/telefono.html`: las pantallas de su app con el viaje y el GPS simulados (`apps/web/telefono/LEEME.md`). Lo demás responde 403 `SOLO_LECTURA`. No figura en `/access`; queda en auditoría como `VER_COMO`. No admite otro ADMIN ni CONDUCTOR. El panel la abre en un marco: si el servidor web manda `X-Frame-Options`, tiene que ser `SAMEORIGIN` |
| GET/PATCH `/account` · PATCH `/account/trucks/:id` · PATCH `/account/drivers/:id` | P | Ajustes del proveedor, solo lo suyo. Contacto; del camión `size`, marca, modelo, año, carga, conductor y `ACTIVO`/`MANTENIMIENTO`; del conductor, el teléfono. Chapa, tipo, odómetro y tarifas dan 400: definen el pago y son de la oficina. En viaje no cambia de conductor ni pasa a mantenimiento. Todo queda en auditoría |
| GET `/app/android` · GET `/app/android/download` | sin ingresar | última versión activa de la app Android (`{ release: null }` si no hay) y su archivo. El enlace no cambia; admite `Range` para retomar. 120 pedidos por minuto |
| GET `/app/releases` · POST `/app/releases` `?notes` · PATCH `/app/releases/:id` `{active}` | A | versiones publicadas. Se sube el APK como cuerpo (`application/vnd.android.package-archive`, hasta 250 MB). Rechaza `APK_INVALIDO`, `SIN_FIRMA`, `OTRA_APP`, `FIRMA_DE_PRUEBA`, `OTRA_FIRMA` y `VERSION_VIEJA`. Queda en auditoría |
| POST `/trucks/:id/assign` `{driverId|null,providerId}` · GET `/trucks/:id/assignments` | A | historial |
| POST `/tariffs/:id/close` `{validTo}` | A | no se editan precios. Al crear va `pricePerKm` o `fixedMinor` (por viaje, unidad mínima como texto): uno solo |
| GET `/settlements`, GET `/settlements/:id` | A F | con líneas congeladas. La lista filtra por `status`, `providerId` y `paidIn=YYYY-MM` (mes en que se pagó) |
| GET `/settlements/summary?month=YYYY-MM` | A F | cantidad e importe por estado y moneda; de lo pagado, solo ese mes. En el panel la sección se llama **Pagos** |
| POST `/settlements` `{providerId,from,to,currency}` | A F | toma viajes APROBADO del período, crea BORRADOR; devuelve `skipped[]` con lo que quedó afuera y por qué |
| POST `/settlements/:id/approve` | A | otra persona que quien la creó |
| POST `/settlements/:id/pay` `{paidOn,method,reference}` | F A | solo APROBADA |
| POST `/settlements/:id/void` `{reason}` | A | no si está PAGADA |
| GET `/settlements/:id/export.xlsx`, `/settlements/:id/export.pdf` | A F | |
| GET `/reports/monthly?month=YYYY-MM` | A F | por proveedor: viajes, km GPS, km odómetro, km reconocidos, importes, pendientes |
| GET `/reports/daily?day=` | A O F Proveedor | el día en Paraguay: viajes terminados, km, camiones, estimado, la semana y lo que falta revisar. Sin viajes de prueba. El supervisor lo recibe sin importes; el proveedor, solo lo suyo. A la hora de `alerts.dailyHour` (null = apagado) sale una notificación |
| GET `/reports/trips` `?from&to&providerId&truckId&q&reported` | A O F Proveedor | viajes finalizados con km confirmados y precio; `review` cuenta los que faltan revisar y `report` es el último reporte que incluye cada viaje. El proveedor solo recibe los suyos, y para él cuentan solo sus reportes; el operador, sin importes |
| POST `/reports/made` `{tripIds,format,from,to,again,maps}` | A O F Proveedor | saca un reporte (`RP-000001`), lo guarda y devuelve el PDF. `HOJAS`: una por viaje; `LISTA`: planilla, solo para más de 30; `COMPLETO` (de versiones anteriores) sale como `HOJAS` (con hojas, hasta 30 viajes). Si algún viaje ya tenía reporte y falta `again: true` → 409 `YA_REPORTADO`. `maps`: foto JPEG en base64 por viaje; sin ella va el trazo solo. Finanzas lo recibe sin mapa |
| GET `/reports/made`, GET `/reports/made/:id` | A O F Proveedor | reportes hechos, sus viajes tal como salieron y cada descarga. El proveedor no ve los de la oficina; el operador, sin importes |
| POST `/reports/made/:id/pdf` | A O F Proveedor | el mismo archivo otra vez; queda anotado quién y cuándo. 403 si trae importes o recorridos que el rol no ve |
| GET `/alerts` `?open&kind&q&providerId&truckId&from&to`, POST `/alerts/:id/resolve` `{resolution}` | A O | |
| GET `/activity` `?kind&providerId&truckId&q&from&to` | A O | lo que pasó en la flota, de lo último a lo primero: `INICIO`, `PARADA`, `LLEGADA`, `FIN`, `REPORTE` (aviso del chat), `ALERTA`, `INFORME` (reporte sacado, repetido o vuelto a descargar). Sale de los datos de los viajes; `endedAt: null` en una parada = sigue detenido |
| GET `/chats` | A O Proveedor | una conversación por proveedor, con `unread` y `unreadReports` del usuario. El proveedor recibe solo la suya |
| GET `/chats/:providerId/messages` `?limit&before` | A O Proveedor | `{ items, auto, nextCursor, seenSeq }`, del más viejo al más nuevo. `auto`: inicio, parada larga, llegada, fin y qué pasó con cada aviso; se calcula, no se guarda y no cuenta como sin leer. `seenSeq`: hasta dónde leyó el otro lado |
| POST `/chats/:providerId/messages` `{id,kind,body,tripId?,lat?,lon?,sentAt?}` | A O Proveedor | idempotente por `id`. `ACCIDENTE`, `AVERIA`, `DEMORA` y `OTRO` los manda solo el proveedor y abren una alerta `REPORTE` |
| POST `/chats/:providerId/read` `{seq}` | A O Proveedor | leído hasta ese mensaje, por usuario |
| GET `/push/key` | A O Proveedor | clave pública para suscribir el navegador |
| POST `/push/subscribe` `{endpoint,keys:{p256dh,auth},trips?}` · POST `/push/unsubscribe` `{endpoint}` | A O Proveedor | solo servicios de Google, Mozilla, Apple y Microsoft. `trips: false` = solo mensajes y avisos. Se corta al salir de la sesión |
| GET `/data`, POST `/data/demo`, POST `/data/wipe` | A | solo con `DEMO_TOOLS=1`. `demo` responde 202 y carga en segundo plano, con la base vacía. `wipe`: `scope` `HISTORIAL` o `TODO`, `confirm: "BORRAR"` y la contraseña; no se deshace |
| GET `/settings`, PUT `/settings/:key` | leer A O · escribir A | claves `tracking`, `validation`, `alerts`, `map`, `retention` |
| GET `/audit` | A | |
| GET `/access` `?kind&userId&q&from&to` | A | entradas al sistema e intentos fallidos, con equipo, IP y última vez. `kind`: `EN_LINEA`, `ENTRADA`, `FALLIDO`. Lo que se escribió en un intento fallido no se guarda |
| POST `/telematics/traccar` | clave de gateway `X-Gateway-Key` | rastreadores dedicados vía Traccar |

```ts
LiveTruck = { truckId, plate, providerId, providerName, driverName|null, tripId|null, tripCode|null, originName|null, destinationName|null, destinationLat|null, destinationLon|null,
  lat|null, lon|null, headingDeg|null, speedMps|null, accuracyM|null, batteryPct|null, distanceM, startedAt|null,
  gpsTime|null, lastContact|null, pendingCount, gpsState: GpsState, linkState: LinkState, stopped: boolean, stoppedAt|null }
Trip = { id, code, status, linkState|null, providerId, providerName, truckId, plate, driverId, driverName, routeId|null, originName|null, destinationName|null,
  scheduledFor|null, startedAt|null, finishedAt|null, durationS|null, odometerStartKm|null, odometerEndKm|null,
  gpsM, coverage|null, routeM|null, recognizedM|null, stopCount, conflictWith|null, reviewReasons: string[], notes|null, operatorNotes|null, voidReason|null,
  closedByName|null, closeReason|null, destinationLat|null, destinationLon|null }
```

## Mapa web (`apps/web/src/map/index.ts`, Agente 2 → Agente 6)

```tsx
<FleetMap trucks={LiveTruck[]} selectedTruckId={string|null} onSelectTruck={(id|null)=>void}
  places={Place[]} track={Track|null} stops={Stop[]} styleId="estandar|oscuro|navegacion|satelital" threeD={boolean}
  playbackAt={number|null /* índice del punto */} onPickLocation={(lat,lon)=>void | undefined} className? />
MAP_STYLES: { id, label, available: boolean, reason?: string }[]
```

La pantalla decide datos y paneles; el mapa solo dibuja. Sin estado global compartido.

## Motivos de revisión (`reviewReasons`)

Del motor de distancia: los códigos de `DistanceIssue`. De la API: `CAMION_NO_ASIGNADO_AL_SALIR`, `RELOJ_DEL_TELEFONO_ADELANTADO`, `HORA_DE_SALIDA_NO_COINCIDE_CON_GPS`, `FECHA_DE_FIN_FUTURA`, `ODOMETRO_MENOR_AL_DE_REFERENCIA`, `VIAJE_SIMULTANEO`, `SE_SUPERPONE_CON_OTRO_VIAJE`, `DOS_TELEFONOS`, `FALTAN_PUNTOS_POR_SINCRONIZAR`, `CERRADO_DESDE_LA_OFICINA`.

## Comunicación

`lastContact`, `pendingCount` y `linkState` hablan del teléfono. Un dato del rastreador mueve la posición, pero no cuenta como comunicación del teléfono.

## Tamaño del camión

`size` (`CHICO`, `GRANDE` o `ABIERTO`) en `/trucks` y `/live` define el modelo 3D del mapa. Si no se eligió, sale de `vehicleType`. No interviene en las tarifas.

## Aclaraciones de sincronización

- **Reenvío:** el mismo `batchId` con registros idénticos es válido aunque cambien `sentAt` y `pendingAfter`. La identidad es el `id` de cada registro.
- **`lastSeq`:** cantidad de puntos que el teléfono tenía al cerrar. Si llegan más, no es error; si faltan, el viaje queda en revisión.
- **Cambio de teléfono en pleno viaje:** la numeración vuelve a empezar, así que `lastSeq` no detecta faltantes. Lo que se perdió se ve como hueco de tiempo.

## Servidor

- `GET /v1/server/status` (todos): `now`, `startedAt`, `restartAt`. Al administrador se suman `canRestart`, `downFrom` y `windowsRestart`.
- `GET /v1/server/health` (administrador): revisiones y diario.
- `POST /v1/server/restart` `{ minutes: 2–120 }` y `POST /v1/server/restart/cancel` (administrador). Sin `keep.ts` responde 409 `SIN_VIGILANTE`: nadie lo volvería a levantar.
