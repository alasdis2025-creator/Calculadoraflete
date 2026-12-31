# Estado del proyecto

Al 31/12/2026. **Verificado** quiere decir que se ejecutó y se vio el resultado en esta PC, con datos de demostración. Nada se probó todavía en un camión, un teléfono ni un servidor de producción.

## Qué funciona y cómo se comprobó

| Módulo | Estado | Comprobación |
|---|---|---|
| Motor GPS (`packages/core/src/gps`) | Hecho | Tests con recorridos simulados |
| Liquidaciones (`packages/core/src/settlement`) | Hecho | Tests de tarifas, redondeo y diferencias |
| API y base de datos (`services/api`) | Hecho | Tests de sincronización, dinero, permisos y QA, sobre PGlite |
| Teléfono contra API | Hecho | Prueba de punta a punta de 120 km con cortes de red, respuestas perdidas y app cerrada: sin duplicados ni faltantes |
| Panel web (`apps/web`) | Hecho | Tests y revisión en navegador con la demo: mapa con camiones 3D, viajes, reconocer km, crear liquidación, Excel y PDF |
| Viajes desde el mapa con usuario de proveedor | Hecho | Navegador en tamaño teléfono y GPS simulado: iniciar, seguir y finalizar. **Sin probar en un teléfono real**; pide HTTPS y la pantalla prendida |
| Reportes en PDF: elegir viajes por fechas, historial de hechos, confirmación al repetir y aviso a la oficina | Hecho | Tests de permisos, precios, repetidos, pedidos simultáneos y avisos; recorrido en navegador como proveedor y administrador, computadora y tamaño teléfono, y PDF revisados |
| Actividad y mensajes con proveedores | Hecho | Tests de permisos, repetición y envío sin señal; navegador: aviso de accidente del proveedor al administrador. Dentro del sistema se consulta cada pocos segundos |
| Auditoría y conexiones | Hecho | Tests de permisos, entradas, salidas e intentos fallidos. "En línea" = hubo un pedido en los últimos 2 minutos. Las sesiones anteriores a este cambio no tienen equipo ni IP |
| Casa central en el mapa | Hecho | Tipo de lugar `CENTRAL`, con la marca de ALAS; para las paradas cuenta como depósito |
| Notificaciones al teléfono (Web Push) | Hecho | Tests de destinatarios, repetición y bajas; una notificación real entregada por Google a Chrome en esta PC. **Sin probar en un Android ni en un iPhone**; piden HTTPS |
| Servidor que se cuida solo (`keep.ts`, `agent.ts`) | Hecho | Tests y prueba real en esta PC con una base de prueba: caída, congelado, reinicio con aviso, cierre y doble arranque. **Sin instalar todavía** como tarea de Windows ni probar con Supabase |
| Demostración | Hecho | Tests y navegador. Usa camiones reales que todavía no viajaron; los viajes llevan la marca «Prueba», no entran en pagos, reportes ni avisos, y se quitan enteros desde Ajustes → Datos. Si el camión sale de verdad, la prueba se corta |
| Borrar datos | Hecho | Tests. Apagado salvo `DEMO_TOOLS=1`: saltea los candados de pagos y auditoría |
| Lugares en 3D sobre el mapa | Hecho | Combustible, talleres, salud, policía y comida; revisado de día y de noche |
| Modo noche automático | Hecho | Salida y puesta del sol en Asunción, con tests |
| App del conductor (`apps/mobile`) | Código completo | Typecheck y tests en PC. APK de prueba compilado y revisado (firma, permisos, base cifrada). **Sin probar en teléfono** |
| Publicar y actualizar la app Android | Hecho en el panel y el servidor | Tests con APK armados a mano y navegador: subir, descargar, enviar, retirar. **Sin un APK real todavía**: el aviso "Actualizar" de la app no se probó en un teléfono |
| Freno de GPS al iniciar viaje | Hecho | Web: navegador en tamaño teléfono con GPS simulado (apagado, sin señal, al prenderlo sigue solo). App: tests de la decisión. **Sin probar en teléfono** |
| Tablero de proveedores y precio por km de cada camión | Hecho | Tests de permisos, fechas y todo o nada; navegador en computadora y teléfono |
| Trayecto por las calles hasta el destino | Hecho | Tests con una red de prueba; rutas conocidas medidas (Asunción–Ciudad del Este 332 km); navegador con GPS simulado: se dibuja, avanza y recalcula al desviarse. **Sin probar en un camión** |
| Recorrido y camión en vivo sobre las calles (web) | Hecho | Tests; un viaje real repetido en un servidor de prueba; rutas simuladas con error de GPS. Los km siguen saliendo del GPS. Donde no hay calle en el mapa queda la línea del GPS, y un hueco sin señal no se completa. |
| Recorrido y camión sobre las calles (app 0.4.3) | Compilado | Tests; vista previa con los puntos de un viaje real. **Falta probarlo en un teléfono.** Con la app a la vista e internet; sin internet se ve de punto a punto y se corrige al volver |
| Todo sin servidor: ingresar, viajar, terminar y enviar al volver (web) | Hecho | Tests; recorrido en navegador, teléfono y computadora, cortando el servidor de prueba a mitad de uso: el viaje llegó entero y una sola vez. **Sin probar en un corte real en la calle** |
| Lo mismo en la app 0.4.4, con sonidos y punto de estado | Compilado | Tests del ingreso y del envío; pantallas en vista previa. **El ingreso sin servidor, los sonidos y el envío no se probaron en un teléfono** |
| Sonidos (web y app) | Hecho | Se comprobó cuándo suena cada uno en el navegador, no cómo se oyen. Se apagan en Ajustes; manejando solo suenan los importantes |
| App 0.3.0: check de GPS, destino opcional, mapa que sigue al camión y trayecto | Código hecho | Tests de la lógica y del servidor; APK compilado. **Las pantallas nuevas no se vieron en un teléfono** |
| Resumen del día (Reportes → Día) y su aviso de cada tarde | Hecho | Tests de cuentas, permisos por rol, día de Paraguay y aviso único; recorrido en navegador, computadora y tamaño teléfono, con viajes inventados en una copia. Reglas fijas, sin IA ni servicios externos. **El aviso no se recibió todavía en un teléfono** |
| Borrar usuarios | Hecho | Tests de permisos, historial y viaje en curso; recorrido en navegador |
| Movimiento del camión en el mapa: arranca, frena y dobla sin tirones; la carrocería se inclina y prende la luz de freno | Hecho | Tests de velocidad, rumbo y suspensión; recorrido simulado de 5 minutos y filmado en navegador. Nunca pasa del último dato del GPS; en una esquina redondea menos de 4 m. **Falta verlo con un teléfono en un camión real** |
| Transiciones entre pantallas, apartados, menús y cierres | Hecho | Recorrido automático en navegador (24 comprobaciones, también sin animaciones y en tamaño teléfono) y medición en `docs/RENDIMIENTO.md`. App 0.3.3: tipos y tests; **las transiciones no se vieron en un teléfono** |
| App 0.4.0: el mapa es la pantalla principal, entrada con permisos de a uno, elección del camión, viaje, cierre e historial rediseñados | Código hecho | Tipos y 73 tests; pantallas miradas en un navegador con datos simulados, de día y de noche, en 360 y 390 px. **No se vio en un teléfono** |
| El conductor sale con cualquier camión activo de su proveedor | Hecho | Tests del servidor: otro proveedor se rechaza; el que ya está en viaje se avisa |
| Ajustes → Proveedores: ficha con sus camiones y conductores, altas cortas y usuario de la app en el mismo paso | Hecho | Tests y recorrido en navegador a 1416 y 390 px, comprobando lo guardado |
| Mover el destino en el mapa, antes de salir y en viaje (app 0.4.1) | Código hecho | Tests del servidor y de la app; pantallas miradas en un navegador con datos simulados. **No se vio en un teléfono** |
| Borrar viajes de prueba, solo el Administrador | Hecho | Tests de permisos, posición en el mapa, pagos y reenvío del teléfono; recorrido en navegador |
| Mapa: solo los camiones en viaje; los demás quedan en la lista | Hecho | Mirado en navegador |
| Web del teléfono y app con el mismo diseño: buscador, filtros, hoja con las fotos de los camiones y menú de abajo con Iniciar en el medio (app 0.4.1) | Web hecha, app con código hecho | Web: salir, mover el destino, viaje y cierre recorridos en navegador a tamaño teléfono. App: tipos, 78 tests y pantallas miradas en navegador con datos simulados, de día y de noche. La 0.4.1 se abrió en un Android real y ahí la tira de camiones y GPS salía alta: la 0.4.2 la corrige y renueva botones y animaciones, **sin ver todavía en el teléfono** |
| Notificación del viaje: camión, destino y km, también con la pantalla bloqueada; y en la entrada, los pasos de segundo plano, batería e inicio automático (app 0.4.1) | Código hecho | Tests de los textos y compilada. **La notificación no se vio en un teléfono**: acá no hay emulador. Las pantallas de «Inicio automático» de cada marca están sin comprobar; si no existen se abre la configuración de la app |
| Alertas: tipos a la vista en una línea y los camiones en viaje en un botón | Hecho | Recorrido en navegador |
| App en iPhone | Configurada | El código se empaqueta en esta PC. **Sin compilar**: hace falta cuenta de Apple y una Mac o la nube |
| Ajuste a rutas (`packages/routing`) | Hecho | Tests con respuestas simuladas. **Sin motor real instalado** |
| Rastreadores con SIM (Traccar) | Entrada de datos hecha | **Sin equipo ni servidor Traccar real** |

