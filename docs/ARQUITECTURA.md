# ALAS FLEET: auditoría y arquitectura

28 de diciembre de 2026

## Auditoría

| Qué se revisó | Resultado | Consecuencia |
|---|---|---|
| Sistemas de ALAS en la máquina | WareTrack (React, Vite, TypeScript, GSAP) ya fija el estilo visual | El panel usa el mismo stack y los mismos tokens |
| Planilla `CAMIONES ALAS.xlsx` | 50 camiones figuran con "Precio fijo", 8 "Por kilómetro" y 36 "Sin uso registrado" | Se liquida por km o por precio fijo por viaje (confirmado por ALAS) |
| Herramientas | Node 24 y Git. Sin Docker, Java, Android SDK ni PostgreSQL | La base corre embebida en desarrollo; el APK se compila en otra máquina o en EAS |
| Memoria | 8 GB, con 1,5 a 2 GB libres | El motor de rutas y el servidor de mapas van en un servidor, no en esta PC |

## Componentes

```
 Teléfono del conductor                 Rastreador con SIM M2M
 GPS → SQLite → cola                    protocolo del fabricante
        │ HTTPS, lotes con id                   │
        │                                 Traccar (decodifica)
        ▼                                       ▼
 ┌─────────────────── API (Fastify, Node 24) ───────────────────┐
 │ sincronización · viajes · alertas · liquidaciones · auditoría │
 │ usa @alas/core: medición GPS, paradas, tarifas, importes      │
 └──────────┬──────────────────────────────┬────────────────────┘
        PostgreSQL                  Valhalla (rutas, servidor propio)
            ▲
            │ HTTPS + eventos en vivo
     Panel web (React + MapLibre) ← mapa OpenStreetMap
```

## Decisiones

| Tema | Elegido | Por qué | Descartado |
|---|---|---|---|
| Panel web | React + Vite | Panel interno: no necesita SEO ni render en servidor. Igual que WareTrack | Next.js |
| App móvil | React Native con Expo, compilación propia | Acceso al servicio de ubicación nativo y a SQLite; comparte el motor de cálculo | PWA: el navegador corta el GPS con la pantalla bloqueada. Capacitor: el seguimiento depende de un complemento externo |
| Base | PostgreSQL. En desarrollo, PGlite: el mismo motor embebido | Transacciones, y reglas que se cumplen en la propia base | Dos bases distintas para desarrollo y producción |
| Mapa | MapLibre GL + OpenStreetMap | Código abierto, uso comercial con atribución | Google Maps, Waze |
| Rutas | Valhalla en servidor propio | Perfil de camión y ajuste de la traza GPS al camino real | OSRM queda como alternativa ya integrada |
| Rastreadores | Traccar como puerta de entrada | Entiende los protocolos de muchos fabricantes; la elección del equipo no ata el sistema | Programar cada protocolo |
| Cálculo | Paquete único `@alas/core` | Teléfono y servidor miden con el mismo código | Fórmulas repetidas |

## Reglas que cumple el sistema

**No perder registros.** El teléfono guarda cada punto en su base antes de enviarlo. El servidor confirma solo lo que leyó de vuelta después de guardarlo. Un punto sin confirmar se reenvía.

**No duplicar.** Cada viaje, punto y evento nace con un identificador en el teléfono. Reenviar un lote deja todo igual.

**No inventar km.** Los tramos sin señal se informan aparte y no se suman en línea recta. Si odómetro y GPS no coinciden, el viaje queda en revisión sin km reconocidos hasta que una persona los fije con un motivo.

**Viajes simultáneos.** Si llega un segundo viaje activo del mismo camión o conductor, se guarda, se marca en conflicto y se avisa. Rechazarlo perdería datos de un viaje hecho sin conexión.

**Liquidaciones congeladas.** Tarifa, km e importes se copian al crear la liquidación. La base de datos rechaza modificarlos, aunque se intente por fuera de la API. Una tarifa no se edita: se cierra y se crea otra.

**Pagos con autorización.** Una persona crea la liquidación, otra la aprueba, y el pago se registra después con su referencia. Nada se marca pagado solo.

**Un usuario por proveedor.** Lo comparten varias personas, cada una con otro camión. El servidor bloquea el camión y el conductor mientras dura el viaje, y un solo teléfono manda los puntos.

**GPS e internet son cosas distintas.** El panel muestra dos estados separados: si el teléfono tiene posición y cuándo se comunicó por última vez.

**Privacidad.** Se registra ubicación solo durante un viaje iniciado. El conductor ve el aviso y lo acepta antes de usar la app. Finanzas ve importes y km, no el recorrido.

## Estados del viaje

`PROGRAMADO → EN_CURSO → FINALIZADO ⇄ EN_REVISION → APROBADO → LIQUIDADO`, y `ANULADO`.

"Sin conexión" y "Pendiente de sincronización" no se guardan como estado: se calculan con la última comunicación. Guardarlos taparía el estado real del viaje.

## Equipo

| Agente | Entrega |
|---|---|
| 1. Arquitecto | Contratos, esquema, API, integración |
| 2. GIS | Mapa web, enrutamiento, `docs/MAPAS.md` |
| 3. GPS | Filtro, distancia, paradas |
| 4. Móvil | App, base local, sincronización |
| 5. Finanzas | Tarifas, validación de km, importes |
| 6. UI | Panel web |
| 7. Rendimiento | Revisión sobre lo integrado |
| 8. QA y seguridad | Revisión sobre lo integrado |

Cada uno tuvo carpetas propias. Los contratos comunes (`docs/CONTRATOS.md`, `types.ts`, esquema SQL) los edita solo el arquitecto.
