// La base de esta PC, a mano.   node src/base.ts prender | copiar | copias | recuperar <archivo> --si
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseEnv } from 'node:util';
import { databaseUrl } from './db.ts';
import { backup, lastCopy, recover, startDb } from './localdb.ts';

const env = parseEnv(await readFile('.env', 'utf8').catch(() => '')), home = env.DB_HOME, url = databaseUrl(env), [what, file, yes] = process.argv.slice(2);
if (!home || !url) { console.error('La base no está en esta PC (falta DB_HOME en services/api/.env).'); process.exit(1); }
const t = { home };
try {
  if (what === 'prender') { if (!(await startDb(t))) throw new Error('La base no prende.'); console.log('La base está prendida.'); }
  else if (what === 'copias') { const l = await lastCopy(join(home, 'copias')); console.log(l ? `Última: ${l.name}, ${(l.bytes / 1e6).toFixed(1)} MB. Están en ${join(home, 'copias')}` : 'Todavía no hay copias.'); }
  else if (what === 'copiar') { if (!(await startDb(t))) throw new Error('La base no prende.'); const r = await backup(t, url, new Date(), env.BACKUP_TO || null); console.log(`Lista: ${basename(r.file)}, ${(r.bytes / 1e6).toFixed(1)} MB${r.outside === 'FALTA' ? '. No se pudo guardar afuera' : ''}`); }
  else if (what === 'recuperar' && file) {
    if (await fetch(`http://127.0.0.1:${env.PORT || 4100}/alive`, { signal: AbortSignal.timeout(3_000) }).then(() => true, () => false)) throw new Error('Primero apagá el servidor desde el panel.');
    if (yes !== '--si') throw new Error(`Se vuelve a lo que había en ${basename(file)}. Lo de ahora queda guardado aparte. Para confirmar, agregá --si`);
    if (!(await startDb(t))) throw new Error('La base no prende.');
    console.log(`Listo. Lo que había quedó aparte, en "${await recover(t, file, url, new Date())}". Ya podés prender el servidor.`);
  } else throw new Error('Uso: node src/base.ts prender | copiar | copias | recuperar <archivo> --si');
} catch (e) { console.error((e as Error).message); process.exitCode = 1; }
