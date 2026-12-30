import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';

/** Lo que el panel del Escritorio dice de la app y de GitHub. Solo mira: publicar y subir lo hace una persona. */
export interface Versions { app: { local: string; state: 'AL_DIA' | 'FALTA_PUBLICAR' } | null; repo: { state: 'AL_DIA' | 'FALTA_SUBIR' | 'SIN_RESPUESTA'; files: number } | null }

/** `published`: el número de la última versión que se puede descargar; null si no hay ninguna. */
export function appState(json: string, published: number | null): Versions['app'] {
  const { version, android } = (JSON.parse(json) as { expo: { version: string; android?: { versionCode?: number } } }).expo;
  return { local: version, state: published !== null && published >= (android?.versionCode ?? 1) ? 'AL_DIA' : 'FALTA_PUBLICAR' };
}
/** `remote`: el último guardado que tiene GitHub; null si no contestó. Con archivos cambiados no hace falta preguntarle. */
export function repoState(status: string, head: string, remote: string | null): NonNullable<Versions['repo']> {
  const files = status.split('\n').filter((l) => l.trim()).length;
  return { files, state: files ? 'FALTA_SUBIR' : remote === null ? 'SIN_RESPUESTA' : remote === head ? 'AL_DIA' : 'FALTA_SUBIR' };
}

/** Sin nadie delante: si GitHub pide la clave, no se abre ninguna ventana. */
const git = (root: string, ...args: string[]) => new Promise<string>((ok, no) => execFile('git', ['--no-optional-locks', '-C', root, ...args], { windowsHide: true, timeout: 20_000, maxBuffer: 8 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } }, (e, out) => (e ? no(e) : ok(out))));
export async function look(root: string, repo: string | null, published: number | null | undefined): Promise<Versions> {
  const app = published === undefined ? null : await readFile(`${root}/apps/mobile/app.json`, 'utf8').then((t) => appState(t, published)).catch(() => null);
  if (!repo) return { app, repo: null };
  try {
    const [status, head] = await Promise.all([git(root, 'status', '--porcelain', '-uall'), git(root, 'rev-parse', 'HEAD')]);
    const remote = status.trim() ? null : await git(root, 'ls-remote', repo, 'refs/heads/main').then((t) => t.split('\t')[0] || null, () => null);
    return { app, repo: repoState(status, head.trim(), remote) };
  } catch { return { app, repo: null }; }
}
