import { describe, expect, it, vi } from 'vitest';
import { byDay, mapLink, noticeKey, tell, worthTelling } from '../src/lib/activity.ts';
import { ApiError } from '../src/lib/api.ts';
import { freshFix, quickReplies, tellAuto, weave, type Draft } from '../src/lib/chat.ts';
import { createOutbox } from '../src/lib/outbox.ts';
import type { ActivityRow, AutoMessage, Message } from '../src/lib/types.ts';

const draft = (id: string): Draft => ({ id, providerId: 'p', kind: 'TEXTO', body: id, tripId: null, lat: null, lon: null, sentAt: '2026-12-28T12:00:00Z' });
const memory = () => { const m = new Map<string, string>(); return { m, get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => { m.set(k, v); } }; };
const msg = (d: Draft) => ({ id: d.id }) as Message;
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('envío de mensajes', () => {
  it('sin señal guarda, y al volver manda en orden y con el mismo identificador', async () => {
    let online = false; const got: string[] = [], store = memory();
    const deps = { store, onSent: vi.fn(), send: async (d: Draft) => { if (!online) throw new ApiError(0, 'SIN_RED', ''); got.push(d.id); return msg(d); } };
    const a = createOutbox<Draft, Message>(deps); a.open('u1'); a.add(draft('1')); a.add(draft('2')); await settle();
    expect(a.items().map((d) => d.id)).toEqual(['1', '2']);
    // Se recargó la página: siguen ahí.
    const b = createOutbox<Draft, Message>(deps); b.open('u1'); await settle(); expect(b.items()).toHaveLength(2);
    online = true; await b.flush();
    expect(got).toEqual(['1', '2']); expect(b.items()).toEqual([]); expect(deps.onSent).toHaveBeenCalledTimes(2);
  });
  it('un rechazo no traba a los demás y se puede reintentar o descartar', async () => {
    let bad = true;
    const o = createOutbox<Draft, Message>({ store: memory(), onSent: () => undefined, send: async (d) => { if (d.id === '1' && bad) throw new ApiError(404, 'NO', 'No existe'); return msg(d); } });
    o.open('u1'); o.add(draft('1')); o.add(draft('2')); await settle(); await settle();
    expect(o.items()).toEqual([{ ...draft('1'), error: 'No existe' }]);
    bad = false; o.retry('1'); await settle(); expect(o.items()).toEqual([]);
  });
  it('cada persona manda solo lo suyo', async () => {
    const store = memory(), o = createOutbox<Draft, Message>({ store, onSent: () => undefined, send: async () => { throw new ApiError(0, 'SIN_RED', ''); } });
    o.open('u1'); o.add(draft('1')); await settle(); o.open('u2'); expect(o.items()).toEqual([]); o.open('u1'); expect(o.items()).toHaveLength(1);
  });
  it('una posición vieja no se manda como actual', () => { const f = { at: 1000 } as never; expect(freshFix(f, 60_000)).toBe(f); expect(freshFix(f, 200_000)).toBeNull(); });
});

