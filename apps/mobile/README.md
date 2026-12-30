# ALAS FLEET · aplicación del conductor

Expo SDK 58, React Native 0.88, TypeScript. Es una app nativa: no funciona en Expo Go ni en el navegador.

**Estado: el código pasa typecheck y tests, y el 29/12/2026 se compiló un APK de prueba en Windows. Todavía no se probó en un teléfono.** No se puede decir que el seguimiento es continuo hasta completar el protocolo de este documento.

## Cómo está armado

| Carpeta | Qué tiene |
|---|---|
| `src/data/` | Base local, viajes, puntos y sincronización. No depende de React Native: se prueba con `node:sqlite` |
| `src/domain/` | Qué se guarda, eventos de GPS y red, odómetro, zonas del mapa, formatos |
| `src/platform/` | Expo: base cifrada, sesión, ubicación en segundo plano, avisos, mapa sin internet |
| `src/ui/` | Pantallas |
| `test/` | Tests con `node:test` y un servidor falso en memoria |

Reglas que no hay que romper:

- El punto se guarda en SQLite (WAL, `synchronous=FULL`) antes de cualquier otra cosa. La distancia en pantalla se deriva de lo guardado.
- Se marca enviado solo lo que el servidor devuelve en `acked`. Sin respuesta, se reenvía el mismo lote con los mismos registros; solo cambian `sentAt` y `pendingAfter`.
- Lo rechazado sin reintento se conserva y se muestra. Lo pendiente no se borra nunca, tampoco al cerrar sesión.
- Cada registro se envía solo con la sesión del conductor que hizo el viaje.
- Se borra del teléfono solo lo confirmado, de viajes cerrados, a los 30 días (`EXPO_PUBLIC_RETENTION_DAYS`).

## Desarrollo

```bash
cd apps/mobile
npm install
npm run typecheck
npm test
```

Los tests necesitan `npm install` hecho también en la raíz del repositorio, porque Node encuentra `@alas/core` ahí. La app no: Metro apunta directo a `packages/core`.

`npm run export:android` arma el paquete JS. En Windows, si la ruta del proyecto es larga, falla con `hermesc.exe ENOENT`: Windows no ejecuta programas con rutas de más de 260 caracteres. Mové el proyecto a una ruta corta, como `C:\alas-fleet`.

## Compilar el APK

### Antes de empezar

1. **Poné el proyecto en su propio repositorio Git.** EAS sube el repositorio que contiene al proyecto. En la PC donde se desarrolló hay un `.git` en la carpeta del usuario, así que EAS podría subir Documentos, Escritorio y claves. En la raíz de `alas-fleet`: `git init`, `git add .`, `git commit`.
2. En `eas.json`, perfil `interno`, confirmá `EXPO_PUBLIC_API_URL`: la dirección real del servidor, con `https` y sin `/v1`.
3. Confirmá el identificador `com.alas.fleet.conductor` en `app.json`. Después de instalar la primera versión no se puede cambiar sin perder los datos del teléfono.
4. Hace falta una cuenta de Expo de la empresa.

### Con EAS (compila en la nube)

```bash
cd apps/mobile
npx eas-cli@latest login
npx eas-cli@latest init
# Revisá qué se va a subir ANTES de compilar:
npx eas-cli@latest build:inspect --platform android --profile interno --stage archive --output ../../../revision-eas
npx eas-cli@latest build --platform android --profile interno
```

EAS devuelve un enlace para instalar el APK. Guardá la clave de firma que genera (`eas credentials`): sin ella no se puede actualizar la app sin desinstalarla, y desinstalarla borra lo que no se envió.

### En una PC con Android Studio

Requiere JDK 17 y Android SDK.

```bash
cd apps/mobile
npx expo prebuild --platform android --clean
npx expo run:android --variant release
```

`prebuild` genera la carpeta `android/`. Cualquier cambio en `app.json` o en los plugins obliga a repetirlo. Un `release` local queda firmado con la clave de depuración: sirve para probar, no para repartir.

**En Windows**, el C++ falla con `ninja: error: mkdir(...)` por las rutas de más de 260 caracteres. Con esto compiló:

1. Copiar el proyecto a una ruta corta (`C:\alas-build`).
2. En `android/gradle.properties`: `expo.android.cmakeObjectPathMax=230`.
3. En `android/app/build.gradle`, dentro de `android { }`: `externalNativeBuild { cmake { buildStagingDirectory file("C:/alas-build/cx") } }`.
4. Con 8 GB de memoria: solo `arm64-v8a` (`buildArchs` en `expo-build-properties`) y `org.gradle.parallel=false`. Tardó 12 minutos.

