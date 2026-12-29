import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import type { StyleSpecification } from 'maplibre-gl';
import { describe, expect, it } from 'vitest';
import { overlayLayers, overlaySources } from './overlay.ts';
import { PLACE_CLASSES, describePlace } from './place-icons.ts';
import { BUILDINGS_3D, MAP_STYLES, fleetStyle, plainStyle, resolveStyle, setSatellite } from './styles.ts';

/** Lo que se aprovecha de un estilo publicado: la fuente vectorial y las letras. */
const base: StyleSpecification = {
  version: 8, center: [0, 0], zoom: 1,
  glyphs: 'https://ejemplo.test/fonts/{fontstack}/{range}.pbf',
  sources: { sombra: { type: 'raster', tiles: ['https://ejemplo.test/{z}/{x}/{y}.png'] }, planeta: { type: 'vector', url: 'https://ejemplo.test/planet' } },
  layers: [{ id: 'poi', type: 'symbol', source: 'planeta', 'source-layer': 'poi' }],
};
const IDS = ['estandar', 'oscuro', 'navegacion'] as const;

describe('estilos', () => {
  it('cada vista, con las capas de la flota encima, es un estilo válido', () => {
    for (const s of [...IDS.map((id) => fleetStyle(base, id, true)), ...IDS.map(plainStyle)]) {
      const full = { ...s, sources: { ...s.sources, ...overlaySources() }, layers: [...s.layers, ...overlayLayers()] };
      // Sin mapa base no hay `glyphs`: MapLibre 6 dibuja el texto con fuentes locales, pero el validador lo exige.
      expect(validateStyleMin({ ...full, glyphs: base.glyphs! })).toEqual([]);
      expect(new Set(full.layers.map((l) => l.id)).size).toBe(full.layers.length);
    }
  });

  it('usa las teselas configuradas y ninguna capa, cámara ni imagen ajena', () => {
    const s = fleetStyle(base, 'estandar', false);
    expect(Object.keys(s.sources)).toEqual(['planeta', 'alas-detalle', 'alas-exterior']);
    expect(s.center).toBeUndefined();
    expect(s.sprite).toBeUndefined();
    // Solo las propias.
    expect(s.layers.every((l) => l.id === 'fondo' || l.id.startsWith('alas-'))).toBe(true);
  });

  it('un estilo sin teselas vectoriales es un error, no un mapa vacío', () => {
    expect(() => fleetStyle({ ...base, sources: {} }, 'estandar', false)).toThrow(/vectorial/);
  });

  it('los nombres van arriba del velo exterior, y navegación muestra antes el detalle vial', () => {
    const ids = (id: (typeof IDS)[number]) => fleetStyle(base, id, false).layers.map((l) => l.id);
    expect(ids('estandar').indexOf('alas-exterior')).toBeLessThan(ids('estandar').indexOf('alas-lugar-osm-ciudad'));
    const tracks = (id: (typeof IDS)[number]) => fleetStyle(base, id, false).layers.find((l) => l.id === 'alas-ruta-huellas')!.minzoom!;
    expect(tracks('navegacion')).toBeLessThan(tracks('estandar'));
  });

  it('los edificios en volumen dependen de la vista 3D', () => {
    const visibility = (on: boolean) => fleetStyle(base, 'estandar', on).layers.find((l) => l.id === BUILDINGS_3D)?.layout?.visibility;
    expect([visibility(true), visibility(false)]).toEqual(['visible', 'none']);
  });

  it('el detalle aparece de cerca: de lejos el mapa queda limpio', () => {
    const from = Object.fromEntries(fleetStyle(base, 'estandar', false).layers.map((l) => [l.id, l.minzoom ?? 0]));
    for (const id of ['alas-numero', 'alas-sentido', 'alas-referencias', 'alas-calle-nombre', 'alas-puente', 'alas-ruta-tierra', 'alas-arbolado']) expect(from[id], id).toBeGreaterThanOrEqual(13);
  });

  it('cada referencia tiene un solo ícono, y su ficha dice qué es', () => {
    const all = Object.values(PLACE_CLASSES).flat();
    expect(new Set(all).size).toBe(all.length);
    expect(describePlace('fuel')).toEqual({ kind: 'COMBUSTIBLE', detail: '' });
    expect(describePlace('police')).toEqual({ kind: 'POLICIA', detail: '' });
    expect(describePlace('bank')).toEqual({ kind: 'OTRO', detail: 'Banco' });
    for (const c of all) { const p = describePlace(c); expect(p.kind !== 'OTRO' || p.detail !== '', c).toBe(true); }
  });

  it('satelital no se ofrece, dice por qué y cae en la vista estándar', () => {
    const satelital = MAP_STYLES.find((s) => s.id === 'satelital')!;
    expect(satelital.available).toBe(false);
    expect(resolveStyle('satelital')).toEqual({ id: 'estandar', notice: satelital.reason });
  });

  it('con la clave cargada, satelital muestra la foto y deja las rutas y los nombres encima', () => {
    const photo = { tiles: 'https://fotos.example/{z}/{y}/{x}', maxzoom: 19, attribution: 'Fotos' };
    try {
      expect(setSatellite(photo)).toBe(true); expect(setSatellite({ ...photo })).toBe(false);
      expect(resolveStyle('satelital')).toEqual({ id: 'satelital', notice: null });
      const s = fleetStyle(base, 'satelital', true), ids = s.layers.map((l) => l.id);
      expect(validateStyleMin(s)).toEqual([]);
      expect(ids.slice(0, 2)).toEqual(['fondo', 'alas-foto']);
      expect(s.sources['alas-satelite']).toMatchObject({ tiles: [photo.tiles], attribution: 'Fotos' });
      for (const id of ['alas-agua', 'alas-edificios-3d', 'alas-casas-3d', 'alas-vegetacion']) expect(ids).not.toContain(id);
      for (const id of ['alas-ruta-nacionales', 'alas-calle-nombre', 'alas-lugar-osm-ciudad', 'alas-negocios', 'alas-frontera']) expect(ids).toContain(id);
    } finally { setSatellite(null); }
    expect(resolveStyle('satelital').id).toBe('estandar');
  });
});
