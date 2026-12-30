import assert from 'node:assert/strict';
import { test } from 'node:test';
import { due, keep, parts } from '../src/localdb.ts';

test('qué copias se guardan: 14 días, después una por semana y una por mes', () => {
  const now = new Date('2026-12-30T21:00:00Z'), names = Array.from({ length: 500 }, (_, i) => `alas-${new Date(+now - i * 86_400_000).toISOString().slice(0, 10)}-2100.dump`), kept = keep([...names, 'otra-cosa.txt', 'alas-2026-12-30-2100.dump.parte'], now);
  assert.deepEqual(kept.slice(0, 14), names.slice(0, 14)); assert.ok(kept.length > 25 && kept.length < 40, String(kept.length));
  const months = new Set(kept.map((n) => n.slice(5, 12))); assert.ok(months.size >= 12); assert.ok(!kept.some((n) => n.includes('.parte') || n.includes('otra')));
  assert.deepEqual(keep(kept, now), kept, 'repetirlo no borra más');
});
test('la última copia no se borra aunque sea vieja; varias del mismo día quedan', () => {
  assert.deepEqual(keep(['alas-2020-01-01-2100.dump'], new Date('2026-12-30')), ['alas-2020-01-01-2100.dump']);
  assert.equal(keep(['alas-2026-12-30-0900.dump', 'alas-2026-12-30-2100.dump'], new Date('2026-12-30T22:00:00Z')).length, 2);
  assert.deepEqual(keep([], new Date()), []);
});
test('la clave sale de la dirección y no va en los argumentos', () => {
  const p = parts('postgres://alas:a%40b%3A1@127.0.0.1:5440/alas'); assert.deepEqual(p, { args: ['-h', '127.0.0.1', '-p', '5440', '-U', 'alas'], password: 'a@b:1', db: 'alas' });
});
test('toca copiar una vez por noche, o al volver si la PC estuvo apagada', () => {
  const at = (s: string) => new Date(s); // hora local
  assert.ok(due(null, at('2026-12-30T10:00'))); assert.ok(!due(at('2026-12-30T09:00'), at('2026-12-30T15:00'))); assert.ok(due(at('2026-12-30T09:00'), at('2026-12-30T20:01')));
  assert.ok(!due(at('2026-12-30T20:01'), at('2026-12-30T23:50'))); assert.ok(!due(at('2026-12-30T20:01'), at('2026-12-31T12:00'))); assert.ok(due(at('2026-12-30T20:01'), at('2027-01-01T08:00')));
  assert.ok(due(at('2027-05-01T08:00'), at('2026-12-30T10:00')), 'reloj que se atrasó');
});
test('un reloj que saltó al futuro no borra las copias buenas ni se toma como última', () => {
  const good = Array.from({ length: 14 }, (_, i) => `alas-2026-12-${String(i + 10).padStart(2, '0')}-2000.dump`), all = [...good, 'alas-2031-05-01-2000.dump'];
  const kept = keep(all, new Date('2031-05-01T21:00:00')); for (const n of good.slice(1)) assert.ok(kept.includes(n), n);
});