const now = Date.parse('2026-12-28T15:00:00Z');
const row = (x: Partial<ActivityRow>): ActivityRow => ({ id: 'x', kind: 'INICIO', at: '2026-12-28T14:00:00Z', endedAt: null, tripId: 't', tripCode: null, tripStatus: 'EN_CURSO', truckId: 'k', plate: 'ABC123', providerId: 'p', providerName: 'P', driverName: 'D', detail: null, sub: null, lat: null, lon: null, resolvedAt: null, originName: 'San Lorenzo', destinationName: 'Encarnación', startedAt: '2026-12-28T14:00:00Z', finishedAt: null, distanceM: null, ...x });
describe('actividad', () => {
  it('cuenta cada cosa en una línea', () => {
    expect(tell(row({}), now)).toMatchObject({ title: 'Inició viaje', detail: 'San Lorenzo → Encarnación', live: true });
    expect(tell(row({ kind: 'PARADA' }), now)).toMatchObject({ title: 'Detenido 1 h 00 min', live: true });
    expect(tell(row({ kind: 'PARADA', endedAt: '2026-12-28T14:12:00Z' }), now)).toMatchObject({ title: 'Se detuvo 12 min', live: false });
    expect(tell(row({ kind: 'PARADA', tripStatus: 'FINALIZADO' }), now)).toMatchObject({ title: 'Se detuvo', live: false });
    expect(tell(row({ kind: 'FIN', distanceM: 120_400, finishedAt: '2026-12-28T16:30:00Z' }), now).detail).toBe('120,4 km · 2 h 30 min');
    expect(tell(row({ kind: 'REPORTE', sub: 'ACCIDENTE' }), now)).toMatchObject({ title: 'Accidente', urgent: true });
  });
  it('separa por día en hora de Paraguay', () => {
    expect(byDay([{ at: '2026-12-28T14:00:00Z' }, { at: '2026-12-28T01:00:00Z' }, { at: '2026-12-20T14:00:00Z' }], (r) => r.at, now).map((g) => g.day)).toEqual(['Hoy', 'Ayer', '20/12/2026']);
  });
  it('interrumpe solo por lo importante', () => {
    const stop = { kind: 'PARADA', sub: 'NORMAL' } as const;
    expect([row({}), row({ kind: 'FIN' }), row(stop), row({ ...stop, sub: 'PROLONGADA' }), row({ kind: 'ALERTA' })].map(worthTelling)).toEqual([true, true, false, true, false]);
    // Un camión que deja de transmitir sí interrumpe; si ya se resolvió, no.
    expect([row({ kind: 'ALERTA', sub: 'PERDIDA_GPS' }), row({ kind: 'ALERTA', sub: 'SIN_SINCRONIZAR' }), row({ kind: 'ALERTA', sub: 'PERDIDA_GPS', resolvedAt: '2026-12-28T14:00:00Z' }), row({ kind: 'ALERTA', sub: 'KM_INCONSISTENTE' })].map(worthTelling)).toEqual([true, true, false, false]);
    expect(noticeKey(row(stop))).not.toBe(noticeKey(row({ ...stop, sub: 'PROLONGADA' })));
  });
  it('lleva al punto del aviso, o al camión si sigue en viaje', () => {
    expect(mapLink(row({ lat: -25.3, lon: -57.4 }), 'Avería')).toBe('/?punto=-25.3%2C-57.4%2CAver%C3%ADa+ABC123');
    expect(mapLink(row({}), 'x')).toBe('/?camion=k'); expect(mapLink(row({ tripStatus: 'FINALIZADO' }), 'x')).toBeNull();
  });
});

const auto = (x: Partial<AutoMessage>): AutoMessage => ({ id: 'a', kind: 'INICIO', at: '2026-12-28T12:00:00Z', sub: null, plate: 'ABC123', destination: 'Encarnación', distanceM: null, ...x });
describe('mensajes automáticos', () => {
  it('van en su momento sin desordenar los mensajes', () => {
    const m = [{ id: '1', sentAt: '2026-12-28T12:05:00Z' }, { id: '2', sentAt: '2026-12-28T12:03:00Z' }];
    const got = weave(m, [auto({ id: 'fin', at: '2026-12-28T13:00:00Z' }), auto({ id: 'ini' })]).map((x) => x.m?.id ?? x.auto!.id);
    expect(got).toEqual(['ini', '1', '2', 'fin']);
  });
  it('se entienden solos', () => {
    expect(tellAuto(auto({}))).toEqual({ text: 'ABC123 inició viaje', detail: 'Hacia Encarnación' });
    expect(tellAuto(auto({ kind: 'FIN', distanceM: 120_400 })).detail).toBe('120,4 km');
    expect(tellAuto(auto({ kind: 'RESUELTO', sub: 'AVERIA' })).text).toBe('Avería resuelta');
    expect(tellAuto(auto({ kind: 'RECIBIDO', sub: 'ACCIDENTE' })).text).toContain('911');
  });
  it('las respuestas rápidas siguen el momento y no se repiten', () => {
    expect(quickReplies({ office: true, onTrip: true, last: { mine: false, kind: 'ACCIDENTE', body: '' } })).toContain('¿Están bien?');
    expect(quickReplies({ office: false, onTrip: true, last: { mine: true, kind: 'TEXTO', body: 'Ya llegué' } })).not.toContain('Ya llegué');
  });
});
