// Conecta el servidor con la base: npm run conectar -w @alas/api
// Pide la clave, la prueba, la guarda en .env y, si falta, crea el primer administrador. La clave no se muestra ni sale de esta PC más que hacia la base.
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { prompts } from './ask.ts';
import { checkUrl, databaseUrl } from './db.ts';

const FILE = process.env.ENV_FILE ?? '.env', quit = (t: string): never => { console.error(t); process.exit(1); };
const text = await readFile(FILE, 'utf8').catch(() => quit('Falta services/api/.env.'));
/** Entre comillas, como la lee Node: la primera clase que la clave no use. */
const quote = (v: string) => { const q = ["'", '"', '`'].find((x) => !v.includes(x) && !(x === '"' && v.includes('\\'))); return q ? q + v + q : quit('La clave tiene símbolos que no se pueden guardar. Generá otra en Supabase.'); };
process.loadEnvFile(FILE);
if (process.env.DB_HOME) quit('La base está en esta PC y ya tiene su clave: no hace falta cargarla. Ver docs/BASE-LOCAL.md');
const url = process.env.DATABASE_URL || quit('Falta DATABASE_URL en services/api/.env.');
if (!process.stdin.isTTY) quit('Abrilo en una consola: hay que escribir la clave.');
const { default: pg } = await import('pg');

/** Lo último que se copió en Windows: pegar a ciegas en una consola falla seguido. */
const copied = () => new Promise<string>((done) => execFile('powershell', ['-NoProfile', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Clipboard -Raw'], { windowsHide: true, timeout: 15_000 }, (e, out) => done(e ? '' : out.trim())));
/** Copias que seguro no son la clave. */
function notKey(v: string): string | null {
  if (/^postgres(ql)?:\/\//.test(v)) return 'Eso es la dirección de la base, no la clave.';
  if (/^sb_|^eyJ/.test(v)) return 'Eso es una clave de API, no la de la base.';
  if (/\s/.test(v) || v.length > 128) return 'Lo que está copiado es un texto, no la clave.';
  return v.includes('[YOUR') ? 'Eso es el texto de ejemplo, no la clave.' : null;
}


async function attempt(password: string): Promise<{ admins: number } | { bad: boolean; why: string }> {
  let db: InstanceType<typeof pg.Client> | null = null;
  try {
    const full = databaseUrl({ DATABASE_URL: url, DATABASE_PASSWORD: password })!; checkUrl(full);
    db = new pg.Client({ connectionString: full, connectionTimeoutMillis: 15_000 }); db.on('error', () => {});
    await db.connect();
    // Sin tablas todavía es válido: se crean después.
    const r = await db.query(`select count(*)::int as admins from users where role = 'ADMIN' and active`).catch((e) => { if (e.code === '42P01') return { rows: [{ admins: 0 }] }; throw e; });
    return { admins: r.rows[0].admins };
  } catch (e: any) {
    const bad = e?.code === '28P01' || /password|authentication/i.test(String(e?.message));
    // El detalle técnico puede traer la clave: no se muestra.
    return { bad, why: bad ? 'Supabase no la aceptó. Si la acabás de cambiar, esperá un minuto y apretá Enter de nuevo.' : e?.code === 'ENOENT' ? 'Falta el certificado: services/api/.data/supabase.crt.' : `No se pudo conectar (${e?.code ?? 'sin código'}).` };
  } finally { await db?.end().catch(() => {}); }
}

let admins = -1;
// Si ya quedó guardada y anda, no se vuelve a pedir.
if (process.env.DATABASE_PASSWORD) { const r = await attempt(process.env.DATABASE_PASSWORD); if ('admins' in r) { admins = r.admins; console.log('La base ya está conectada.'); } }
const c = prompts();
if (admins < 0) console.log('1. En Supabase, copiá la clave de la BASE DE DATOS (Reset database password → Generate a password → Copy → Reset password).\n2. Volvé acá y apretá Enter, sin pegar nada: la tomo de lo que copiaste.\n');
for (let i = 0; i < 5 && admins < 0; i++) {
  const typed = (await c.secret('Enter cuando la hayas copiado: ')).trim(), password = typed || (await copied());
  if (!password) { console.log('No hay nada copiado.\n'); continue; }
  const no = notKey(password); if (no) { console.log(`${no}\n`); continue; }
  console.log(`Recibí ${password.length} caracteres${typed ? ' escritos' : ' de lo copiado'}.`);
  const saved = quote(password); process.stdout.write('Probando… ');
  const r = await attempt(password);
  if ('admins' in r) {
    const line = `DATABASE_PASSWORD=${saved}`;
    await writeFile(FILE, /^DATABASE_PASSWORD=.*$/m.test(text) ? text.replace(/^DATABASE_PASSWORD=.*$/m, () => line) : `${text.trimEnd()}\n${line}\n`);
    process.env.DATABASE_PASSWORD = password; admins = r.admins; console.log('Conectado. Clave guardada en esta PC.');
  } else { console.log(`${r.why}\n`); if (!r.bad) break; }
}
c.close();
if (admins < 0) quit('No se guardó nada. Podés generar otra en Supabase: Database → Settings → Reset database password.');
if (admins > 0) console.log('Ya hay un administrador. Todo listo.');
else { console.log('\nAhora tu usuario administrador:'); await import('./create-admin.ts'); }
