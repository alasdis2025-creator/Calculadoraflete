import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { VEIL_MAX_MS, afterEntry, cover, entering, uncover } from './entry.ts';

beforeEach(() => { vi.stubGlobal('window', globalThis); vi.useFakeTimers(); });
afterEach(() => { uncover(null); vi.useRealTimers(); vi.unstubAllGlobals(); });

test('sin velo no se espera nada', () => { const f = vi.fn(); afterEntry(f); expect(f).toHaveBeenCalledOnce(); expect(entering()).toBe(false); });
test('el velo se va una sola vez, donde quedó ALAS, y después entra el panel', () => {
  const lift = vi.fn(), f = vi.fn(), left = vi.fn(); cover({ lift, drop: vi.fn() });
  afterEntry(f); afterEntry(left)(); expect(f).not.toHaveBeenCalled();
  uncover({ x: 10, y: 20 }); uncover(null);
  expect(lift).toHaveBeenCalledExactlyOnceWith({ x: 10, y: 20 }); expect(f).toHaveBeenCalledOnce(); expect(left).not.toHaveBeenCalled();
});
test('si el mapa nunca llega, el panel aparece igual', () => { const lift = vi.fn(); cover({ lift, drop: vi.fn() }); vi.advanceTimersByTime(VEIL_MAX_MS); expect(lift).toHaveBeenCalledExactlyOnceWith(null); expect(entering()).toBe(false); });
