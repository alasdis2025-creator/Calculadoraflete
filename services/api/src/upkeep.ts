// Reinicios del servidor: programarlos con aviso y contar cuándo estuvo sin funcionar.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createAgent } from './agent.ts';
import type { Probe } from './agent.ts';
import { audit } from './context.ts';
import type { Ctx } from './context.ts';
import { conflict } from './errors.ts';
import type { createPush } from './push.ts';

/** Con este código, el vigilante (keep.ts) entiende que el cierre fue pedido y lo vuelve a levantar enseguida. */
export const RESTART_CODE = 75;
/** Un corte más corto queda en el diario, pero no se avisa: nadie llegó a notarlo. */
const SHORT_MS = 60_000;
export interface UpkeepOptions {
  /** Cierra el proceso para que el vigilante lo levante. Sin vigilante no existe: apagarlo lo dejaría apagado. */
  restart?: (() => void) | undefined;
  /** Desde cuándo no funcionó, si la última vez se cortó sin aviso. */
  downFrom?: Date | null | undefined;
  /** Qué se revisa cada minuto. Sin esto no hay revisión. */
  probe?: Probe | undefined; journal?: string | undefined; freeSpace?: (() => Promise<number>) | undefined;
}
const clock = new Intl.DateTimeFormat('es-PY', { timeZone: 'America/Asuncion', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function upkeepRoutes(app: FastifyInstance, ctx: Ctx, push: ReturnType<typeof createPush>, o: UpkeepOptions) {
  const startedAt = ctx.now(), long = !!o.downFrom && +startedAt - +o.downFrom >= SHORT_MS, ALL = ['ADMIN', 'OPERADOR', 'FINANZAS', 'CONDUCTOR', 'PROVEEDOR'], A = { config: { roles: ['ADMIN'] } };
  let restartAt: Date | null = null, timer: NodeJS.Timeout | null = null, windowsRestart = false;
  const clear = () => { if (timer) clearTimeout(timer); timer = null; restartAt = null; };
  const say = (title: string, body: string, admins = false) => void push.announce({ title, body, tag: 'servidor', url: admins ? '/ajustes/servidor' : '/' }, admins).catch((e) => app.log.error(e, 'aviso del servidor'));
  app.addHook('onClose', async () => clear());
  /** Programa el reinicio y avisa a todos. */
  const plan = (minutes: number) => {
    const at = new Date(+ctx.now() + minutes * 60_000);
    clear(); restartAt = at; timer = setTimeout(o.restart!, minutes * 60_000);
    say(`El servidor se reinicia a las ${clock.format(at)}`, 'Vuelve solo en un momento.');
    return at;
  };
  const agent = o.probe ? createAgent({ probe: o.probe, now: ctx.now, journal: o.journal, freeSpace: o.freeSpace, tell: (t, b) => say(t, b, true),
    restart: async (minutes) => { if (!o.restart) return false; if (!restartAt) { await audit(ctx.db, null, 'PROGRAMAR_REINICIO', 'server', null, null, { reinicio: plan(minutes).toISOString(), automatico: true }); } return true; } }) : null;

  app.get('/server/status', { config: { roles: ALL } }, async (rq) => ({
    now: ctx.now().toISOString(), startedAt: startedAt.toISOString(), restartAt: restartAt?.toISOString() ?? null,
    ...(rq.me.role === 'ADMIN' ? { canRestart: !!o.restart, downFrom: long ? o.downFrom!.toISOString() : null, windowsRestart } : {}),
  }));
  app.post('/server/restart', A, async (rq) => {
    // Los paneles preguntan cada 30 s: con menos de 2 minutos, alguno no se entera.
    const { minutes } = z.object({ minutes: z.int().min(2).max(120) }).parse(rq.body);
    if (!o.restart) throw conflict('SIN_VIGILANTE', 'El servidor no tiene el arranque automático: no volvería solo.');
    const at = plan(minutes);
    await audit(ctx.db, rq.me, 'PROGRAMAR_REINICIO', 'server', null, null, { reinicio: at.toISOString() }, rq.ip);
    void agent?.note('OK', 'Reinicio programado', `Lo pidió ${rq.me.fullName}, para las ${clock.format(at)}`);
    return { restartAt: at.toISOString() };
  });
  app.post('/server/restart/cancel', A, async (rq) => {
    if (!restartAt) return { restartAt: null };
    await audit(ctx.db, rq.me, 'CANCELAR_REINICIO', 'server', null, { reinicio: restartAt.toISOString() }, null, rq.ip);
    clear(); say('Reinicio cancelado', 'El servidor sigue funcionando.');
    void agent?.note('OK', 'Reinicio cancelado', `Lo canceló ${rq.me.fullName}`);
    return { restartAt: null };
  });
  app.get('/server/health', A, async () => (agent ? { available: true, ...(await agent.report()) } : { available: false }));
  return {
    agent,
    /** El vigilante vio que Windows espera un reinicio. */
    setWindowsRestart(on: boolean) { if (on && !windowsRestart) { say('Windows necesita reiniciarse', 'Elegí el momento antes de que lo haga solo.', true); void agent?.note('AVISO', 'Windows necesita reiniciarse', 'Avisó a los administradores'); } windowsRestart = on; },
    /** Al arrancar queda anotado y, si vuelve de un corte, se cuenta a los administradores. */
    started() {
      if (!o.downFrom) { void agent?.note('OK', 'El servidor arrancó'); return; }
      const gap = long ? `Estuvo sin funcionar de ${clock.format(o.downFrom)} a ${clock.format(startedAt)}` : `Volvió en ${Math.max(1, Math.round((+startedAt - +o.downFrom) / 1000))} s`;
      void agent?.note('AVISO', 'El servidor se había cortado', `Se levantó solo. ${gap}`); if (long) say('El servidor volvió a funcionar', `${gap}.`, true);
    },
  };
}