### Publicar una versión

1. En `app.json`, subí `version` (la que se ve) y sumá uno a `android.versionCode`.
2. Compilá y firmá con la **misma clave** de siempre: `powershell -ExecutionPolicy Bypass -File apps\mobile\firmar.ps1`. La primera vez la crea en `clave-app`, fuera del repositorio. Guardá una copia de esa carpeta y la contraseña aparte de esta PC.
3. En el panel: Ajustes → App → Subir versión.

El servidor comprueba que sea esta app, que esté firmada con la misma clave que la anterior y que el número sea mayor. El enlace para instalar no cambia: `https://el-servidor/app`.

Los teléfonos preguntan una vez por hora con la app abierta y muestran "Actualizar" en el inicio, nunca con un viaje en curso. Android pide confirmar cada instalación: fuera de Google Play o de un administrador de equipos no se puede instalar sola.

### iOS

La configuración está puesta (modo `location` en segundo plano y textos de permiso), pero requiere cuenta de Apple Developer y no hay perfil de distribución armado.

## Qué garantiza el sistema y qué no

Esto sale de leer el código nativo de `expo-location` 58.0 y `expo-task-manager` 58.0 instalados, no de probarlo.

| Situación | Qué se espera |
|---|---|
| Pantalla bloqueada u otra app al frente | Sigue. Android lo mantiene con un servicio en primer plano y su notificación |
| App deslizada de recientes | El servicio sigue (`killServiceOnDestroy: false`). Algunos fabricantes lo cierran igual |
| El sistema mata el proceso | Android vuelve a crear el servicio cuando puede. Necesita "Permitir todo el tiempo" |
| Forzar detención | Se detiene todo, también los avisos. No hay reanudación hasta abrir la app |
| Reinicio del teléfono | **No se reanuda solo.** Expo vuelve a registrar el pedido de ubicación al encender, pero no levanta el servicio con la app cerrada. Android entrega entonces pocas ubicaciones por hora |

Qué hace la app ante un corte:

- Cada punto posterga un aviso de 5 minutos. Si nadie lo posterga aparece "Viaje sin registrar. Abrí la app.", y se repite. Sobrevive al reinicio, pero no a "Forzar detención".
- Al abrirla retoma el viaje y registra `APP_REINICIADA` con la hora del último punto. El tramo queda como hueco: no se inventa el recorrido ni se suma la línea recta.

**Alternativa nativa** si el protocolo muestra que no alcanza: un módulo Expo propio en Kotlin con un `BroadcastReceiver` de `BOOT_COMPLETED` que levante un servicio de tipo `location`. Exige "Permitir todo el tiempo" y revisar las restricciones de cada versión de Android a iniciar servicios desde ese evento. Para no depender del teléfono, la opción firme es el rastreador dedicado con SIM M2M.

Otros límites conocidos:

- **Intervalo.** Android no deja cambiar el intervalo de GPS con la app en segundo plano. Se pide siempre el ritmo de movimiento y, detenido, se guardan menos puntos. Baja el uso de datos, pero no el del GPS: el teléfono tiene que ir enchufado.
- **Cola nativa.** Expo pasa cada ubicación a la app por una cola del sistema. Si Android la frena mucho, descarta las más viejas antes de que la app las vea. Aparecería como hueco. Hay que medirlo en el viaje de 8 horas.
- **Reloj.** La hora de los puntos es la del GPS y la de salida y llegada, la del teléfono. La app avisa si difiere más de 2 minutos con el servidor.

## Seguridad

- Base cifrada con SQLCipher. La clave se genera en el teléfono y queda en el almacén seguro. Si el APK se compila sin SQLCipher, la app no abre: no guarda ubicaciones sin cifrar.
- La sesión también está en el almacén seguro. La copia de seguridad de Android está desactivada.
- Fuera de desarrollo solo acepta un servidor `https`.
- Desinstalar la app o borrar sus datos elimina lo que no se haya enviado.

## Mapa sin internet

OpenFreeMap admite hasta 3.000 teselas y 50 MB por descarga, pedida por la persona. El país está dividido en 14 zonas y un test verifica el conteo; el peso se controla durante la descarga. Si publican un mapa nuevo, bajar una zona marca las anteriores para descargarlas de nuevo. Para no depender de eso, conviene un servidor de teselas propio: se cambia con `EXPO_PUBLIC_MAP_STYLE_URL`.

