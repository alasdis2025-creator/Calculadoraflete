import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRoutingProvider, unconfiguredProvider } from '../src/index.ts';
import type { FetchLike, RouteResult, RoutingFailure } from '../src/index.ts';
import { decodePolyline } from '../src/polyline.ts';

const ASUNCION = { lat: -25.2822, lon: -57.6351 };
const CDE = { lat: -25.5097, lon: -54.6111 };

type Call = { url: string; init: Parameters<FetchLike>[1] };

/** Servidor de mentira: responde siempre lo mismo y anota los pedidos. */
function stub(body: unknown, status = 200) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return { ok: status < 400, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
  };
  return { fetch, calls };
}

function encode6(points: { lat: number; lon: number }[]): string {
  let out = '';
  let prev = [0, 0];
  for (const p of points) {
    const cur = [Math.round(p.lat * 1e6), Math.round(p.lon * 1e6)];
    for (const i of [0, 1]) {
      const d = cur[i]! - prev[i]!;
      let v = d < 0 ? -d * 2 - 1 : d * 2;
      while (v >= 32) { out += String.fromCharCode((v % 32) + 32 + 63); v = Math.floor(v / 32); }
      out += String.fromCharCode(v + 63);
    }
    prev = cur;
  }
  return out;
}

const trip = (points: { lat: number; lon: number }[], length: number, time: number) => ({
  trip: { status: 0, status_message: 'Found route between points', units: 'kilometers', locations: [], summary: { length, time }, legs: [{ summary: { length, time }, shape: encode6(points) }] },
});
const valhalla = (fetch: FetchLike, timeoutMs?: number) =>
  createRoutingProvider({ engine: 'VALHALLA', baseUrl: 'http://rutas.interno:8002/', fetch, ...(timeoutMs ? { timeoutMs } : {}) });
const osrm = (fetch: FetchLike, extra: { maxTracePoints?: number } = {}) => createRoutingProvider({ engine: 'OSRM', baseUrl: 'http://rutas.interno:5000', fetch, ...extra });

function code(r: RouteResult | RoutingFailure): string {
  assert.ok('error' in r, 'se esperaba un error');
  assert.ok(!('distanceM' in r), 'un error no puede traer distancia');
  return r.error.code;
}

test('sin motor configurado devuelve error y nunca una distancia', async () => {
  const p = createRoutingProvider(null);
  assert.equal(p, unconfiguredProvider);
  assert.equal(code(await p.route([ASUNCION, CDE])), 'NO_CONFIGURADO');
  assert.equal(code(await p.matchTrace!([ASUNCION, CDE])), 'NO_CONFIGURADO');
});

test('rechaza servidores públicos de demostración y direcciones que no son http', () => {
  for (const baseUrl of ['https://router.project-osrm.org', 'https://valhalla1.openstreetmap.de', 'https://routing.openstreetmap.de/routed-car']) {
    assert.throws(() => createRoutingProvider({ engine: 'OSRM', baseUrl }), /demostración/);
  }
  assert.throws(() => createRoutingProvider({ engine: 'OSRM', baseUrl: 'file:///etc/passwd' }), /http/);
});

test('polyline: vector documentado, y null si está truncada', () => {
  assert.deepEqual(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5), [[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]);
  assert.deepEqual(decodePolyline(encode6([ASUNCION, CDE])), [[ASUNCION.lon, ASUNCION.lat], [CDE.lon, CDE.lat]]);
  assert.equal(decodePolyline('_p~iF~ps|U_ulL', 5), null);
});

test('Valhalla: ruta de camión en metros', async () => {
  const { fetch, calls } = stub(trip([ASUNCION, CDE], 327.456, 17_400));
  const r = await valhalla(fetch).route([ASUNCION, CDE]);
  assert.deepEqual(r, {
    distanceM: 327_456, durationS: 17_400, source: 'VALHALLA',
    geometry: { type: 'LineString', coordinates: [[ASUNCION.lon, ASUNCION.lat], [CDE.lon, CDE.lat]] },
  });
  assert.equal(calls[0]!.url, 'http://rutas.interno:8002/route');
  const sent = JSON.parse(calls[0]!.init.body!) as Record<string, unknown>;
  assert.equal(sent['costing'], 'truck');
  assert.equal(sent['units'], 'kilometers');
  assert.equal(calls[0]!.init.redirect, 'error');
});

