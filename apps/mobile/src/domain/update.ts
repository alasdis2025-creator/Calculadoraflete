/** Lo que publica el servidor en /app/android. */
export interface LatestApp { versionCode: number; versionName: string; notes: string | null }
/** La versión para ofrecer, si es posterior a la instalada. Una respuesta rara no ofrece nada. */
export function newerApp(body: unknown, installed: number): LatestApp | null {
  const r = (body as { release?: Partial<LatestApp> | null } | null)?.release;
  if (!r || typeof r.versionCode !== 'number' || typeof r.versionName !== 'string' || !(r.versionCode > installed)) return null;
  return { versionCode: r.versionCode, versionName: r.versionName, notes: typeof r.notes === 'string' && r.notes ? r.notes : null };
}
