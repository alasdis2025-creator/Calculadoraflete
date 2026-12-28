import { describe, expect, it, vi } from 'vitest';
import { lastContactOf, mergeLive } from '../src/lib/live.ts';
import { backoffMs, createSseParser, keepStream, type SseEvent } from '../src/lib/sse.ts';
import type { LiveTruck } from '../src/lib/types.ts';

const parse = (...chunks: string[]) => { const out: SseEvent[] = []; const feed = createSseParser((e) => out.push(e)); chunks.forEach(feed); return out; };
describe('canal en vivo', () => {
  it('arma eventos aunque lleguen cortados en cualquier lado', () => {
    const text = ': conectado\n\nevent: truck\ndata: {"a":1}\n\ndata: x\ndata: y\n\n', want = [{ event: 'truck', data: '{"a":1}' }, { event: 'message', data: 'x\ny' }];
    expect(parse(text)).toEqual(want);
    expect(parse(...text)).toEqual(want);
    expect(parse(...text.replaceAll('\n', '\r\n'))).toEqual(want);
  });
  it('no entrega un evento sin terminar', () => { expect(parse('event: truck\ndata: {"a"')).toEqual([]); });
  it('espera cada vez más, con tope', () => { expect(backoffMs(0, 1)).toBe(1000); expect(backoffMs(3, 1)).toBe(8000); expect(backoffMs(50, 1)).toBe(30_000); expect(backoffMs(0, 0)).toBe(500); });
  it('reconecta cuando se corta y para si la sesión venció', async () => {
    vi.useFakeTimers();
    try {
      const states: boolean[] = [], events: SseEvent[] = [], fatal = new Error('401');
      let n = 0;
      keepStream({ open: async () => { if (++n === 2) throw new Error('red'); if (n === 4) throw fatal; return new Response(`event: truck\ndata: ${n}\n\n`); }, onEvent: (e) => events.push(e), onState: (s) => states.push(s), isFatal: (e) => e === fatal, rand: () => 1 });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(n).toBe(4); expect(events.map((e) => e.data)).toEqual(['1', '3']); expect(states.at(-1)).toBe(false);
    } finally { vi.useRealTimers(); }
  });
  it('da por muerta una conexión en silencio', async () => {
    vi.useFakeTimers();
    try {
      let n = 0;
      const stop = keepStream({ open: async (signal) => { n++; return new Response(new ReadableStream({ start(c) { signal.addEventListener('abort', () => c.error(signal.reason)); } })); }, onEvent: () => {}, onState: () => {}, isFatal: () => false, silenceMs: 1000, rand: () => 1 });
      await vi.advanceTimersByTimeAsync(900); expect(n).toBe(1);
      await vi.advanceTimersByTimeAsync(1500); expect(n).toBe(2);
      stop();
      await vi.advanceTimersByTimeAsync(60_000); expect(n).toBe(2);
    } finally { vi.useRealTimers(); }
  });
});
describe('camiones en vivo', () => {
  const t = (truckId: string, lastContact: string | null, speedMps = 0) => ({ truckId, lastContact, speedMps }) as LiveTruck;
  it('aplica lo nuevo, descarta lo viejo y agrega lo que falta', () => {
    const old = [t('a', '2026-12-28T12:00:00Z', 1), t('b', '2026-12-28T12:00:00Z', 1), t('c', null, 1)];
    const out = mergeLive(old, new Map([t('a', '2026-12-28T12:01:00Z', 2), t('b', '2026-12-28T11:00:00Z', 2), t('c', '2026-12-28T11:00:00Z', 2), t('d', null, 2)].map((x) => [x.truckId, x])));
    expect(out.map((x) => x.speedMps)).toEqual([2, 1, 2, 2]);
  });
  it('el último dato es el contacto más reciente', () => { expect(lastContactOf([t('a', null), t('b', '2026-12-28T12:00:00Z'), t('c', '2026-12-28T11:00:00Z')])).toBe('2026-12-28T12:00:00Z'); expect(lastContactOf([t('a', null)])).toBeNull(); });
});
