import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextNeed } from '../src/domain/ready.ts';
import { UNKNOWN_PHONE } from '../src/domain/recorder.ts';
import type { PhoneState } from '../src/domain/recorder.ts';

const GOOD: PhoneState = { permission: 'SIEMPRE', servicesOn: true, online: true, batteryPct: 80, charging: false, precise: true, notif: true, saver: false };
test('con todo bien, o sin poder leerlo, no molesta', () => {
  assert.equal(nextNeed(GOOD), null); assert.equal(nextNeed(UNKNOWN_PHONE), null);
  assert.equal(nextNeed({ ...GOOD, online: false }), null, 'sin internet se graba igual');
});
test('avisa de a uno: primero lo que impide registrar', () => {
  const all: PhoneState = { ...GOOD, permission: 'NEGADO', servicesOn: false, precise: false, notif: false, saver: true, autostart: false }, seen: string[] = [];
  const steps: Partial<PhoneState>[] = [{ servicesOn: true }, { permission: 'EN_USO' }, { precise: true }, { permission: 'SIEMPRE' }, { notif: true }, { saver: false }, { autostart: true }];
  let p = all;
  for (const s of steps) { const n = nextNeed(p)!; seen.push(`${n.id}:${n.tone}`); p = { ...p, ...s }; }
  assert.deepEqual(seen, ['GPS:bad', 'PERMISO:bad', 'PRECISION:bad', 'SIEMPRE:warn', 'AVISOS:warn', 'BATERIA:warn', 'INICIO:warn']);
  assert.equal(nextNeed(p), null);
});
