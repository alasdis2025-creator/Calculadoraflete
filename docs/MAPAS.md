# Mapas, rutas y geocodificación

Consultado el 28/12/2026. Lo marcado **(sin probar)** sale de la documentación oficial y todavía no se ejecutó para ALAS.

## Fuentes, licencias y atribución

| Qué | Licencia | Obligación |
|---|---|---|
| Datos [OpenStreetMap](https://www.openstreetmap.org/copyright) | ODbL | Mostrar el crédito siempre. Si se distribuye una base derivada, va con la misma licencia. |
| Esquema [OpenMapTiles](https://github.com/openmaptiles/openmaptiles/blob/master/LICENSE.md) | Código BSD-3, diseño CC BY 4.0 | Mostrar "© OpenMapTiles". |
| Teselas [OpenFreeMap](https://openfreemap.org/) | Proyecto MIT ([licencias incluidas](https://github.com/hyperknot/openfreemap/blob/main/LICENSE.md)) | Uso comercial permitido, sin clave ni límite de vistas. Sin garantía de servicio: puede [cortarse sin aviso](https://openfreemap.org/tos/). |
| [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js/blob/main/LICENSE.txt) | BSD-3 | Conservar el aviso de licencia. |
| [three.js](https://github.com/mrdoob/three.js/blob/dev/LICENSE) | MIT | Conservar el aviso de licencia. |
| Contorno de Paraguay: [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/), Admin 0 Countries 1:10m | Dominio público | Ninguna. |
| Ícono de camión: [Lucide](https://lucide.dev/license) | ISC | Conservar el aviso de licencia. |
| Satelital | — | No hay proveedor contratado, por eso no se ofrece. No usar imágenes de Google, Esri u otros sin contrato. |

El crédito queda siempre desplegado en el mapa (`attributionControl.compact: false`). No taparlo con paneles: se corre solo según `padding.right`, pero no según `padding.bottom`.

OpenFreeMap ve la IP del usuario y qué zona mira. Las posiciones de los camiones no salen: se dibujan en el navegador.
Si se define una política CSP: `connect-src` e `img-src` con `https://tiles.openfreemap.org`, y `worker-src 'self'`.

`apps/web/src/map/paraguay.ts` es el contorno simplificado (de 1.139 a 230 puntos, desvío de hasta 1,5 km). Sirve para apagar lo que queda fuera del país. No sirve para decidir si un camión cruzó la frontera.

## Estilo del mapa

Las capas y los colores son propios (`apps/web/src/map/styles.ts`). Del estilo publicado se usan solo la fuente vectorial y las letras (`glyphs`).

### Camiones en 3D

Los modelos (`CHICO`, reparto liviano de cabina chata con caja cerrada; `GRANDE`, rígido de cabina alta y dos ejes; `ABIERTO`, rígido de barandas bajas cargado con chapas y caños) son propios, sin marcas ni logos, hechos por código en `truck-model.ts`. De lejos tienen tamaño fijo en pantalla y de cerca pasan a escala real.

- El camión se dibuja entre posiciones recibidas y nunca pasa la última. Por eso puede verse hasta 12 s atrás del último dato.
- El recorrido en vivo se simplifica con 6 m de tolerancia y una luz avanza en el sentido de marcha (`trail-light.ts`). Los camiones en marcha emiten una onda suave; los que aparecen crecen hasta su tamaño. Las rutas de la demo (`services/api/src/demo-routes.json`) son calles de OpenStreetMap (ODbL).
- Un hueco de señal corta la línea del recorrido. No se dibuja camino que no se recibió.
- Sin GPS o sin internet, el modelo se ve gris y con una marca.
- Los camiones que se taparían se agrupan. El círculo de un grupo se corre hasta 60 px para no tapar a un camión con ficha: no marca una posición exacta.
- Si falla el 3D, vuelven los íconos planos.

### Detalle según el zoom

Todo en la gama lavanda: el color queda para los camiones. Lo que no está cargado en OpenStreetMap no aparece.

| Desde el zoom | Qué se suma |
|---|---|
| 8 a 12 | Nombres de lagos, ríos y aeropuertos; pistas y orillas; arroyos |
| 13 | Calles de tierra (punteadas), puentes, arbolado y predios (escuelas, hospitales, industria) |
| 14 | Nombres de avenidas; negocios e instituciones, de a poco. Las calles chicas, desde 15 |
| 15,5 | Sentido de las calles y carriles |
| 16,5 | Numeración |

- El arbolado es una textura sobre las zonas con vegetación: no marca árboles reales uno por uno.
- Los íconos y las clases que se muestran están en `place-icons.ts`. Tocar una referencia abre su ficha y permite guardarla como lugar.
- La vista 3D viene prendida. En pantallas medianas o grandes se apaga con el botón del cubo, y queda guardado en ese navegador.
- Al seguir a un camión la cámara se pone detrás de él, con la ruta de frente, y gira con las curvas. Al dejar de seguir, el norte vuelve arriba; si se gira el mapa a mano, se respeta.

### Qué hay en las teselas para Paraguay

Comprobado en cuatro teselas de OpenFreeMap (versión 20/12/2026, zoom 6 y 8):

- Rutas nacionales: clase `trunk` o `motorway`, con `ref` "PY01", "PY02"… Algunas `trunk` del Chaco son departamentales ("D093") y se ven igual que las nacionales.
- Departamentos: `admin_level` 4. Es el mismo nivel que las provincias argentinas y los estados brasileños, por eso lo de afuera se apaga con el contorno del país.
- Muchos lugares no tienen `name:es`. Ahí se muestra el nombre local.

## Descarga offline

Límites de [OpenFreeMap](https://openfreemap.org/tos/) por descarga: 3.000 teselas y 50 MB, con 4 pedidos en paralelo como máximo (o la descarga de MapLibre Native con sus valores de fábrica) y un User-Agent propio de la app. Una zona más grande se divide en varias descargas iniciadas por el usuario. Está prohibido recolectar datos en forma automática fuera de eso. Para bajar el país entero, servidor propio.

Por eso la app no baja el mapa sola: en la entrada, la persona toca «Preparar y entrar» y se baja la zona donde está. Los camiones y lugares sí se bajan solos. Para que el mapa también baje sin tocar nada hace falta el servidor propio.

La app usa los mismos colores lavanda que el panel (`apps/mobile/src/ui/lavender.ts`), de día y de noche.

## Motor de rutas

| | [Valhalla](https://github.com/valhalla/valhalla) | [OSRM](https://github.com/Project-OSRM/osrm-backend) | [GraphHopper](https://github.com/graphhopper/graphhopper) |
|---|---|---|---|
| Licencia | MIT | BSD-2 | Apache 2.0 |
| Camión | Incluido. Alto, ancho, largo, peso y ejes [en cada pedido](https://valhalla.github.io/valhalla/api/route/api-reference/) | [No trae perfil](https://github.com/Project-OSRM/osrm-backend/tree/master/profiles): hay que escribirlo y regenerar el grafo | [Modelo `truck`](https://github.com/graphhopper/graphhopper/blob/master/core/src/main/resources/com/graphhopper/custom_models/truck.json) incluido |
| Ajuste de trazas GPS | [Sí](https://valhalla.github.io/valhalla/api/map-matching/) | [Sí](https://project-osrm.org/docs/v5.24.0/api/), 100 puntos por pedido de fábrica | Sí |
| Requiere | Docker | Docker | Java 25 |

**Recomendación: Valhalla.** Rutea para camión sin perfil propio y permite cambiar las medidas por vehículo. OSRM queda como alternativa si hiciera falta más velocidad. Es una opinión basada en la documentación: antes de decidir, comparar en rutas conocidas contra el odómetro.

Las restricciones de altura y peso dependen de que estén cargadas en OSM. Que falte una restricción no significa que el camión pase.

`@alas/routing` ya habla con Valhalla y OSRM. Sin motor configurado devuelve `NO_CONFIGURADO`, nunca una línea recta, y rechaza los servidores públicos de demostración.

### Instalar Valhalla **(sin probar)**

[Extracto de Paraguay de Geofabrik](https://download.geofabrik.de/south-america/paraguay.html): 148 MB. Según la [guía de Docker](https://github.com/valhalla/valhalla/blob/master/docker/README.md):

```bash
mkdir -p custom_files
docker run -dt --name valhalla -p 127.0.0.1:8002:8002 -v $PWD/custom_files:/custom_files \
  -e tile_urls=https://download.geofabrik.de/south-america/paraguay-latest.osm.pbf \
  -e build_admins=True -e build_time_zones=True -e serve_tiles=True \
  ghcr.io/valhalla/valhalla-scripted:latest
```

- El servicio no tiene autenticación: dejarlo en la red interna, accesible solo para la API.
- De fábrica el ajuste de trazas acepta [200 km y 16.000 puntos](https://github.com/valhalla/valhalla/blob/master/scripts/valhalla_build_config). Un viaje Asunción–Ciudad del Este ya lo supera: subir `service_limits.trace.max_distance` en `custom_files/valhalla.json` y reiniciar.
- El extracto termina en la frontera. Para viajes a Clorinda, Posadas o Foz hay que sumar los países vecinos.
- Actualizar el extracto una vez por mes alcanza. Conservar la versión usada: cambia la distancia planificada.

## Trayecto hasta el destino (en uso)

`GET /geo/route` calcula el camino por las calles en el propio servidor, sin servicios externos ni costo. **Es una guía para el conductor: no suma km ni toca liquidaciones**, y está separado del motor de rutas de arriba.

**Recorrido sobre las calles.** El teléfono guarda un punto cada 10 s; unidos con rectas cortaban las esquinas. `Roads.match` elige, entre las calles cercanas a cada punto, el camino que mejor explica todo el recorrido. Es solo para dibujar.

- Datos: OpenStreetMap, extracto de Paraguay de [Geofabrik](https://download.geofabrik.de/south-america/paraguay.html) (licencia ODbL; la atribución ya está en el mapa).
- Para instalar o actualizar: bajar `paraguay-latest.osm.pbf` a `services/api/.data/roads/` y correr `node --max-old-space-size=1800 src/roads-build.ts` en `services/api` (unos 12 s). Reiniciar el servidor.
- Sin ese archivo el sistema anda igual, sin trayecto. Si no hay camino, no se dibuja nada: nunca una recta.
- Usa unos 200 MB mientras se consulta y los libera a los 20 minutos sin uso.
- No conoce el tránsito, los cortes, los límites de peso o altura ni algunos giros prohibidos. El tiempo es estimado.

## Mapa propio con PMTiles **(sin probar)**

Con [Planetiler](https://github.com/onthegomap/planetiler) (Apache 2.0). Pide RAM libre de al menos la mitad del tamaño del `.osm.pbf`, y de disco 1 GB más 5 a 10 veces ese tamaño. También descarga costas y datos de Natural Earth, que no están en esa cuenta.

```bash
docker run -v "$(pwd)/data":/data ghcr.io/onthegomap/planetiler:latest \
  --download --area=paraguay --output=/data/paraguay.pmtiles
```

1. Publicar `paraguay.pmtiles` en un servidor con [pedidos por rango y CORS](https://docs.protomaps.com/pmtiles/cloud-storage) (Caddy o Nginx).
2. Publicar también las fuentes Noto Sans Regular y Noto Sans Bold en formato PBF. No hacen falta íconos.
3. Publicar un `estilo.json` mínimo. Sirve para las tres vistas:
   ```json
   {
     "version": 8,
     "glyphs": "https://mapas.ejemplo/fuentes/{fontstack}/{range}.pbf",
     "sources": { "openmaptiles": { "type": "vector", "url": "pmtiles://https://mapas.ejemplo/paraguay.pmtiles" } },
     "layers": []
   }
   ```
4. Compilar la web con `VITE_MAP_STYLE_URL=https://mapas.ejemplo/estilo.json`.

## Buscador y puntos útiles (en uso)

El buscador del mapa y las capas de combustible, talleres, salud, policía y comida salen de una base propia en `services/api/.data/geo/paraguay.json`. Lo que se busca no sale del servidor. Datos © OpenStreetMap (ODbL). Para instalarla o actualizarla:

1. Bajar `photon-dump-paraguay-1.0-latest.jsonl.zst` de [GraphHopper](https://download1.graphhopper.com/public/south-america/paraguay/index.html) a `services/api/.data/geo/`.
2. `npm run build-geo -w @alas/api` (unos 10 segundos) y reiniciar la API si ya había una base cargada.

Esa carpeta no va al repositorio: hay que repetirlo en cada servidor. Sin la base, el buscador encuentra solo camiones y lugares de ALAS.

## Otros motores de geocodificación

- **[Photon](https://github.com/komoot/photon)** (Apache 2.0, Java 21): busca mientras se escribe. Hay un [volcado de Paraguay](https://download1.graphhopper.com/public/south-america/paraguay/index.html) de 13,9 MB. **Recomendado.** [Importar](https://github.com/komoot/photon/blob/master/docs/usage.md) borra la base anterior:
  ```bash
  zstd --stdout -d photon-dump-paraguay-1.0-latest.jsonl.zst | java -jar photon.jar import -import-file - -languages es
  java -jar photon.jar serve   # http://127.0.0.1:2322
  ```
- **[Nominatim](https://nominatim.org/release-docs/latest/admin/Installation/)**: más completo para direcciones, pero necesita PostgreSQL con PostGIS y al menos 2 GB de RAM.
- El [Nominatim público](https://operations.osmfoundation.org/policies/nominatim/) no sirve para esto: 1 pedido por segundo para toda la aplicación y sin autocompletar.

En el interior hay pocas direcciones cargadas en OSM. Para depósitos y clientes conviene marcar el punto en el mapa, que ya está soportado (`onPickLocation`).

## Google Maps, Waze y otras opciones

Consultado el 28/12/2026 en páginas oficiales. Los precios y términos cambian: revisarlos antes de contratar.

| Servicio | Gratis | Sirve para | Límite que importa |
|---|---|---|---|
| **OpenFreeMap** (actual) | Sin clave ni tope de vistas, uso comercial permitido | Mapa base | Sin tráfico ni satélite, sin garantía de servicio |
| **Enlaces de Google Maps** | [Sin clave ni cuenta de facturación](https://developers.google.com/maps/documentation/urls/get-started) | Abrir la posición o la ruta en Google Maps | 3 paradas intermedias en navegador móvil, 9 en el resto |
| **Enlaces de Waze** | [La documentación no menciona costo ni clave](https://developers.google.com/waze/deeplinks) | Que el conductor navegue al destino | Un destino por enlace. Vehículos: particular, taxi o moto, no camión |
| **Mapa de Google** (Maps JavaScript) | [10.000 cargas por mes](https://developers.google.com/maps/billing-and-pricing/pricing), después USD 7 cada 1.000 | [Tráfico en Paraguay](https://developers.google.com/maps/coverage) | Requiere cuenta de facturación. Un presupuesto solo avisa: para cortar hay que [bajar la cuota diaria](https://developers.google.com/maps/billing-and-pricing/manage-costs) |
| **Rutas de Google** (Routes) | 10.000 cálculos por mes, después USD 5 cada 1.000 | Tiempo estimado de llegada | Los resultados no se pueden usar con un mapa ajeno ni [guardar más de 30 días](https://cloud.google.com/maps-platform/terms/maps-service-terms) |
| **Geoapify** | [3.000 créditos por día, uso comercial permitido](https://www.geoapify.com/pricing/) | Buscar direcciones sin montar servidor | Atribución obligatoria |
| **Mapbox** | [100.000 rutas por mes](https://www.mapbox.com/pricing) | Satélite y rutas | Exige licencia comercial para uso en vehículos |
| **TomTom** | [Varias cuotas mensuales, sin tarjeta](https://docs.tomtom.com/pricing) | Rutas | [Tráfico: Paraguay no figura](https://docs.tomtom.com/traffic-api/documentation/tomtom-maps/v1/product-information/market-coverage) |
| **HERE** | No pudimos confirmar la cuota completa | Rutas | Paraguay no figura en [tráfico](https://docs.here.com/traffic-api/docs/traffic-coverage-information) ni en [restricciones para camión](https://docs.here.com/routing/docs/routing-v8-truck-routing-coverage) |
| **MapTiler, Stadia, GraphHopper** | Sí, para uso no comercial o pruebas | — | ALAS necesitaría el plan pago |
| **openrouteservice** | 2.000 rutas por día, según su foro | Rutas | No pudimos leer si el plan gratis admite uso comercial |

**Waze no publica una API de mapas, rutas ni tráfico.** Su [kit para empresas de transporte](https://developers.google.com/waze/intro-transport) terminó el 1/11/2026, y [Waze for Cities](https://www.waze.com/wazeforcities/) está dirigido a gobiernos.

### Recomendación

1. Seguir con OpenFreeMap como mapa base.
2. Botones "Google Maps" y "Waze": solo en la app del conductor. Del panel se quitaron a pedido de ALAS (28/12/2026). Abren el destino; no tienen costo. Al tocarlos, la coordenada le llega a Google. La ruta que muestran es para auto, no para camión.
3. Si la oficina necesita ver tráfico, sumar una vista aparte con el mapa de Google y cuota diaria limitada. No se puede mezclar contenido de Google con el mapa actual.
4. No calcular liquidaciones con distancias de Google: al no poder guardarlas más de 30 días, no quedaría respaldo del pago. Para eso, Valhalla propio.
