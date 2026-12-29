import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newerApp } from '../src/domain/update.ts';

const release = { versionCode: 3, versionName: '1.2.0', notes: null };
test('ofrece solo una versión posterior a la instalada', () => {
  assert.deepEqual(newerApp({ release }, 2), release);
  assert.equal(newerApp({ release }, 3), null);
  assert.equal(newerApp({ release }, 4), null);
  for (const x of [null, {}, { release: null }, { release: { versionCode: '9' } }, 'hola']) assert.equal(newerApp(x, 1), null);
});
