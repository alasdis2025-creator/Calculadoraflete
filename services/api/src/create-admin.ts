// Primer administrador: npm run create-admin -w @alas/api     Pregunta los datos; la contraseña no se ve al escribirla.
// Sin consola: ADMIN_USER, ADMIN_NAME y ADMIN_PASSWORD por variables de entorno.
import { mkdir } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { hashPassword } from './auth.ts';
import { databaseUrl, migrate, openPg, openPglite } from './db.ts';

const env = process.env, quit = (t: string): never => { console.error(t); process.exit(1); };
let user = env.ADMIN_USER?.trim() ?? '', name = env.ADMIN_NAME?.trim() ?? '', password = env.ADMIN_PASSWORD ?? '';
if (process.stdin.isTTY && !(user && name && password)) {
  let hide = false;
  const rl = createInterface({ input: process.stdin, terminal: true, output: new Writable({ write(c, _e, done) { if (!hide) process.stdout.write(c); done(); } }) });
  const secret = async (label: string) => { process.stdout.write(label); hide = true; const v = await rl.question(''); hide = false; process.stdout.write('\n'); return v; };
  user ||= (await rl.question('Usuario [admin]: ')).trim() || 'admin'; name ||= (await rl.question('Nombre [Administrador]: ')).trim() || 'Administrador';
  if (!password) { password = await secret('Contraseña (10 o más): '); if (password.length >= 10 && password !== (await secret('Otra vez: '))) quit('No coinciden. No se creó nada.'); }
  rl.close();
}
if (!user || !name || password.length < 10) quit('Faltan datos, o la contraseña tiene menos de 10 caracteres. No se creó nada.');
const url = databaseUrl();
if (!url) await mkdir('.data', { recursive: true });
const db = url ? await openPg(url) : await openPglite(env.DATA_DIR ?? '.data/pg');
await migrate(db);
const r = await db.query(`insert into users(username, full_name, role, password_hash) values ($1,$2,'ADMIN',$3) on conflict (username) do nothing returning id`, [user.toLowerCase(), name, await hashPassword(password)]);
console.log(r.length ? 'Administrador creado.' : 'Ese usuario ya existe; no se cambió nada.');
await db.close();
