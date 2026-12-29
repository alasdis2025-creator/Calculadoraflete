// Preguntas en la consola. Lo secreto no se ve al escribirlo ni al pegarlo.
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

export function prompts() {
  let hide = false;
  const rl = createInterface({ input: process.stdin, terminal: true, output: new Writable({ write(c, _e, done) { if (!hide) process.stdout.write(c); done(); } }) });
  return {
    ask: async (label: string) => (await rl.question(label)).trim(),
    secret: async (label: string) => { process.stdout.write(label); hide = true; const v = await rl.question(''); hide = false; process.stdout.write('\n'); return v; },
    close: () => rl.close(),
  };
}