Errores posibles del GPS en simulación: ±0,2 % en ruta y hasta −3 % en ciudad con un punto cada 10 segundos. En la calle hay que medirlo.

## Qué falta antes de pagar con estos kilómetros

1. **Compilar el APK definitivo (con la clave de ALAS y la dirección https) y hacer el protocolo de 16 pruebas** de [apps/mobile/README.md](../apps/mobile/README.md) en teléfonos y camiones reales. Hasta entonces el seguimiento no se puede llamar continuo.
2. **Datos de proveedores**: cargados del Excel del 30/12/2026 (34 proveedores, 76 camiones). Faltan 33 RUC y la chapa de 21 camiones: se guardan como `SINCHAPA` más el número de fila del Excel, porque la chapa no se puede repetir, y en pantalla dicen «Sin chapa»; los precios son el último de cada camión y hay que revisarlos.
3. **Copias fuera de la PC.** La base está en esta PC desde el 30/12/2026 ([BASE-LOCAL.md](BASE-LOCAL.md)), con copia diaria y restauración probada. Las copias quedan en el disco interno: no cubren una rotura del disco.
4. **Valhalla con el mapa de Paraguay**, si quieren comparar contra la ruta teórica. Sin eso el sistema mide igual, solo por GPS ("Usar odómetro" apagado en Ajustes).
5. **Validación del aviso de privacidad** que ve el conductor. El texto actual es un borrador.

