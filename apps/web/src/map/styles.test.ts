import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import type { StyleSpecification } from 'maplibre-gl';
import { describe, expect, it } from 'vitest';
import { overlayLayers, overlaySources } from './overlay.ts';
import { BUILDINGS_3D, MAP_STYLES, fleetStyle, plainStyle, resolveStyle } from './styles.ts';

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
    expect(Object.keys(s.sources)).toEqual(['planeta', 'alas-exterior']);
    expect(s.center).toBeUndefined();
    expect(s.sprite).toBeUndefined();
    expect(s.layers.some((l) => 'source-layer' in l && l['source-layer'] === 'poi')).toBe(false);
  });

  it('un estilo sin teselas vectoriales es un error, no un mapa vacío', () => {
    expect(() => fleetStyle({ ...base, sources: {} }, 'estandar', false)).toThrow(/vectorial/);
  });

  it('los nombres van arriba del velo exterior, y navegación agrega detalle vial', () => {
    const ids = (id: (typeof IDS)[number]) => fleetStyle(base, id, false).layers.map((l) => l.id);
    expect(ids('estandar').indexOf('alas-exterior')).toBeLessThan(ids('estandar').indexOf('alas-lugar-osm-ciudad'));
    expect(ids('estandar')).not.toContain('alas-ruta-huellas');
    expect(ids('navegacion')).toContain('alas-ruta-huellas');
  });

  it('los edificios en volumen dependen de la vista 3D', () => {
    const visibility = (on: boolean) => fleetStyle(base, 'estandar', on).layers.find((l) => l.id === BUILDINGS_3D)?.layout?.visibility;
    expect([visibility(true), visibility(false)]).toEqual(['visible', 'none']);
  });

  it('satelital no se ofrece, dice por qué y cae en la vista estándar', () => {
    const satelital = MAP_STYLES.find((s) => s.id === 'satelital')!;
    expect(satelital.available).toBe(false);
    expect(resolveStyle('satelital')).toEqual({ id: 'estandar', notice: satelital.reason });
  });
});
