// Lo ejecuta sync.test.ts: escribe puntos y se mata sin cerrar la base.
import { randomUUID } from 'node:crypto';
import { Store } from '../src/data/store.ts';
import { CTX, Clock, fix, newTrip, nodeDb } from './helpers.ts';

const store = new Store(nodeDb(process.argv[2]), { now: new Clock().now, uuid: randomUUID });
const t = store.startTrip(newTrip());
let n = 0;
for (let i = 0; i < 250; i++) n += store.addPoints(t.id, [fix(i)], CTX);
process.stdout.write(`escritos=${n}\n`, () => process.kill(process.pid, 'SIGKILL'));