test('Valhalla: une etapas sin repetir el punto intermedio', async () => {
  const mid = { lat: -25.4, lon: -56.4 };
  const body = trip([ASUNCION, mid], 300, 9000);
  body.trip.legs.push({ summary: { length: 1, time: 1 }, shape: encode6([mid, CDE]) });
  const r = await valhalla(stub(body).fetch).route([ASUNCION, mid, CDE]);
  assert.ok('geometry' in r);
  assert.equal(r.geometry.coordinates.length, 3);
});

test('Valhalla: traza con discontinuidad suma los tramos y avisa que está incompleta', async () => {
  const a = trip([ASUNCION, { lat: -25.3, lon: -57.5 }], 12, 600);
  const b = trip([{ lat: -25.35, lon: -57.2 }, { lat: -25.36, lon: -57.1 }], 10.5, 500);
  const { fetch, calls } = stub({ ...a, alternates: [b] });
  const r = await valhalla(fetch).matchTrace!([{ ...ASUNCION, timeS: 1, accuracyM: 8 }, { lat: -25.36, lon: -57.1, timeS: 2000, accuracyM: 12 }]);
  assert.ok('complete' in r);
  assert.equal(r.complete, false);
  assert.equal(r.distanceM, 22_500);
  assert.equal(r.geometry.type, 'MultiLineString');
  const sent = JSON.parse(calls[0]!.init.body!) as Record<string, unknown>;
  assert.equal(sent['shape_match'], 'map_snap');
  assert.equal(sent['use_timestamps'], true);
});

test('Valhalla: errores del motor y respuestas rotas', async () => {
  const noPath = stub({ error_code: 442, error: 'No path could be found for input', status_code: 400, status: 'Bad Request' }, 400);
  assert.equal(code(await valhalla(noPath.fetch).route([ASUNCION, CDE])), 'SIN_RUTA');
  const long = stub({ error_code: 154, error: 'Path distance exceeds the max distance limit', status_code: 400, status: 'Bad Request' }, 400);
  assert.equal(code(await valhalla(long.fetch).matchTrace!([ASUNCION, CDE])), 'TRAZA_EXTENSA');
  assert.equal(code(await valhalla(stub('<html>', 502).fetch).route([ASUNCION, CDE])), 'RECHAZADO');
  assert.equal(code(await valhalla(stub('<html>').fetch).route([ASUNCION, CDE])), 'RESPUESTA_INVALIDA');
  const miles = trip([ASUNCION, CDE], 200, 1);
  miles.trip.units = 'miles';
  assert.equal(code(await valhalla(stub(miles).fetch).route([ASUNCION, CDE])), 'RESPUESTA_INVALIDA');
  assert.equal(code(await valhalla(stub(trip([ASUNCION, CDE], -5, 1)).fetch).route([ASUNCION, CDE])), 'RESPUESTA_INVALIDA');
  assert.equal(code(await valhalla(stub({}).fetch).route([ASUNCION, CDE])), 'RESPUESTA_INVALIDA');
});

const osrmRoute = (snap = 12) => ({
  code: 'Ok',
  waypoints: [{ distance: 4.2, name: '', location: [ASUNCION.lon, ASUNCION.lat] }, { distance: snap, name: 'PY02', location: [CDE.lon, CDE.lat] }],
  routes: [{ distance: 326_900.4, duration: 14_800.1, weight: 1, weight_name: 'routability', legs: [], geometry: { type: 'LineString', coordinates: [[ASUNCION.lon, ASUNCION.lat], [CDE.lon, CDE.lat]] } }],
});

