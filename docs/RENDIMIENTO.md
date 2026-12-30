# Rendimiento

28 de diciembre de 2026 · `npm run bench -w @alas/api` (80 a 100 s, ~1,1 GB de memoria con 500.000 puntos; `--puntos=200000` usa menos)

## Cómo leer estos números

- **Medido** en esta PC (i5-9400F, 8 GB, ~1 GB libre), con datos inventados y base en memoria. Dos corridas antes y dos después; se da el rango.
- **PGlite no es PostgreSQL.** Corre dentro de Node, en un solo hilo y sin red ni disco. Sirve para comparar antes y después, no para elegir el servidor. En PostgreSQL cada consulta suma un viaje de red: hacer menos consultas debería pesar más. Eso es una estimación.
- Volumen: 100 camiones, 3.001 viajes, 505.861 puntos, 6.002 alertas. Los 100 viajes en curso tienen 3.000 puntos; los terminados, solo 70, para que entre en memoria.
- Entre corridas hay variaciones de hasta 2×. Las diferencias chicas no significan nada.

## Resultados (ms)

| Qué | Antes | Después |
|---|---|---|
| Recálculo de un viaje de 8.640 puntos al llegar 3 nuevos | 366–368 | 118–119 |
| Los 18 lotes de un viaje de 24 h, suma de recálculos | 3.884–4.044 | 1.762–1.805 |
| Recepción de un lote de 500 puntos (`/sync`) | 40–55 | 35–53 |
| `/trips/:id/track`, viaje de 24 h | 300–318 · 1.788 KB · 8.661 puntos | 97–128 · 616 KB · 2.979 puntos |
| `/live/tracks`, cambiaron 100 viajes | 9.493–10.017 | 2.854–2.877 |
| `/live/tracks`, cambiaron 50 | 4.741–4.794 | 1.451–1.456 |
| `/live/tracks`, sin cambios | 21–22 | 13–14 |
| `/dashboard` | 1.134–1.178 · 2.908 consultas | 37 · 10 consultas |
| Crear liquidación de 348 viajes | 593–649 · 1.747 consultas | 55 · 12 consultas |
| `/reports/monthly` | 162–200 | 13–14 |
| `/settlements` | 15 | 7 |
| `/alerts` | 14–19 | 6–7 |
| `/trips` (primera página) | 37–53 | 25 |
| `/live` | 10–12 | 10 |

### Varios camiones a la vez

Lote de 3 puntos cada 30 s, recálculo cada 2 s, ventana de 10 s. La espera cuenta desde que el pedido tenía que salir. Son 17 y 34 lotes por corrida: el p95 es orientativo.

| Caso | `/sync` p50 | `/sync` p95 | Traba máxima | Proceso ocupado |
|---|---|---|---|---|
| 50 camiones, antes | 15–16 | 507–640 | 651–752 | 25–26 % |
| 50 camiones, después | 11–14 | 81–102 | 49–51 | 9–10 % |
| 100 camiones, antes | 16–57 | 1.118–1.539 | 1.377–1.790 | 38–52 % |
| 100 camiones, después | 14–15 | 150–171 | 71–79 | 16–19 % |
| 100 y un panel pidiendo recorridos, antes | 570–865 | 3.490–4.041 | 3.332–3.425 | 69 % |
| 100 y un panel pidiendo recorridos, después | 14–19 | 133–180 | 64–137 | 26–32 % |

### Mapa en vivo (SSE)

10 lotes y un recálculo. Antes, cada panel consultaba la base por cada aviso.

| Paneles | Consultas antes | Consultas después |
|---|---|---|
| 0 | 271 | 231 |
| 1 | 311 | 235 |
| 10 | 671 | 235 |
| 30 | 1.471 | 235–237 |

### Mapa con 100 camiones

Página de prueba con 100 camiones inventados, todos en movimiento y con recorrido. GeForce GT 710, 1416 × 808, Edge sin ventana. Cuadros por segundo, una corrida de 4 a 5 s por caso.

| Caso | Antes | Después |
|---|---|---|
| Moviendo el mapa, plano | 57 | 60 |
| Moviendo el mapa, 3D | 46–52 | 60 |
| Moviendo el mapa, plano, sin tope de 60 | 89 | 155 |
| Moviendo el mapa, 3D, sin tope de 60 | 73 | 130 |
| Mapa quieto, veces que se redibuja por segundo | 50 | 40 |

El suavizado de bordes se aplicaba a todo el mapa; ahora solo a los camiones. Las chapas se actualizan según el zoom.

### Animaciones y cambios de pantalla

30 de diciembre de 2026. Edge sin ventana, 1416 × 808, sobre una copia aislada. Medido de nuevo el mismo día con las calles dibujadas: la primera medición las tenía en blanco por un error del servidor de pruebas. En esta PC los cuadros perdidos en el recorrido bajaron de 16 a 5. La diferencia mayor se ve con el procesador frenado 4 veces (DevTools), dos corridas por versión:

| Acción | Antes | Después |
|---|---|---|
| Ir a Viajes, cuadros por segundo | 10–14 | 41 |
| Ir a Ajustes | 51 | 55 |
| Volver al mapa | 24–25 | 30–32 |
| Abrir la ficha de un camión | 43 | 44–47 |
| Cuadros perdidos en el recorrido de 9 acciones | 187 | 127–134 |

