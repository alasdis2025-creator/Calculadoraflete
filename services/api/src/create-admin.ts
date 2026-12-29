// Primer administrador: npm run create-admin -w @alas/api     Pregunta los datos; la contraseña no se ve al escribirla.
// Sin consola: ADMIN_USER, ADMIN_NAME y ADMIN_PASSWORD por variables de entorno.
import { mkdir } from 'node:fs/promises';
import { prompts } from './ask.ts';
import { hashPassword } from './auth.ts';
import { databaseUrl, migrate, openPg, openPglite } from './db.ts';

/** Decisión de ALAS para esta cuenta. Las demás, en Ajustes → Usuarios, piden 10. A los 5 intentos fallidos se bloquea 15 minutos. */
const MIN = 4;
const env = process.env, quit = (t: string): never => { console.error(t); process.exit(1); };
let user = env.ADMIN_USER?.trim() ?? '', name = env.ADMIN_NAME?.trim() ?? '', password = env.ADMIN_PASSWORD ?? '';
if (process.stdin.isTTY && !(user && name && password)) {
  const { ask, secret, close } = prompts();
  user ||= (await ask('Usuario [admin]: ')) || 'admin'; name ||= (await ask('Nombre [Administrador]: ')) || 'Administrador';
  while (!password) {
    const a = await secret(`Contraseña nueva para ${user} (${MIN} o más, no se ve): `);
    if (a.length < MIN) console.log(`Es corta: tiene que tener ${MIN} caracteres o más.`); else if (a !== (await secret('Otra vez: '))) console.log('No coinciden. Probá de nuevo.'); else password = a;
  }
  close();
}
if (!user || !name || password.length < MIN) quit(`Faltan datos, o la contraseña tiene menos de ${MIN} caracteres. No se creó nada.`);
const url = databaseUrl();
if (!url) await mkdir('.data', { recursive: true });
const db = url ? await openPg(url) : await openPglite(env.DATA_DIR ?? '.data/pg');
await migrate(db);
const r = await db.query(`insert into users(username, full_name, role, password_hash) values ($1,$2,'ADMIN',$3) on conflict (username) do nothing returning id`, [user.toLowerCase(), name, await hashPassword(password)]);
console.log(r.length ? 'Administrador creado.' : 'Ese usuario ya existe; no se cambió nada.');
await db.close();
