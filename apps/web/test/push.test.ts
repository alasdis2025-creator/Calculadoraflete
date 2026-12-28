import { describe, expect, it } from 'vitest';
import { isIos, support, toBytes } from '../src/lib/push.ts';
describe('notificaciones', () => {
  const ok = { secure: true, push: true, ios: false, standalone: false };
  it('sabe qué se puede en cada equipo', () => {
    expect(support(ok)).toBe('si'); expect(support({ ...ok, secure: false })).toBe('no'); expect(support({ ...ok, push: false })).toBe('no');
    expect(support({ ...ok, ios: true, push: false })).toBe('instalar'); expect(support({ ...ok, ios: true, standalone: true })).toBe('si');
  });
  it('reconoce iPhone y iPad', () => { expect(isIos('Mozilla/5.0 (iPhone; CPU', 5)).toBe(true); expect(isIos('Mozilla/5.0 (Macintosh; Intel', 5)).toBe(true); expect(isIos('Mozilla/5.0 (Macintosh; Intel', 0)).toBe(false); expect(isIos('Mozilla/5.0 (Linux; Android 14', 5)).toBe(false); });
  it('lee la clave del servidor', () => { expect([...toBytes('_-8B')]).toEqual([255, 239, 1]); });
});
