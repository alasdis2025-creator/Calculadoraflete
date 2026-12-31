// Notificaciones push. El mensaje va cifrado: Google, Apple o Mozilla lo entregan sin poder leerlo.
import * as webpush from 'web-push';
import { z } from 'zod';
import { ALLOWED, sha } from './auth.ts';
import type { Me } from './auth.ts';
import { loadSettings } from './context.ts';
import type { Ctx } from './context.ts';
import { daily, dailyLine, dayOf, hourOf } from './daily.ts';
import type { Row } from './db.ts';
import { REPORT } from './messages.ts';

export interface PushNote { title: string; body: string; /** Una nueva con la misma etiqueta reemplaza a la anterior. */ tag: string; url: string; urgent?: boolean }
export interface PushTarget { endpoint: string; p256dh: string; auth: string }
/** Devuelve el código HTTP del servicio de entrega; lanza si no se pudo llegar. */
export type PushSend = (to: PushTarget, body: string, o: { ttl: number; urgent: boolean; keys: Keys }) => Promise<number>;
interface Keys { publicKey: string; privateKey: string }

/** El servidor le escribe a esta dirección: solo valen los servicios de los navegadores, nunca una cualquiera. */
const SERVICES = ['fcm.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];
export function validEndpoint(s: string): boolean {
  if (!URL.canParse(s)) return false;
  const u = new URL(s);
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && SERVICES.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
}
const key = (bytes: number) => z.string().max(200).refine((s) => /^[\w-]+=*$/.test(s) && Buffer.from(s, 'base64url').length === bytes, 'Clave inválida');
export const Endpoint = z.object({ endpoint: z.string().max(1000).refine(validEndpoint, 'Servicio de notificaciones no reconocido') });
export const Subscription = Endpoint.extend({ keys: z.object({ p256dh: key(65), auth: key(16) }), trips: z.boolean().optional() });

const SUBJECT = process.env.VAPID_SUBJECT || 'https://github.com/alasdis2025-creator/Calculadoraflete';
const send: PushSend = async (to, body, { ttl, urgent, keys }) => {
  try {
    const r = await webpush.sendNotification({ endpoint: to.endpoint, keys: { p256dh: to.p256dh, auth: to.auth } }, body, { TTL: ttl, urgency: urgent ? 'high' : 'normal', timeout: 10_000, vapidDetails: { subject: SUBJECT, ...keys } });
    return r.statusCode;
  } catch (e) {
    if (e instanceof webpush.WebPushError) return e.statusCode;
    throw e;
  }
};

const cut = (s: string, n = 180) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const words = (...x: (string | null | undefined | false)[]) => x.filter(Boolean).join(' · ');
const link = (p: Record<string, string | null | undefined>) => `/?${new URLSearchParams(Object.entries(p).filter((x): x is [string, string] => !!x[1]))}`;
const clock = new Intl.DateTimeFormat('es-PY', { timeZone: 'America/Asuncion', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** Con cuánto tiempo se avisa que se acerca una salida. */
const SOON_MIN = 30;
interface Event { key: string; at: Date; note: PushNote; /** null = la oficina. */ providerId: string | null; trip: boolean }

export function createPush(ctx: Ctx, opts: { send?: PushSend | undefined; onError?: (e: unknown) => void; retryMs?: number } = {}) {
  const deliver = opts.send ?? send, fail = opts.onError ?? (() => undefined), db = ctx.db;
  let keys: Promise<Keys> | null = null;
  /** Si cambian, los teléfonos ya suscriptos dejan de recibir: por eso quedan en la base. */
  const loadKeys = () => (keys ??= (async () => {
    const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = process.env;
    if (publicKey && privateKey) return { publicKey, privateKey };
    await db.query(`insert into app_keys(name, value) values ('vapid', $1::jsonb) on conflict (name) do nothing`, [JSON.stringify(webpush.generateVAPIDKeys())]);
    return (await db.query(`select value from app_keys where name = 'vapid'`))[0]!.value as Keys;
  })().catch((e) => { keys = null; throw e; }));

  async function push(to: Row, note: PushNote) {
    const o = { ttl: note.urgent ? 86_400 : 6 * 3600, urgent: !!note.urgent, keys: await loadKeys() }, body = JSON.stringify(note);
    for (let i = 0; i < 3; i++) {
      if (i) await new Promise((r) => setTimeout(r, (opts.retryMs ?? 2_000) * i));
      try {
        const status = await deliver(to as unknown as PushTarget, body, o);
        // El navegador quitó el permiso o se desinstaló: esa dirección no vuelve.
        if (status === 404 || status === 410) { await db.query('delete from push_subscriptions where endpoint = $1', [to.endpoint]); return; }
        if (status < 300) return;
        if (status < 500 && status !== 429) throw new Error(`La notificación fue rechazada (${status})`);
      } catch (e) { if (i === 2 || (e as Error).message?.includes('rechazada')) { fail(e); return; } }
    }
    fail(new Error('No se pudo entregar una notificación'));
  }

  /** Hasta qué día ya se armó el resumen. Repetirlo no molesta a nadie, pero son cuentas de más; lo que evita el aviso doble es `push_log`. */
  let told = '';
  async function evening(now: Date, subs: Row[]): Promise<Event[]> {
    const day = dayOf(now), hour = (await loadSettings(db)).alerts.dailyHour;
    // Si a esa hora el servidor estaba apagado, sale cuando vuelve, el mismo día.
    if (told === day || hour === null || hourOf(now) < hour) return [];
    const at = new Date(now), out: Event[] = [];
    for (const providerId of new Set(subs.map((s) => s.provider_id as string | null))) {
      const d = await daily(ctx, { providerId: providerId ?? undefined, prices: false, alerts: !providerId }), body = dailyLine(d);
      if (body) out.push({ key: `d:${day}:${providerId ?? ''}`, at, trip: false, providerId, note: { title: 'Resumen de hoy', body, tag: 'resumen', url: `/reportes?dia=${day}` } });
    }
    told = day;
    return out;
  }
  async function events(now: Date): Promise<Event[]> {
    const recent = new Date(+now - 30 * 60_000), out: Event[] = [];
    for (const m of await db.query(`select m.id, m.provider_id, m.from_office, m.kind, m.body, m.lat, m.lon, m.created_at, coalesce(nullif(k.model, ''), k.plate) as plate, p.legal_name as provider_name, d.full_name as driver_name
        from messages m join providers p on p.id = m.provider_id left join trucks k on k.id = m.truck_id left join drivers d on d.id = m.driver_id where m.created_at > $1 order by m.seq`, [recent])) {
      const report = m.kind === 'TEXTO' ? null : REPORT[m.kind as keyof typeof REPORT], who = words(m.plate, m.provider_name);
      out.push({ key: `m:${m.id}`, at: m.created_at, trip: false, providerId: m.from_office ? m.provider_id : null, note: {
        title: m.from_office ? 'Administración' : report ? `${report} · ${m.plate ?? m.provider_name}` : m.provider_name, body: cut(m.body || who), tag: report ? `m:${m.id}` : `chat:${m.provider_id}`, urgent: m.kind === 'ACCIDENTE',
        url: link({ chat: m.provider_id, punto: report && m.lat !== null ? `${m.lat},${m.lon},${words(report, m.plate).replaceAll(',', ' ')}` : null }) } });
    }
    // Lo que saca un proveedor lo sabe la oficina; sin importes, que el Supervisor no ve.
    for (const r of await db.query(`select x.key, x.at, x.what, r.code, r.trips, r.date_from::text, r.date_to::text, p.legal_name as provider_name, u.full_name from (
        select 'rp:' || id as key, id as report_id, created_at as at, created_by as user_id, case when repeated > 0 then 'Volvió a sacar un reporte' else 'Sacó un reporte' end as what from trip_reports where not by_office and created_at > $1
        union all select 'rd:' || id, report_id, at, user_id, 'Volvió a descargar un reporte' from trip_report_downloads where not by_office and at > $1) x
      join trip_reports r on r.id = x.report_id join users u on u.id = x.user_id left join providers p on p.id = r.provider_id order by x.at`, [recent])) {
      const day = (d: string) => d.split('-').reverse().slice(0, 2).join('/');
      out.push({ key: r.key, at: r.at, trip: false, providerId: null, note: { title: words(r.provider_name, r.what), body: cut(words(r.code, `${r.trips} ${r.trips === 1 ? 'viaje' : 'viajes'}`, r.date_from === r.date_to ? day(r.date_from) : `${day(r.date_from)} al ${day(r.date_to)}`, r.full_name)), tag: `reporte:${r.code}`, url: '/reportes?ver=hechos' } });
    }
    const rows = await db.query(`with e as (
        select 'i:' || id as key, 'INICIO' as kind, started_at as at, id as trip_id, null::text as place from trips where not demo and started_at > $1 and status <> 'ANULADO'
        union all select 'f:' || id, 'FIN', finished_at, id, null from trips where not demo and finished_at > $1 and status <> 'ANULADO'
        union all select 's:' || s.id || case when s.kind = 'EN_DESTINO' then ':d' else '' end, case when s.kind = 'EN_DESTINO' then 'LLEGADA' else 'PARADA' end, s.started_at + s.duration_s * interval '1 second', s.trip_id, pl.name
          from stops s join trips t on t.id = s.trip_id left join places pl on pl.id = s.place_id where not t.demo and s.ended_at is null and t.status = 'EN_CURSO' and s.kind in ('EN_DESTINO','PROLONGADA','POSIBLE_INCIDENCIA') and s.started_at > $2
      ) select e.key, e.kind, e.at, e.place, t.id as trip_id, t.truck_id, t.started_at, t.finished_at, coalesce(t.recognized_m, t.gps_m)::float8 as distance_m, coalesce(nullif(k.model, ''), k.plate) as plate, d.full_name as driver_name, coalesce(pd.name, t.destination_text) as destination
        from e join trips t on t.id = e.trip_id join trucks k on k.id = t.truck_id left join drivers d on d.id = t.driver_id left join places pd on pd.id = t.destination_place_id order by e.at`, [recent, new Date(+now - 6 * 3600_000)]);
    for (const e of rows) {
      const text = { INICIO: ['Inició viaje', e.destination && `Hacia ${e.destination}`], FIN: ['Finalizó viaje', e.distance_m !== null && `${(e.distance_m / 1000).toLocaleString('es-PY', { maximumFractionDigits: 1 })} km`], LLEGADA: ['Llegó a destino', e.place ?? e.destination], PARADA: ['Parada larga', e.place] }[e.kind as string]!;
      out.push({ key: e.key, at: e.at, trip: true, providerId: null, note: { title: `${e.plate} · ${text[0]}`, body: cut(words(text[1], e.driver_name)), tag: `viaje:${e.trip_id}`, url: e.kind === 'FIN' ? `/viajes/${e.trip_id}` : link({ camion: e.truck_id }) } });
    }
    // Un camión que dejó de transmitir: a la oficina y al proveedor, que tiene el teléfono a mano.
    for (const a of await db.query(`select a.id, a.kind, a.detail, a.created_at, t.id as trip_id, t.truck_id, t.provider_id, coalesce(nullif(k.model, ''), k.plate) as plate, d.full_name as driver_name from alerts a join trips t on t.id = a.trip_id join trucks k on k.id = t.truck_id left join drivers d on d.id = t.driver_id
        where a.kind in ('PERDIDA_GPS','SIN_SINCRONIZAR') and a.created_at > $1 and a.resolved_at is null and t.status = 'EN_CURSO'`, [recent]))
      for (const [key, providerId] of [['a', null], ['ap', a.provider_id]] as const) out.push({ key: `${key}:${a.id}`, at: a.created_at, trip: true, providerId, note: { title: `${a.plate} · ${a.kind === 'PERDIDA_GPS' ? 'Sin GPS' : 'Sin transmitir'}`, body: cut(words(a.detail, a.driver_name)), tag: `viaje:${a.trip_id}`, url: link({ camion: a.truck_id }), urgent: true } });
    for (const t of await db.query(`select t.id, t.truck_id, t.provider_id, t.scheduled_for, t.created_at, coalesce(nullif(k.model, ''), k.plate) as plate, d.full_name as driver_name from trips t join trucks k on k.id = t.truck_id join drivers d on d.id = t.driver_id
        where t.status = 'PROGRAMADO' and t.scheduled_for > t.created_at and (t.created_at > $1 or t.scheduled_for between $1 and $2)`, [recent, new Date(+now + SOON_MIN * 60_000)])) {
      const soon = new Date(+t.scheduled_for - SOON_MIN * 60_000), when = clock.format(t.scheduled_for).replace(',', ''), go = link({ camion: t.truck_id, iniciar: '1' });
      const say = (key: string, at: Date, title: string, body: string, providerId: string | null, urgent = false) => { if (at <= now && at > recent) out.push({ key: `${key}:${t.id}`, at, trip: true, providerId, note: { title: `${t.plate} · ${title}`, body: cut(body), tag: `viaje:${t.id}`, url: go, urgent } }); };
      say('p', t.created_at, 'Viaje programado', words(`Sale ${when}`, t.driver_name), t.provider_id);
      // Programado sobre la hora: el primer aviso ya lo dice.
      if (+soon - +t.created_at > 5 * 60_000) say('r', soon, `Sale en ${SOON_MIN} min`, words(when, t.driver_name), t.provider_id);
      say('h', t.scheduled_for, 'Hora de salir', words('Tocá para iniciar', t.driver_name), t.provider_id, true);
      say('o', t.scheduled_for, 'Hora de salir', words('Todavía no inició', t.driver_name), null);
    }
    return out.sort((a, b) => +a.at - +b.at);
  }

  const listeners = () => db.query(`select s.*, u.provider_id, u.role from push_subscriptions s join users u on u.id = s.user_id join sessions x on x.token_hash = s.session_hash where x.revoked_at is null and ${ALLOWED} and u.role in ('ADMIN','OPERADOR','PROVEEDOR')`);

  let running: Promise<void> | null = null, again = false;
  async function round() {
    const now = ctx.now(), subs = await listeners();
    if (!subs.length) return;
    const all = [...await events(now), ...await evening(now, subs)];
    if (!all.length) return;
    const claimed = new Set((await db.query('insert into push_log(key, at) select k, $2 from unnest($1::text[]) k on conflict (key) do nothing returning key', [all.map((e) => e.key), now])).map((r) => r.key as string));
    await Promise.all(all.filter((e) => claimed.has(e.key)).flatMap((e) => subs.filter((s) => s.provider_id === e.providerId && (s.trips || !e.trip) && +s.created_at < +e.at + 1).map((s) => push(s, e.note))));
  }
  return {
    /** Un aviso del sistema, ahora, a todos o solo a los administradores. */
    announce: async (note: PushNote, admins = false) => { await Promise.all((await listeners()).filter((s) => !admins || s.role === 'ADMIN').map((s) => push(s, note))); },
    publicKey: async () => (await loadKeys()).publicKey,
    /** Manda lo que falte. Si ya hay una vuelta en marcha, hace otra al terminar. */
    async dispatch(): Promise<void> {
      if (running) { again = true; return running; }
      running = (async () => { try { do { again = false; await round(); } while (again); } finally { running = null; } })();
      return running;
    },
    async subscribe(me: Me, header: string, b: z.infer<typeof Subscription>) {
      const hash = sha(header.slice(7));
      const [had] = await db.query('select user_id from push_subscriptions where endpoint = $1', [b.endpoint]);
      const [s] = await db.query(`insert into push_subscriptions(endpoint, p256dh, auth, user_id, session_hash, trips, created_at) values ($1,$2,$3,$4,$5,coalesce($6, true),$7)
        on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, session_hash = excluded.session_hash, trips = coalesce($6, case when push_subscriptions.user_id = excluded.user_id then push_subscriptions.trips else true end),
          created_at = case when push_subscriptions.user_id = excluded.user_id then push_subscriptions.created_at else excluded.created_at end, user_id = excluded.user_id returning *`, [b.endpoint, b.keys.p256dh, b.keys.auth, me.id, hash, b.trips ?? null, ctx.now()]);
      // La primera confirma en el propio teléfono que anda.
      if (had?.user_id !== me.id) void push(s!, { title: 'Notificaciones activadas', body: 'Te avisamos por acá.', tag: 'activadas', url: '/' });
      return { trips: s!.trips as boolean };
    },
    unsubscribe: async (me: Me, endpoint: string) => { await db.query('delete from push_subscriptions where endpoint = $1 and user_id = $2', [endpoint, me.id]); return { ok: true }; },
    clean: async () => { await db.query('delete from push_log where at < $1', [new Date(+ctx.now() - 2 * 86_400_000)]); },
  };
}
