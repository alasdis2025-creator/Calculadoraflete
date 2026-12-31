/**
 * Ingresar sin servidor. La contraseña no se guarda: queda una huella que no se puede dar vuelta, en el almacén cifrado del
 * teléfono, desde la última vez que esa persona entró con conexión.
 */
export interface Vault { get(k: string): Promise<string | null>; set(k: string, v: string): Promise<void>; del(k: string): Promise<void> }
export interface DoorDeps { vault: Vault; /** null: este teléfono no puede calcularla. */ derive(password: string, saltHex: string): Promise<string | null>; salt(): string; now(): number }
export type Entry<U> = { ok: true; user: U } | { ok: false; why: 'NUNCA' | 'CLAVE' };
interface Kept<U> { salt: string; print: string; at: number; user: U }
const VALID_MS = 30 * 86_400_000;
const clean = (u: string) => u.trim().toLowerCase();
/** El almacén solo acepta letras y números. */
const keyOf = (u: string) => `alas.puerta.${[...clean(u)].map((c) => c.codePointAt(0)!.toString(16)).join('_')}`;
const same = (a: string, b: string) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

export class OfflineDoor<U> {
  private readonly d: DoorDeps;
  constructor(d: DoorDeps) { this.d = d; }
  async enroll(username: string, password: string, user: U): Promise<void> {
    const salt = this.d.salt(), print = await this.d.derive(password, salt);
    if (print) await this.d.vault.set(keyOf(username), JSON.stringify({ salt, print, at: this.d.now(), user } satisfies Kept<U>));
  }
  async enter(username: string, password: string): Promise<Entry<U>> {
    const raw = await this.d.vault.get(keyOf(username)), k = raw ? JSON.parse(raw) as Kept<U> : null, now = this.d.now();
    if (!k || now - k.at > VALID_MS || k.at - now > 86_400_000) return { ok: false, why: 'NUNCA' };
    const print = await this.d.derive(password, k.salt);
    if (!print) return { ok: false, why: 'NUNCA' };
    return same(print, k.print) ? { ok: true, user: k.user } : { ok: false, why: 'CLAVE' };
  }
  /** Cambió algo de la persona: la contraseña sigue siendo la misma. */
  async update(username: string, user: U): Promise<void> { const raw = await this.d.vault.get(keyOf(username)); if (raw) await this.d.vault.set(keyOf(username), JSON.stringify({ ...JSON.parse(raw) as Kept<U>, user })); }
  /** El servidor ya no acepta esa contraseña. */
  async close(username: string): Promise<void> { await this.d.vault.del(keyOf(username)); }
}