- Las entradas, las marcas de los menús y los cierres los mueve la placa (`element.animate`, en `ui/motion.tsx`). Antes GSAP leía y escribía estilos elemento por elemento: hasta 107 ms al entrar a Viajes.
- La pantalla anterior se despide en 110 ms mientras se trae la nueva; lo que se cierra deja una copia que se desvanece.
- Volver al mapa sigue costando un cuadro largo (unos 50 ms en esta PC): el mapa se arma de nuevo.

## Qué se cambió

- **Recálculo.** Cada lote sigue volviendo a medir el viaje entero: así un punto tardío da el resultado correcto. Ahora lee los puntos en un solo texto, y escribe solo los veredictos y paradas que cambiaron.
- **Trabas.** Entre viaje y viaje el proceso atiende los pedidos que esperan.
- **Tablero y liquidaciones.** Las tarifas se leen una vez; las líneas se guardan juntas.
- **Informe mensual.** La misma subconsulta corría hasta diez veces por viaje; ahora es una unión.
- **Mapa en vivo.** Una consulta para todos los paneles. Los avisos se juntan 250 ms.
- **`/track`.** Hasta 2.000 puntos va completo. Más largo, manda los que dan forma a la línea (10 m), las puntas de cada hueco y al menos uno por minuto. Los km se calculan antes, con todos.
- **Índices nuevos.** Lista de viajes, alertas por fecha, eventos por viaje, líneas por liquidación. Se probaron otros cuatro y se sacaron porque no mejoraban nada medible.

Los km, paradas, veredictos, importes e informes son idénticos: se corrieron el código viejo y el nuevo con los mismos 24 viajes al azar (saltos, huecos, puntos fuera de orden, rastreador) y se comparó todo.

## Teléfono (medido con el código real, sobre `node:sqlite` en esta PC)

| Puntos guardados | Guardar uno (p50) | Actualizar distancia | Contar pendientes |
|---|---|---|---|
| 500 | 2,1 | 1,1 | 0,1 |
| 4.000 | 2,1 | 1 | 0,5 |
| 8.640 | 2,1 | 1 | 1,1 |

- Guardar no se pone más lento con el largo del viaje. Contar pendientes sí, pero sigue siendo poco.
- Cada punto son dos escrituras a disco (el punto y la distancia). La distancia se puede recalcular: guardarla cada 6 puntos ahorraría casi la mitad.
- Un lote de 500 puntos pesa ~176 KB. Con red sale uno cada 30 s: ~2.880 envíos y ~3 MB por día de 24 h, sin contar cabeceras (estimado). Pasar a 60 s reduce a la mitad los envíos y los recálculos; el mapa se atrasa 30 s más.
- Al volver la red salen los lotes de 500 seguidos: 18 para 24 h.

## Límites y pendientes

- **`/live/tracks`**: después de estas mediciones se hizo que el recálculo guarde la línea que ya midió, y que dos paneles a la vez compartan el trabajo. Los tiempos de la tabla son anteriores a ese cambio.
- **Capacidad (estimado).** 100 camiones con viajes de 24 h serían ~12 s de cálculo cada 30 s, un 40 % del proceso. Cerca de 200 así, un solo proceso no alcanza.
- `detectStops` vuelve a medir el recorrido que el recálculo ya midió. Reusarlo ahorraría ~40 ms por vuelta en un viaje de 8.640 puntos (estimado). Es un cambio en `packages/core`.
- El índice `gps_points(truck_id, device_time)` no lo usa ninguna consulta del código y ocupa 20 MB con 300.000 puntos. Se puede sacar.
- `/trips` con filtros o en páginas lejanas lee toda la tabla: crece con los años.
- Las respuestas van sin comprimir. Con gzip, el recorrido de 24 h baja de 616 a 190 KB: conviene activarlo en el proxy.

Sin verificar: PostgreSQL real, red real, un teléfono real (batería, SQLCipher, disco) y varias horas seguidas de uso.

## Mapa: cuadros por segundo

29 de diciembre de 2026 · Edge sin ventana, placa GT 710, datos inventados. Quieto / moviendo el mapa / siguiendo un camión.

| Caso | Antes | Después |
|---|---|---|
| PC, 100 camiones | 18 / 46 / 60 | 60 / 60 / 60 |
| Tamaño teléfono, 12 camiones | sin medir | 60 / 58 / 57 |
| Tamaño teléfono, 100 camiones | sin medir | 53 / 42 / 54 |

- «Tamaño teléfono» es **simulado** en esta PC: 412 × 915, pantalla densa y procesador frenado 4 veces. Falta medir en teléfonos reales. Había otros programas abiertos.
- La luz del recorrido la dibuja la placa de video (`trail-light.ts`). Antes ocupaba unos 75 ms de procesador por cuadro.
- `quality.ts` baja la nitidez de a poco si la placa no llega. Si lo que no llega es el procesador, dibuja a unos 30 por segundo durante 8 s.
- Con el detalle por zoom, el centro de Asunción de cerca: PC 60 / 60 / 60, también en 3D; tamaño teléfono con 12 camiones 60 / 58 / 57. Mover el mapa de lejos en tamaño teléfono: 57, contra 52 a 58 sin el detalle.