test('OSRM: ruta, con lon,lat en la URL', async () => {
  const { fetch, calls } = stub(osrmRoute());
  const r = await osrm(fetch).route([ASUNCION, CDE]);
  assert.ok('distanceM' in r);
  assert.equal(r.distanceM, 326_900.4);
  assert.equal(r.source, 'OSRM');
  assert.match(calls[0]!.url, /^http:\/\/rutas\.interno:5000\/route\/v1\/driving\/-57\.635100,-25\.282200;-54\.611100,-25\.509700\?/);
});

test('OSRM: un punto lejos de toda ruta es un error, no una ruta aproximada', async () => {
  assert.equal(code(await osrm(stub(osrmRoute(30_000)).fetch).route([ASUNCION, CDE])), 'SIN_RUTA');
});

test('OSRM: ajuste de traza, tramos y puntos descartados', async () => {
  const { routes: [route], waypoints: [w] } = osrmRoute();
  const points = [{ ...ASUNCION, timeS: 10 }, { lat: -25.3, lon: -57.5, timeS: 20 }, { ...CDE, timeS: 30 }];
  const { fetch, calls } = stub({ code: 'Ok', matchings: [{ ...route, confidence: 0.9 }], tracepoints: [w, null, w] });
  const ok = await osrm(fetch).matchTrace!(points);
  assert.ok('complete' in ok && ok.complete);
  assert.match(calls[0]!.url, /timestamps=10;20;30/);
  const cut = await osrm(stub({ code: 'Ok', matchings: [route, route], tracepoints: [w, w, null] }).fetch).matchTrace!(points);
  assert.ok('complete' in cut && !cut.complete);
  assert.equal(cut.distanceM, 653_800.8);
  // Relojes iguales: OSRM los rechazaría, así que no se mandan.
  const same = stub({ code: 'Ok', matchings: [route], tracepoints: [w, w, w] });
  await osrm(same.fetch).matchTrace!(points.map((p) => ({ ...p, timeS: 10 })));
  assert.doesNotMatch(same.calls[0]!.url, /timestamps/);
});

test('OSRM: códigos de error y límite de puntos', async () => {
  assert.equal(code(await osrm(stub({ code: 'NoRoute', message: 'Impossible route' }, 400).fetch).route([ASUNCION, CDE])), 'SIN_RUTA');
  assert.equal(code(await osrm(stub({ code: 'InvalidQuery', message: 'x' }, 400).fetch).route([ASUNCION, CDE])), 'RECHAZADO');
  assert.equal(code(await osrm(stub({ code: 'Ok', routes: [], waypoints: [] }).fetch).route([ASUNCION, CDE])), 'RESPUESTA_INVALIDA');
  const { fetch, calls } = stub({});
  assert.equal(code(await osrm(fetch, { maxTracePoints: 2 }).matchTrace!([ASUNCION, CDE, ASUNCION])), 'TRAZA_EXTENSA');
  assert.equal(calls.length, 0);
});

test('entrada inválida, sin red y tiempo agotado', async () => {
  const { fetch, calls } = stub({});
  assert.equal(code(await valhalla(fetch).route([ASUNCION])), 'ENTRADA_INVALIDA');
  assert.equal(code(await osrm(fetch).route([ASUNCION, { lat: NaN, lon: 0 }])), 'ENTRADA_INVALIDA');
  assert.equal(calls.length, 0);
  assert.equal(code(await valhalla(async () => { throw new TypeError('fetch failed'); }).route([ASUNCION, CDE])), 'RED');
  const hung: FetchLike = (_url, { signal }) => new Promise((_ok, no) => {
    // AbortSignal.timeout no mantiene vivo el proceso; el intervalo sí, hasta que se cumple.
    const keep = setInterval(() => {}, 1000);
    signal.addEventListener('abort', () => { clearInterval(keep); no(signal.reason as Error); });
  });
  assert.equal(code(await valhalla(hung, 20).route([ASUNCION, CDE])), 'TIEMPO_AGOTADO');
});
