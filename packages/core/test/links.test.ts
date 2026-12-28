import { test } from 'node:test';
import assert from 'node:assert/strict';
import { googleMapsUrl, mapTarget, wazeUrl } from '../src/links.ts';

test('con coordenadas usa el punto exacto; sin ellas, el texto', () => {
  const p = mapTarget(-25.3397, -57.5088, 'Depósito');
  assert.deepEqual(p, { lat: -25.3397, lon: -57.5088 });
  assert.equal(new URL(googleMapsUrl(p!)).searchParams.get('destination'), '-25.339700,-57.508800');
  assert.equal(new URL(wazeUrl(p!)).searchParams.get('ll'), '-25.339700,-57.508800');
  const t = mapTarget(null, null, ' Ñemby & Cía ');
  assert.equal(new URL(googleMapsUrl(t!)).searchParams.get('destination'), 'Ñemby & Cía, Paraguay');
  assert.equal(new URL(wazeUrl(t!)).searchParams.get('q'), 'Ñemby & Cía, Paraguay');
  assert.equal(mapTarget(null, null, '  '), null); assert.equal(mapTarget(NaN, 1, null), null);
});
test('el origen es opcional', () => {
  assert.equal(new URL(googleMapsUrl({ lat: 1, lon: 2 })).searchParams.has('origin'), false);
  assert.equal(new URL(googleMapsUrl({ lat: 1, lon: 2 }, { lat: 3, lon: 4 })).searchParams.get('origin'), '3.000000,4.000000');
});
