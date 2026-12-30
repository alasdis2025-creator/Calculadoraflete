// Lo que el panel del Escritorio dice de la app y de GitHub.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appState, repoState } from '../src/versions.ts';

test('la app está al día solo si la última publicada no es más vieja', () => {
  const json = JSON.stringify({ expo: { version: '0.2.0', android: { versionCode: 2 } } });
  assert.deepEqual([null, 1, 2, 3].map((n) => appState(json, n)!.state), ['FALTA_PUBLICAR', 'FALTA_PUBLICAR', 'AL_DIA', 'AL_DIA']);
  assert.equal(appState(json, 1)!.local, '0.2.0');
});
test('GitHub está al día sin cambios y con el mismo guardado; si no contesta, no se afirma', () => {
  assert.deepEqual(repoState('', 'abc', 'abc'), { files: 0, state: 'AL_DIA' });
  assert.deepEqual(repoState('', 'abc', 'viejo'), { files: 0, state: 'FALTA_SUBIR' });
  assert.deepEqual(repoState('', 'abc', null), { files: 0, state: 'SIN_RESPUESTA' });
  assert.deepEqual(repoState(' M a.ts\n?? b.ts\n', 'abc', null), { files: 2, state: 'FALTA_SUBIR' });
});
