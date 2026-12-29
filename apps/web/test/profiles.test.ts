import { expect, it } from 'vitest';
import { askToSave, dontAsk, freeTone, MAX_PROFILES, readProfiles, removeProfile, saveProfile } from '../src/lib/profiles.ts';

const make = (start: Record<string, string> = {}) => { const m = new Map(Object.entries(start)); return { m, get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => { m.set(k, v); } }; };
it('guarda solo a quién mostrar, el último primero, sin repetir y con un máximo', () => {
  const d = make();
  saveProfile({ username: 'ana', name: 'Ana', tone: 0, password: 'x', token: 'y' } as never, d); saveProfile({ username: 'beto', name: 'Beto', tone: 1 }, d); saveProfile({ username: 'ANA', name: 'Ana P', tone: 2 }, d);
  expect(readProfiles(d)).toEqual([{ username: 'ANA', name: 'Ana P', tone: 2 }, { username: 'beto', name: 'Beto', tone: 1 }]);
  expect([...d.m.values()].join()).not.toMatch(/password|token/);
  for (let i = 0; i < 9; i++) saveProfile({ username: `u${i}`, name: 'U', tone: freeTone(d) }, d);
  expect(readProfiles(d).map((p) => p.username)).toEqual(['u8', 'u7', 'u6', 'u5', 'u4']); expect(readProfiles(d)).toHaveLength(MAX_PROFILES);
  expect(removeProfile('U8', d).map((p) => p.username)).toEqual(['u7', 'u6', 'u5', 'u4']);
});
it('pregunta una vez: no insiste al que ya está ni al que dijo que no, y de ese no guarda el usuario', () => {
  const d = make();
  expect(askToSave('ana', d)).toBe(true); saveProfile({ username: 'ana', name: 'Ana', tone: 0 }, d); expect(askToSave(' Ana ', d)).toBe(false);
  dontAsk('beto', d); expect(askToSave('BETO', d)).toBe(false); expect(askToSave('caro', d)).toBe(true); expect([...d.m.values()].join()).not.toContain('beto');
});
it('con lo guardado dañado, arranca vacío', () => {
  for (const v of ['{', '3', 'null', '[null,1,{"username":5}]']) expect(readProfiles(make({ 'alas-fleet-perfiles': v }))).toEqual([]);
});
