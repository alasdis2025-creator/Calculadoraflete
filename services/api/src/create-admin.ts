// Primer administrador:  ADMIN_USER=... ADMIN_NAME=... ADMIN_PASSWORD=... node src/create-admin.ts
import { mkdir } from 'node:fs/promises';
import { hashPassword } from './auth.ts';
import { migrate, openPg, openPglite } from './db.ts';
const { DATABASE_URL, ADMIN_USER, ADMIN_NAME, ADMIN_PASSWORD } = process.env;
if (!ADMIN_USER || !ADMIN_NAME || (ADMIN_PASSWORD?.length ?? 0) < 10) { console.error('Definí ADMIN_USER, ADMIN_NAME y ADMIN_PASSWORD (10 caracteres o más).'); process.exit(1); }
if (!DATABASE_URL) await mkdir('.data', { recursive: true });
const db = DATABASE_URL ? await openPg(DATABASE_URL) : await openPglite(process.env.DATA_DIR ?? '.data/pg');
await migrate(db);
const r = await db.query(`insert into users(username, full_name, role, password_hash) values ($1,$2,'ADMIN',$3) on conflict (username) do nothing returning id`, [ADMIN_USER.toLowerCase(), ADMIN_NAME, await hashPassword(ADMIN_PASSWORD!)]);
console.log(r.length ? 'Administrador creado.' : 'Ese usuario ya existe; no se cambió nada.');
await db.close();
