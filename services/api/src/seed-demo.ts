// Entorno DEMO, en una base propia (.data/demo). No toca la base real y se niega a correr contra un servidor.
//   node src/seed-demo.ts          crea los datos y deja la API en http://127.0.0.1:4100 con camiones moviéndose
// Los recorridos son inventados sobre ciudades reales: no representan viajes ni proveedores de ALAS.
import { mkdir, rm } from 'node:fs/promises';
import { hashPassword } from './auth.ts';
import { migrate, openPglite } from './db.ts';
import { seedDemo } from './demo.ts';

if (process.env.DATABASE_URL || process.env.NODE_ENV === 'production') { console.error('La demo no se carga en una base real.'); process.exit(1); }
export const DEMO_PASSWORD = 'demo-alas-2026';
/** Corta para probar rápido. Solo existe en la demo, que no sale de esta PC. */
const ADMIN_PASSWORD = '1234';
await rm('.data/demo', { recursive: true, force: true }); await mkdir('.data', { recursive: true });
const db = await openPglite('.data/demo'); await migrate(db);
const { app, push, processDirty, moveDemo } = await seedDemo({ db, password: DEMO_PASSWORD, log: (s) => console.log(s), app: { demoTools: true } });
await db.query('update users set password_hash = $1 where username = $2', [await hashPassword(ADMIN_PASSWORD), 'admin']);
// Las claves de la demo son conocidas: se abre a la red (HOST=0.0.0.0) solo para probar la app en un teléfono.
await app.listen({ port: Number(process.env.PORT ?? 4100), host: process.env.HOST ?? '127.0.0.1' });
console.log(`DEMO lista en http://127.0.0.1:${process.env.PORT ?? 4100} · usuarios admin, gerencia, operador, finanzas, proveedor · clave ${DEMO_PASSWORD} (admin: ${ADMIN_PASSWORD})`);
let busy = false;
const timer = setInterval(async () => {
  if (busy) return; busy = true;
  try { await moveDemo(); await processDirty(); await push.dispatch(); } catch (e) { console.error(e); } finally { busy = false; }
}, 5000);
process.once('SIGINT', async () => { clearInterval(timer); await app.close(); await db.close(); process.exit(0); });
