import { describe, expect, it } from 'vitest';
import { SOUNDS } from '@alas/core/sounds';
import { pitchOf } from '../src/ui/sound.ts';

describe('sonidos', () => {
  it('son cortos y suaves; el que pide atención es el más fuerte', () => {
    const top = (n: keyof typeof SOUNDS) => Math.max(...SOUNDS[n].map((x) => x[3]!));
    for (const [name, notes] of Object.entries(SOUNDS)) for (const [, at, len, vol] of notes) { expect(at! + len!, name).toBeLessThan(1); expect(vol, name).toBeLessThanOrEqual(0.32); }
    expect(top('tocar')).toBeLessThanOrEqual(0.1); for (const n of Object.keys(SOUNDS) as (keyof typeof SOUNDS)[]) if (n !== 'urgente') expect(top(n)).toBeLessThan(top('urgente'));
  });
  it('cada sección tiene su tono', () => { expect(pitchOf('/')).toBe(1); expect(pitchOf('/viajes/123')).toBe(pitchOf('/viajes')); expect(pitchOf('/otra')).toBe(1); });
});
