import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';

/** La clave como la guarda PostgreSQL (SCRAM-SHA-256). Con esto se le cambia la clave a un usuario sin mostrarla ni mandarla. Solo ASCII. */
export function scram(password: string, salt = randomBytes(16), rounds = 4096): string {
  const salted = pbkdf2Sync(password, salt, rounds, 32, 'sha256'), mac = (t: string) => createHmac('sha256', salted).update(t).digest();
  return `SCRAM-SHA-256$${rounds}:${salt.toString('base64')}$${createHash('sha256').update(mac('Client Key')).digest('base64')}:${mac('Server Key').toString('base64')}`;
}