## Límites conocidos

- **Reinicio del teléfono:** la app no retoma sola. Avisa al conductor y sigue cuando la abre. El tramo queda como hueco y el viaje va a revisión.
- **Seguir el viaje desde el navegador:** graba solo con la pantalla prendida y la página a la vista. Cambiar de sección no lo corta; cerrar la pestaña o bloquear el teléfono sí. Para viajes largos, la app.
- **Un viaje con dos teléfonos a la vez:** se guardan los dos recorridos, se mide uno solo y queda en revisión.
- **Teléfono perdido o roto en viaje:** la oficina lo cierra con "Cerrar viaje" (hora, odómetro si lo tiene y motivo). Queda para revisar. Si después el teléfono vuelve a comunicarse, su cierre reemplaza al de la oficina, salvo que ya se hayan ajustado los km o aprobado el viaje. Lo que no se había enviado se pierde solo si el equipo no vuelve.
- **Conductor dado de baja con datos sin enviar:** no puede sincronizar hasta que se lo reactive.
- **La oficina en la app Android:** administrador, supervisor, finanzas y proveedor entran con su usuario y ven el panel web dentro de la app (`PanelView.kt`, `office.tsx`, `in-app.ts`). **Sin probar en un teléfono real todavía.** Ahí no hay notificaciones con la app cerrada, y un viaje iniciado desde el panel mide solo con la pantalla prendida: el seguimiento en segundo plano es del conductor.
- **Actualizar la app Android:** el teléfono avisa y la persona confirma la instalación. Fuera de Google Play o de un administrador de equipos, Android no deja instalar sola.
- **Archivos APK:** quedan en el disco del servidor (`APP_DIR`, por defecto `.data/app`), fuera de la base: van aparte en la copia de seguridad.
- **Aviso de privacidad:** la app exige aceptarlo, pero el servidor no lo controla.
- **Huawei sin servicios de Google:** no se espera que registre en segundo plano.
- **Satelital:** el sistema acepta esos datos, pero no hay proveedor contratado.
- **Un solo proceso de API.** Para usar varios hace falta compartir los avisos en vivo entre ellos.
- **Hora de Paraguay:** el servidor necesita datos de zona horaria 2024b o posteriores (Paraguay quedó fijo en UTC−3).
- **Teléfonos Xiaomi, Huawei y Samsung:** la oficina tiene que configurar la batería antes de entregarlos. Pasos en [apps/mobile/README.md](../apps/mobile/README.md), "Preparar cada teléfono".
- **Recorrido en vivo:** el mapa dibuja solo puntos GPS válidos. Donde no hubo señal la línea se corta.
- **Dependencias:** `npm audit` avisa sobre `exceljs` (`unzipper` y `uuid`). El fallo es al descomprimir archivos y el sistema solo genera Excel, no los lee. Revisarlo si algún día se importan planillas.
- **Capacidad:** un proceso de API alcanza para unos 100 camiones con viajes largos; estimación en [RENDIMIENTO.md](RENDIMIENTO.md).
- **Mapa 3D con 100 camiones:** 60 cuadros por segundo al mover el mapa, en plano y en 3D (GeForce GT 710, 1416 × 808). Detalle en [RENDIMIENTO.md](RENDIMIENTO.md). En pantallas más grandes no se midió.
- **Camión en el mapa:** se mueve hasta 12 segundos detrás del último dato, nunca adelante.
- **Estilo de mapa propio:** se configura con `VITE_MAP_STYLE_URL`; el ajuste `map.styleUrl` del servidor no tiene efecto.
- **Carpetas con ruta muy larga (Windows):** `npm run build:web` puede fallar en el paso `tsc`. Usar una ruta corta.
- **EAS y Git:** hay un repositorio Git en la carpeta personal del usuario. Creá uno propio en la carpeta del proyecto antes de compilar, o la herramienta podría subir la carpeta personal completa.

