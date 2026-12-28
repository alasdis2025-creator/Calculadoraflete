import { openDatabaseSync } from 'expo-sqlite';
import { prepare } from '../data/db.ts';
import type { Db, SqlValue } from '../data/db.ts';
import { AppError } from '../data/store.ts';
import { dbCredentials } from './secure.ts';

/** Base cifrada con SQLCipher. La clave vive en el almacén seguro del sistema, nunca en la base ni en el código. */
export async function openDb(): Promise<Db> {
  const { key, name } = await dbCredentials();
  const d = openDatabaseSync(name, { useNewConnection: true });
  try {
    // Sin SQLCipher compilado, `PRAGMA key` no falla: no hace nada y la base quedaría en claro.
    if (!d.getFirstSync('PRAGMA cipher_version')) throw new AppError('SIN_CIFRADO', 'App sin cifrado. Avisá a la oficina.');
    d.execSync(`PRAGMA key = "x'${key}'"`);
    try { d.getFirstSync('SELECT count(*) FROM sqlite_master'); } catch (e) {
      if (/not a database|code 26/i.test(String(e))) throw new AppError('BASE_ILEGIBLE', 'No se pueden leer tus viajes guardados.');
      throw e;
    }
    const db: Db = {
      exec: (sql) => d.execSync(sql),
      run: (sql, ...p: SqlValue[]) => d.runSync(sql, p).changes,
      all: <T>(sql: string, ...p: SqlValue[]) => d.getAllSync<T>(sql, p),
      close: () => d.closeSync(),
    };
    prepare(db);
    return db;
  } catch (e) {
    try { d.closeSync(); } catch { /* ya cerrada */ }
    throw e;
  }
}