## Preparar cada teléfono

Lo hace la oficina antes de entregarlo; la pantalla Ajustes muestra qué falta.

1. Ubicación precisa y "Permitir todo el tiempo", notificaciones y batería sin restricciones.
2. Xiaomi, Redmi y POCO: activar "Inicio automático". Huawei: "Inicio de aplicaciones", administrar manualmente. Samsung: sacar ALAS FLEET de "Aplicaciones en suspensión".
3. Hora automática activada.
4. Tocar «Preparar y entrar» con wifi: baja el mapa de la zona. Las otras zonas, en Ajustes → Mapas sin internet.

Los nombres de los menús cambian según el modelo y la versión.

## Protocolo de prueba en dispositivo real

Usá un camión o auto real y anotá el odómetro. Teléfonos: al menos un Xiaomi, un Samsung, un Huawei con servicios de Google y un modelo de gama baja, de los que usan los conductores. Anotá modelo, versión de Android y versión de la app.

Huawei sin servicios de Google: `expo-location` usa el proveedor de ubicación de Google en segundo plano, así que no se espera que funcione. Confirmalo antes de comprar equipos.

Para cada prueba compará en el panel: puntos recibidos contra `last_seq`, huecos, eventos y km GPS contra odómetro.

| # | Prueba | Cómo | Se aprueba si |
|---|---|---|---|
| 1 | Instalación | Instalar, iniciar sesión, dar los 4 permisos | La app abre: confirma que SQLCipher quedó compilado |
| 2 | Pantalla bloqueada | 60 min manejando sin tocar el teléfono | Ningún hueco mayor a 120 s con cielo abierto; km GPS a menos de 5 % del odómetro |
| 3 | Modo avión | Iniciar con internet, activar modo avión 60 min con ubicación encendida, desactivarlo | Figura `RED_PERDIDA` y no `GPS_PERDIDO`. Llegan todos los puntos sin duplicados |
| 4 | Viaje entero sin internet | Iniciar, manejar y finalizar en modo avión; conectar después | Un solo viaje, completo, en el panel |
| 5 | GPS perdido | Apagar la ubicación 5 min con internet encendido | `GPS_PERDIDO` y `GPS_RECUPERADO`, sin `RED_PERDIDA` |
| 6 | Permiso revocado | Quitar el permiso durante un viaje, abrir la app | `PERMISO_REVOCADO` y aviso en pantalla. Con el permiso de vuelta, sigue el mismo viaje |
| 7 | Deslizar de recientes | Cerrar la app así y manejar 15 min | Sigue registrando, o aparece el aviso. Anotar cuál por fabricante |
| 8 | Forzar detención | Ajustes, Aplicaciones, Forzar detención; esperar 10 min y abrir | El viaje sigue activo, `APP_REINICIADA` con el hueco y ningún punto anterior perdido |
| 9 | Reinicio | Reiniciar en viaje, desbloquear y no abrir la app por 15 min | Aparece el aviso. Al abrir, retoma. Anotar cuántos puntos llegaron antes de abrir |
| 10 | Corte de batería | Dejar que se apague en viaje, cargar y abrir | Están todos los puntos hasta el apagado |
| 11 | Batería baja | Viajar por debajo de 20 % con ahorro activado | Se espacian los puntos sin generar huecos |
| 12 | Doble toque | Tocar muy rápido "Iniciar viaje" y "Finalizar viaje" | Un solo viaje y un solo cierre |
| 13 | Señal intermitente | Ruta con zonas sin cobertura, mínimo 100 km | Sin duplicados; el orden y la distancia coinciden con los del teléfono |
| 14 | Sesión vencida | Revocar la sesión desde el servidor en pleno viaje | Sigue registrando, pide iniciar sesión y después envía todo |
| 15 | Viaje de 8 horas | Jornada real, enchufado y otra vez sin enchufar | Sin huecos inexplicados. Anotar batería, temperatura y datos usados |
| 16 | Mapa sin internet | Descargar una zona, modo avión, abrir el recorrido de día y con modo oscuro | Se ve el mapa y la atribución |

Repetí las pruebas 2, 7, 9 y 15 en cada fabricante, primero con los ajustes de fábrica y después con batería sin restricciones e inicio automático. Es donde más difieren.

Hasta aprobar 2, 3, 4, 8, 9, 10 y 15, no uses los kilómetros de la app como única base de pago: compará siempre con el odómetro.