## Decisiones de ALAS

Lo que está puesto hoy es una propuesta. Los valores se cambian en Ajustes, salvo donde se indica.

| Tema | Hoy | Por qué importa |
|---|---|---|
| Camiones a precio fijo | Se paga por viaje, sin importar los km. Confirmado por ALAS el 28/12/2026 | Antes de cargar tarifas, revisar los precios raros de la planilla: varios fijos con valor 1 y uno por km de 5.500.000 |
| Kilómetros que se pagan | Los del GPS, si la señal cubrió al menos el 90 % del viaje. Si no, decide una persona. Con "Usar odómetro" prendido, los del odómetro confirmados por el GPS | Define cuánto se paga |
| Tolerancia entre GPS y odómetro | 5 % o 10 km | Más baja, más viajes a revisión |
| Redondeo | Por viaje, en la unidad mínima de la moneda | Puede variar unos guaraníes frente a redondear el total |
| Aprobación | Aprueba una persona distinta de la que creó la liquidación | Hacen falta dos usuarios. Está en el código |
| Prioridad de tarifas por ruta y tipo de camión | Supuesto nuestro | Validar con los contratos |
| Intervalo de GPS | Se ajusta en Ajustes | Más frecuente mide mejor en ciudad y gasta más datos |
| Google Maps y Waze | Botones que abren el destino, solo en la app del conductor, sin costo. Calculan ruta para auto, no para camión | Ver tráfico dentro del panel requiere cuenta de facturación. Opciones en [MAPAS.md](MAPAS.md) |
| Identificador de la app | `com.alas.fleet.conductor` | No se puede cambiar después de instalarla |
