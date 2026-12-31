// Reportes: viajes terminados con sus km y su precio, y las hojas en PDF para imprimir.
import { readFileSync } from 'node:fs';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import { computeLine, formatMinor } from '@alas/core/settlement';
import type { Currency } from '@alas/core/types';
import type { Me } from './auth.ts';
import { loadSettings } from './context.ts';
import type { Ctx } from './context.ts';
import { date, page } from './crud.ts';
import { toApi } from './db.ts';
import type { Q, Row } from './db.ts';
import { ApiError, bad, conflict, notFound } from './errors.ts';
import { assertVisible, scopeOf } from './field.ts';
import type { GeoIndex } from './geo.ts';
import { uuid } from './schemas.ts';
import { getTrack, getTrip, listTrips, tariffBook } from './trips.ts';

const DONE = 'FINALIZADO,EN_REVISION,APROBADO,LIQUIDADO';
/** En la lista van los finalizados con sus km confirmados. Los que faltan revisar solo se cuentan. */
const LISTED = 'FINALIZADO,APROBADO,LIQUIDADO';
/** Más viajes que estos no entran en un reporte: hay que acortar las fechas. */
const MAX = 1000;
export const ReportQuery = z.object({ from: date.optional(), to: date.optional(), providerId: uuid.optional(), truckId: uuid.optional(), q: z.string().trim().max(100).optional(), /** Si ya está en un reporte de los que ve quien pregunta. */ reported: z.enum(['no', 'si']).optional() });

export interface Price { currency: Currency; pricePerKm: string | null; fixedMinor: string | null; baseMinor: string; extrasMinor: string; totalMinor: string; /** Ya quedó fijado; si no, es una estimación con la tarifa vigente. */ final: boolean }
/** Lo que vale cada viaje: el importe fijado si ya tiene uno, o la misma cuenta con la tarifa de su fecha. Sin precio, dice por qué. */
export async function priceTrips(q: Q, ids: string[]): Promise<Map<string, { price: Price | null; note: string | null }>> {
  const out = new Map<string, { price: Price | null; note: string | null }>();
  if (!ids.length) return out;
  const trips = await q.query('select id, truck_id, provider_id, route_id, started_at, recognized_m from trips where id = any($1::uuid[])', [ids]);
  const fixed = new Map((await q.query(`select i.trip_id, i.currency, i.price_per_km::text, i.fixed_minor::text, i.base_minor::text, i.extras_minor::text, i.total_minor::text, s.status from settlement_items i join settlements s on s.id = i.settlement_id where i.trip_id = any($1::uuid[]) and not i.voided`, [ids])).map((r) => [r.trip_id as string, r]));
  const extras = new Map<string, Row[]>();
  for (const e of await q.query('select trip_id, kind, amount_minor::text, currency, reason from settlement_extras where trip_id = any($1::uuid[]) and settlement_item_id is null', [ids])) extras.set(e.trip_id, [...extras.get(e.trip_id) ?? [], e]);
  const tariffOf = await tariffBook(q, trips as any[]);
  for (const t of trips) {
    const f = fixed.get(t.id);
    if (f) { out.set(t.id, { price: { currency: f.currency, pricePerKm: f.price_per_km, fixedMinor: f.fixed_minor, baseMinor: f.base_minor, extrasMinor: f.extras_minor, totalMinor: f.total_minor, final: f.status !== 'BORRADOR' }, note: null }); continue; }
    const r = tariffOf(t as any);
    if ('error' in r) { out.set(t.id, { price: null, note: r.error === 'SIN_TARIFA' ? 'Sin tarifa' : 'Dos tarifas vigentes' }); continue; }
    const { currency, pricePerKm, fixedMinor } = r.tariff;
    if (pricePerKm != null && t.recognized_m == null) { out.set(t.id, { price: null, note: 'Km sin confirmar' }); continue; }
    const all = extras.get(t.id) ?? [], mine = all.filter((e) => e.currency === currency);
    try {
      const line = computeLine({ recognizedM: t.recognized_m, pricePerKm, fixedMinor, currency, extras: mine.map((e) => ({ kind: e.kind, amountMinor: BigInt(e.amount_minor), reason: e.reason })) });
      out.set(t.id, { price: { currency, pricePerKm: line.pricePerKm, fixedMinor: line.fixedMinor?.toString() ?? null, baseMinor: line.baseMinor.toString(), extrasMinor: (line.totalMinor - line.baseMinor).toString(), totalMinor: line.totalMinor.toString(), final: false }, note: mine.length < all.length ? 'Con adicionales en otra moneda' : null });
    } catch { out.set(t.id, { price: null, note: 'Para revisar' }); }
  }
  return out;
}

/** El supervisor (OPERADOR) no ve importes, igual que en el resto del sistema. El proveedor ve los de sus propios viajes. */
const seesPrices = (me: Me) => me.role !== 'OPERADOR';
/** El reporte más nuevo de cada viaje. El proveedor cuenta solo los suyos; la oficina ve todos. */
export interface InReport { id: string; code: string; at: string; byOffice: boolean; byName: string }
export async function reportsOf(q: Q, me: Me, ids: string[]): Promise<Map<string, InReport>> {
  const rows = ids.length ? await q.query(`select distinct on (i.trip_id) i.trip_id, r.id, r.code, r.created_at, r.by_office, u.full_name from trip_report_items i join trip_reports r on r.id = i.report_id join users u on u.id = r.created_by
    where i.trip_id = any($1::uuid[]) and ($2::uuid is null or (r.provider_id = $2 and not r.by_office)) order by i.trip_id, r.created_at desc, r.code desc`, [ids, scopeOf(me) ?? null]) : [];
  return new Map(rows.map((r) => [r.trip_id as string, { id: r.id, code: r.code, at: new Date(r.created_at).toISOString(), byOffice: r.by_office, byName: r.full_name }]));
}
export async function tripReport(ctx: Ctx, me: Me, f: z.infer<typeof ReportQuery>, ids?: string[]) {
  const scope = scopeOf(me), { reported, ...plain } = f, all = { ...plain, ids, real: true, ...(scope ? { providerId: scope } : {}), limit: MAX, offset: 0 };
  const { items: found, nextCursor } = await listTrips(ctx, { ...all, status: LISTED }), was = await reportsOf(ctx.db, me, found.map((t: any) => t.id)), review = (await listTrips(ctx, { ...all, status: 'EN_REVISION' })).items.length;
  const items = reported ? found.filter((t: any) => was.has(t.id) === (reported === 'si')) : found;
  const prices = seesPrices(me) ? await priceTrips(ctx.db, items.map((t: any) => t.id)) : null;
  const total = { PYG: 0n, USD: 0n };
  const rows = items.map((t: any) => {
    const p = prices?.get(t.id) ?? { price: null, note: null };
    if (p.price) total[p.price.currency] += BigInt(p.price.totalMinor);
    return { id: t.id, code: t.code, status: t.status, providerId: t.providerId, providerName: t.providerName, truckId: t.truckId, plate: t.plate, truckName: t.truckName, driverName: t.driverName, originName: t.originName, destinationName: t.destinationName, startedAt: t.startedAt, finishedAt: t.finishedAt, durationS: t.durationS, stopCount: t.stopCount, gpsM: t.gpsM, recognizedM: t.recognizedM, ...p, report: was.get(t.id) ?? null };
  });
  return { items: rows, prices: !!prices, /** Hay más viajes de los que entran. */ more: nextCursor !== null, review, totals: { trips: rows.length, distanceM: rows.reduce((n, t) => n + (t.recognizedM ?? t.gpsM ?? 0), 0), unpriced: prices ? rows.filter((t) => !t.price).length : 0, amountMinor: { PYG: total.PYG.toString(), USD: total.USD.toString() } } };
}

// ───────── PDF ─────────
const INK = '#132437', SOFT = '#5B6B7C', BRAND = '#0D5B83', DEEP = '#0B4A6B', TINT = '#EEF5F9', LINE = '#D6E3EB', NONE = '—';
const LOGO = readFileSync(new URL('../assets/logo-alas.png', import.meta.url));
const when = new Intl.DateTimeFormat('es-PY', { timeZone: 'America/Asuncion', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const at = (t: string | Date | null) => (t ? when.format(new Date(t)).replace(',', '') : NONE);
const dmy = (d: string) => d.split('-').reverse().join('/');
const km = (m: number | null | undefined) => (m == null ? NONE : `${(m / 1000).toLocaleString('es-PY', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`);
const span = (s: number | null) => { if (s == null) return NONE; const m = Math.round(s / 60), h = Math.floor(m / 60); return h ? `${h} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`; };
const cash = (v: string, c: Currency) => formatMinor(BigInt(v), c);
const rate = (p: Price) => (p.fixedMinor ? 'Por viaje' : `${p.currency === 'PYG' ? 'Gs.' : 'USD'} ${Number(p.pricePerKm).toLocaleString('es-PY', { maximumFractionDigits: 4 })}`);

type Doc = InstanceType<typeof PDFDocument>;
const TALL = { size: 'A4', layout: 'portrait', margin: 36 } as const, WIDE = { ...TALL, layout: 'landscape' } as const;
async function render(page: typeof TALL | typeof WIDE, title: string, foot: string, draw: (doc: Doc) => void): Promise<Buffer> {
  const doc = new PDFDocument({ ...page, bufferPages: true, info: { Title: title } });
  const chunks: Buffer[] = [];
  const end = new Promise<void>((ok, no) => { doc.on('data', (c: Buffer) => chunks.push(c)); doc.on('end', () => ok()); doc.on('error', no); });
  draw(doc);
  const { start, count } = doc.bufferedPageRange();
  for (let i = start; i < start + count; i++) {
    doc.switchToPage(i);
    // Escribir debajo del margen agregaría una hoja en blanco.
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(7.5).fillColor(SOFT).text(foot, 36, doc.page.height - 26, { width: 400, lineBreak: false }).text(`${i + 1} de ${count}`, doc.page.width - 136, doc.page.height - 26, { width: 100, align: 'right', lineBreak: false });
  }
  doc.end(); await end;
  return Buffer.concat(chunks);
}
/** Logo a la izquierda, título y dato principal a la derecha. */
function heading(doc: Doc, title: string, right: string): number {
  const w = doc.page.width;
  doc.rect(0, 0, w, 7).fillColor(BRAND).fill();
  doc.image(LOGO, 36, 26, { height: 34 });
  doc.font('Helvetica').fontSize(9.5).fillColor(SOFT).text(title, w - 336, 27, { width: 300, align: 'right', lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(17).fillColor(DEEP).text(right, w - 336, 41, { width: 300, align: 'right', lineBreak: false });
  return 74;
}
function band(doc: Doc, y: number, h: number) {
  const w = doc.page.width - 72, g = doc.linearGradient(36, y, 36 + w, y + h);
  g.stop(0, DEEP).stop(1, '#17729E');
  doc.roundedRect(36, y, w, h, 9).fill(g);
}
/** Letra que baja de tamaño hasta entrar en su ancho. */
function fit(doc: Doc, v: string, x: number, y: number, w: number, size: number, color: string, align: 'left' | 'right' = 'left') {
  doc.font('Helvetica-Bold').fontSize(size);
  while (size > 7.5 && doc.widthOfString(v) > w - 2) doc.fontSize((size -= 0.5));
  doc.fillColor(color).text(v, x, y, { width: w, height: size * 1.25, align, ellipsis: true });
}
/** Cifras del reporte. La última va llena: es a la que se mira primero. */
function figures(doc: Doc, y: number, list: [string, string][]): number {
  const w = (doc.page.width - 72 - 8 * (list.length - 1)) / list.length;
  list.forEach(([label, v], i) => {
    const x = 36 + i * (w + 8), full = i === list.length - 1 && list.length > 2;
    doc.roundedRect(x, y, w, 46, 8).fillColor(full ? BRAND : TINT).fill();
    doc.font('Helvetica').fontSize(8).fillColor(full ? '#D4E8F1' : SOFT).text(label, x + 11, y + 9, { width: w - 20, lineBreak: false });
    fit(doc, v, x + 11, y + 22, w - 20, 15, full ? '#FFFFFF' : DEEP);
  });
  return y + 56;
}
/** Ficha con título y pares de dato y valor. */
function sheetCard(doc: Doc, x: number, y: number, w: number, title: string, rows: [string, string][]) {
  const h = 26 + 4 * 15.5 + 4;
  doc.roundedRect(x, y, w, h, 8).lineWidth(0.8).strokeColor(LINE).stroke();
  doc.roundedRect(x + 11, y + 9, 3, 10, 1.5).fillColor(BRAND).fill();
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(BRAND).text(title, x + 19, y + 9.5, { width: w - 30, lineBreak: false });
  rows.slice(0, 4).forEach(([label, v], i) => {
    const top = y + 27 + i * 15.5;
    doc.font('Helvetica').fontSize(8).fillColor(SOFT).text(label, x + 11, top, { width: 80, lineBreak: false });
    fit(doc, v, x + 90, top - 0.5, w - 101, 9, INK, 'right');
  });
  return y + h + 8;
}

/** Sin foto del mapa: la forma del recorrido sola, con el norte arriba y la misma escala en los dos ejes. */
function sketch(doc: Doc, lines: [number, number][][], [x, y, w, h]: [number, number, number, number]) {
  const all = lines.flat();
  if (all.length < 2) { doc.font('Helvetica').fontSize(9).fillColor(SOFT).text('Sin recorrido', x, y + h / 2 - 5, { width: w, align: 'center' }); return; }
  let [w0, s0, e0, n0] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of all) { w0 = Math.min(w0, lon); e0 = Math.max(e0, lon); s0 = Math.min(s0, lat); n0 = Math.max(n0, lat); }
  const c = Math.cos((((s0 + n0) / 2) * Math.PI) / 180), k = Math.min((w - 48) / Math.max(1e-6, (e0 - w0) * c), (h - 48) / Math.max(1e-6, n0 - s0));
  const put = ([lon, lat]: [number, number]): [number, number] => [x + w / 2 + (lon - (w0 + e0) / 2) * c * k, y + h / 2 - (lat - (s0 + n0) / 2) * k];
  for (const l of lines) { if (l.length < 2) continue; l.forEach((p, i) => { const [a, b] = put(p); if (i) doc.lineTo(a, b); else doc.moveTo(a, b); }); doc.lineWidth(3).lineJoin('round').lineCap('round').strokeColor(BRAND).stroke(); }
  for (const [p, color] of [[all[0]!, '#73B1CF'], [all.at(-1)!, DEEP]] as const) { const [a, b] = put(p); doc.circle(a, b, 5).lineWidth(2).fillAndStroke(color, '#FFFFFF'); }
}

/** Ciudades por las que pasó un viaje, con los metros andados al pasar. */
export function citiesOf({ points, gaps }: Awaited<ReturnType<typeof getTrack>>, index: GeoIndex | null) {
  const cut = new Set(gaps.map((g: any) => g.toPointId)), ok = points.filter((p) => p.verdict === 'OK' && p.cumM !== null), breaks = new Set(ok.flatMap((p, i) => (cut.has(p.id) ? [i] : [])));
  return { distanceM: ok.at(-1)?.cumM ?? 0, items: index?.passed(ok.map((p) => ({ lat: p.lat, lon: p.lon, cumM: p.cumM!, at: +new Date(p.t) })), breaks) ?? [] };
}

export interface Pass { name: string; m: number | null; at: string }
/** La ciudad de salida o de llegada ya está dicha por la punta: a menos de esto no se repite. */
const EDGE_M = 1_500;
/** Salida, ciudades en orden y llegada. */
export function passesOf(t: { originName: string | null; destinationName: string | null; startedAt: string | Date | null; finishedAt: string | Date | null }, c: ReturnType<typeof citiesOf> | null): Pass[] {
  const end = c && c.distanceM > 0 ? c.distanceM : null, cities = end === null ? [] : c!.items.filter((x) => x.atM > EDGE_M && x.atM < end - EDGE_M);
  return [{ name: t.originName ?? 'Salida', m: end === null ? null : 0, at: at(t.startedAt) }, ...cities.map((x) => ({ name: x.name, m: x.atM, at: at(new Date(x.at)).slice(-5) })), { name: t.destinationName ?? 'Llegada', m: end, at: at(t.finishedAt) }];
}
const PER_ROW = 7, ROW_H = 47, MAX_ROWS = 3;
/** El recorrido en una línea: cada lugar con sus km y su hora. Si no entra a lo ancho, sigue en otra fila. */
function journey(doc: Doc, y: number, list: Pass[], next: () => number): number {
  const rows = Math.ceil(list.length / PER_ROW), cols = Math.ceil(list.length / rows), w = 523 / cols;
  for (let r = 0; r < rows; r++) {
    if (y + ROW_H > doc.page.height - 40) y = next();
    const part = list.slice(r * cols, (r + 1) * cols), line = y + 6, x = (i: number) => 36 + (i + 0.5) * w;
    doc.moveTo(r ? 36 : x(0), line).lineTo(r < rows - 1 ? 559 : x(part.length - 1), line).lineWidth(2).lineCap('round').strokeColor('#A9D0E3').stroke();
    part.forEach((p, i) => {
      const n = r * cols + i, edge = n === 0 || n === list.length - 1;
      doc.circle(x(i), line, edge ? 5 : 3.6).lineWidth(1.8).fillAndStroke(edge ? BRAND : '#FFFFFF', BRAND);
      // El nombre baja de tamaño hasta entrar en su columna.
      let size = 8.5;
      doc.font('Helvetica-Bold').fontSize(size);
      while (size > 6.5 && doc.widthOfString(p.name) > w - 6) doc.fontSize((size -= 0.5));
      doc.fillColor(INK).text(p.name, x(i) - w / 2 + 2, y + 15, { width: w - 4, height: size * 1.2, align: 'center', ellipsis: true });
      if (p.m !== null) doc.font('Helvetica-Bold').fontSize(8.5).fillColor(BRAND).text(km(p.m), x(i) - w / 2, y + 25.5, { width: w, align: 'center', lineBreak: false });
      doc.font('Helvetica').fontSize(7).fillColor(SOFT).text(p.at, x(i) - w / 2, y + (p.m === null ? 26 : 36), { width: w, align: 'center', lineBreak: false });
    });
    y += ROW_H;
  }
  return y;
}

/** Hoja de un viaje: ciudades, km, precio y recorrido. Junta los datos y devuelve cómo dibujarla en la página abierta. */
async function tripSheet(ctx: Ctx, me: Me, id: string, map: string | undefined, geo: GeoIndex | null): Promise<(doc: Doc) => void> {
  await assertVisible(ctx, me, id);
  const t: any = await getTrip(ctx, id);
  if (!DONE.split(',').includes(t.status)) throw conflict('ESTADO', 'El reporte sale cuando el viaje termina.');
  const [p] = await ctx.db.query('select ruc, contact, phone, email from providers where id = $1', [t.providerId]);
  const [k] = await ctx.db.query('select brand, model from trucks where id = $1', [t.truckId]);
  const priced = seesPrices(me) ? (await priceTrips(ctx.db, [id])).get(id)! : null, price = priced?.price ?? null;
  // Finanzas ve importes y km, no por dónde anduvo el conductor.
  const located = me.role !== 'FINANZAS';
  const image = located && map ? Buffer.from(map, 'base64') : null;
  if (image && !(image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff)) throw bad('MAPA', 'La imagen del mapa no es válida.');
  const lines: [number, number][][] = [[]];
  const track = located ? await getTrack(ctx, id) : null;
  const passes = passesOf(t, track && citiesOf(track, geo)), rows = Math.ceil(passes.length / PER_ROW), apart = rows > MAX_ROWS;
  if (track && !image) {
    const cut = new Set(track.gaps.map((g: any) => g.toPointId));
    for (const x of track.points) { if (x.verdict !== 'OK') continue; if (cut.has(x.id)) lines.push([]); lines.at(-1)!.push([x.lon, x.lat]); }
  }
  const { useOdometer } = (await loadSettings(ctx.db)).validation;
  const odometer = t.odometerStartKm != null && t.odometerEndKm != null ? (t.odometerEndKm - t.odometerStartKm) * 1000 : null;
  return (doc) => {
    let y = heading(doc, 'Reporte de viaje', t.code);
    const page = () => { doc.addPage(TALL); return heading(doc, 'Reporte de viaje', t.code) + 6; };
    // Con demasiadas ciudades para la primera hoja quedan las puntas, y la lista entera va en la suya.
    y = journey(doc, y + 4, apart ? [passes[0]!, passes.at(-1)!] : passes, page) + 4;
    y = figures(doc, y, [[t.recognizedM == null ? 'Km por GPS, sin confirmar' : 'Km recorridos', km(t.recognizedM ?? t.gpsM)], ['Duración', span(t.durationS)],
      ...(priced ? [['Precio por km', price ? rate(price) : NONE], [price?.final ? 'Total' : 'Total estimado', price ? cash(price.totalMinor, price.currency) : priced.note ?? NONE]] as [string, string][] : [])]);
    if (located) {
      const frame: [number, number, number, number] = [36, y, 523, !apart && rows === MAX_ROWS ? 268 : 280]; // La proporción de la foto. Si falta lugar se corta arriba: abajo lleva el crédito del mapa.
      doc.save().roundedRect(...frame, 8).clip();
      doc.rect(...frame).fillColor('#EEF2F9').fill();
      if (image) { try { doc.image(image, frame[0], frame[1], { cover: [frame[2], frame[3]], align: 'center', valign: 'bottom' }); } catch { throw bad('MAPA', 'La imagen del mapa no es válida.'); } } else sketch(doc, lines, frame);
      doc.restore().roundedRect(...frame, 8).lineWidth(0.7).strokeColor(LINE).stroke();
      y += frame[3] + 8;
    }
    const text = (v: unknown) => (v ? String(v) : NONE), kmAt = (v: unknown) => (v == null ? NONE : `${Number(v).toLocaleString('es-PY')} km`);
    sheetCard(doc, 36, y, 257.5, 'Proveedor', [['Razón social', t.providerName], ['RUC', text(p?.ruc)], ['Contacto', text(p?.contact)], ['Teléfono', text(p?.phone ?? p?.email)]]);
    y = sheetCard(doc, 301.5, y, 257.5, 'Camión', [['Chapa', t.plate], ['Descripción', text(k?.model || k?.brand)], ['Conductor', t.driverName], ['Paradas', String(t.stopCount)]]);
    sheetCard(doc, 36, y, 257.5, 'Kilometraje', t.validation?.odometerM == null && !useOdometer ? [['Km por GPS', km(t.gpsM)], ['Señal GPS', t.coverage == null ? NONE : `${Math.floor(Number(t.coverage) * 100)} %`], ['Ruta prevista', t.routeM ? km(t.routeM) : NONE], ['Km reconocidos', km(t.recognizedM)]] : [['Odómetro inicial', kmAt(t.odometerStartKm)], ['Odómetro final', kmAt(t.odometerEndKm)], ['Km por odómetro', km(odometer)], ['Km por GPS', km(t.gpsM)]]);
    y = sheetCard(doc, 301.5, y, 257.5, priced ? 'Importe' : 'Viaje', priced
      ? [[price?.fixedMinor ? 'Tarifa' : 'Precio por km', price ? rate(price) : NONE], ['Importe', price ? cash(price.baseMinor, price.currency) : NONE], ['Adicionales', price ? cash(price.extrasMinor, price.currency) : NONE], [price?.final ? 'Total' : 'Total estimado', price ? cash(price.totalMinor, price.currency) : priced.note ?? NONE]]
      : [['Código', t.code], ['Duración', span(t.durationS)], ['Km por GPS', km(t.gpsM)], ['Km reconocidos', km(t.recognizedM)]]);
    // Abajo quedan las firmas; las paradas que no entran arriba van en su propia hoja.
    const sign = doc.page.height - 66;
    for (const [x, name, role] of [[46, t.providerName, 'Proveedor'], [329, 'ALAS', 'Jefe de Logística']] as const) {
      doc.moveTo(x, sign).lineTo(x + 220, sign).lineWidth(0.8).strokeColor(BRAND).stroke();
      doc.font('Helvetica-Bold').fontSize(9).fillColor(INK).text(name, x, sign + 5, { width: 220, height: 11, align: 'center', ellipsis: true });
      doc.font('Helvetica').fontSize(8).fillColor(SOFT).text(role, x, sign + 17, { width: 220, align: 'center', lineBreak: false });
    }
    if (apart) { y = page(); y = journey(doc, y, passes, page); }
    const stops = located ? t.stops : [];
    if (stops.length) {
      if (apart) y += 14; else if (y + 16 + stops.length * 16 > sign - 12) y = page();
      const title = () => { doc.font('Helvetica-Bold').fontSize(10).fillColor(BRAND).text(`Paradas (${stops.length})`, 36, y, { lineBreak: false }); y += 16; };
      title();
      stops.forEach((s: any, i: number) => {
        if (y > doc.page.height - 58) { doc.addPage(TALL); y = 40; title(); }
        doc.font('Helvetica').fontSize(8.5).fillColor(INK).text(`${i + 1}. ${s.placeName ?? 'En ruta'}`, 36, y, { width: 270, height: 11, ellipsis: true }).text(at(s.startedAt), 310, y, { width: 130, lineBreak: false }).text(span(s.durationS), 459, y, { width: 100, align: 'right', lineBreak: false });
        doc.moveTo(36, y + 12.5).lineTo(559, y + 12.5).lineWidth(0.4).strokeColor(LINE).stroke();
        y += 16;
      });
    }
  };
}

/** Los viajes elegidos en una planilla, con totales. */
async function tripTable(ctx: Ctx, r: Awaited<ReturnType<typeof tripReport>>, f: { code: string; from: string; to: string; providerId: string | null }): Promise<(doc: Doc) => void> {
  const scope = f.providerId;
  const [p] = scope ? await ctx.db.query('select legal_name, ruc from providers where id = $1', [scope]) : [];
  const period = f.from === f.to ? dmy(f.from) : `${dmy(f.from)} al ${dmy(f.to)}`;
  const amounts = (['PYG', 'USD'] as const).filter((c) => c === 'PYG' ? r.totals.amountMinor.PYG !== '0' || r.totals.amountMinor.USD === '0' : r.totals.amountMinor.USD !== '0').map((c) => cash(r.totals.amountMinor[c], c)).join(' + ');
  const cols: [string, number, 'left' | 'right', (t: any) => string][] = [
    ['Viaje', 62, 'left', (t) => (t.report ? `${t.code} (R)` : t.code)], ['Salida', 82, 'left', (t) => at(t.startedAt)], ['Chapa', 52, 'left', (t) => t.plate], ['Conductor', 96, 'left', (t) => t.driverName],
    ...(scope ? [] : [['Proveedor', 104, 'left', (t: any) => t.providerName]] as [string, number, 'left', (t: any) => string][]),
    ['Recorrido', 0, 'left', (t) => `${t.originName ?? NONE} - ${t.destinationName ?? NONE}`], ['Duración', 58, 'right', (t) => span(t.durationS)], ['Km', 62, 'right', (t) => (t.recognizedM == null ? `${km(t.gpsM)}*` : km(t.recognizedM))],
    ...(r.prices ? [['Por km', 60, 'right', (t: any) => (t.price ? rate(t.price) : NONE)], ['Total', 80, 'right', (t: any) => (t.price ? cash(t.price.totalMinor, t.price.currency) : t.note ?? NONE)]] as [string, number, 'right', (t: any) => string][] : []),
  ];
  return (doc) => {
    const wide = doc.page.width - 72, rest = wide - cols.reduce((n, c) => n + c[1], 0);
    cols.forEach((c) => { if (!c[1]) c[1] = rest; });
    let y = heading(doc, `Reporte de viajes · ${f.code}`, period);
    band(doc, y, 26);
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#FFFFFF').text(p ? `${p.legal_name}${p.ruc ? ` · RUC ${p.ruc}` : ''}` : 'Varios proveedores', 48, y + 8.5, { width: wide - 24, height: 13, ellipsis: true });
    y += 34;
    y = figures(doc, y, [['Viajes', String(r.totals.trips)], ['Km recorridos', km(r.totals.distanceM)], ...(r.prices ? [['Total', amounts]] as [string, string][] : [])]);
    let odd = false;
    const row = (cells: string[], bold: boolean) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
      const h = Math.max(...cells.map((c, i) => doc.heightOfString(c, { width: cols[i]![1] - 8 }))) + 8;
      if (y + h > doc.page.height - 44) { doc.addPage(WIDE); y = 36; if (!bold) row(cols.map((c) => c[0]), true); doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8); }
      if (bold) doc.roundedRect(36, y, wide, h, 5).fillColor(BRAND).fill(); else if ((odd = !odd)) doc.rect(36, y, wide, h).fillColor('#F5F9FB').fill();
      let x = 36;
      cells.forEach((c, i) => { doc.fillColor(bold ? '#FFFFFF' : INK).text(c, x + 4, y + 4, { width: cols[i]![1] - 8, align: cols[i]![2] }); x += cols[i]![1]; });
      doc.moveTo(36, y + h).lineTo(36 + wide, y + h).lineWidth(0.5).strokeColor(LINE).stroke();
      y += h;
    };
    row(cols.map((c) => c[0]), true);
    for (const t of r.items) row(cols.map((c) => c[3](t)), false);
    const notes = [r.items.some((t) => t.recognizedM == null) && '* Km por GPS, sin confirmar.', r.totals.unpriced > 0 && `${r.totals.unpriced} sin precio: no suman al total.`, r.prices && r.items.some((t) => t.price && !t.price.final) && 'Los importes todavía no fijados son estimados.', r.items.some((t) => t.report) && `(R) Ya estaba en otro reporte: ${[...new Set(r.items.flatMap((t) => t.report?.code ?? []))].slice(0, 12).join(', ')}.`].filter(Boolean).join(' ');
    if (y > doc.page.height - 60) { doc.addPage(WIDE); y = 36; }
    doc.font('Helvetica').fontSize(8).fillColor(SOFT).text(notes, 36, y + 8, { width: wide });
  };
}

// ───────── Reportes hechos ─────────
/** Con la hoja de cada viaje el archivo crece: hasta acá se baja bien también en el teléfono. */
export const MAX_SHEETS = 30;
export const MakeBody = z.object({
  tripIds: z.array(uuid).min(1).max(MAX), /** HOJAS: una por viaje, con su mapa. LISTA: la planilla, para cuando son demasiados. COMPLETO era las dos: ya no se saca, y vale como HOJAS. */ format: z.enum(['LISTA', 'HOJAS', 'COMPLETO']).default('LISTA'),
  /** Las fechas que se eligieron; sin ellas, las de los viajes. */ from: date.optional(), to: date.optional(), /** Confirma que se repiten viajes que ya tenían reporte. */ again: z.boolean().default(false),
  /** Foto del recorrido de cada viaje, en JPEG y base64. La arma el navegador, que es quien tiene el mapa. */ maps: z.record(uuid, z.string().max(3_000_000).regex(/^[A-Za-z0-9+/]+=*$/)).optional(),
});
const pyDay = (t: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Asuncion' }).format(new Date(t));
const again = (n: number) => conflict('YA_REPORTADO', n === 1 ? 'Un viaje ya tiene reporte. Confirmá para volver a sacarlo.' : `${n} viajes ya tienen reporte. Confirmá para volver a sacarlos.`);

/** Saca un reporte y lo deja guardado. Si repite viajes que ya tenían uno, solo sale con la confirmación. */
export async function makeReport(ctx: Ctx, me: Me, b: z.infer<typeof MakeBody>, geo: GeoIndex | null): Promise<{ id: string; code: string; repeated: number; name: string; data: Buffer }> {
  const ids = [...new Set(b.tripIds)], scope = scopeOf(me), format = b.format === 'COMPLETO' ? 'HOJAS' as const : b.format, sheets = format !== 'LISTA';
  if (sheets && ids.length > MAX_SHEETS) throw bad('MUCHOS_VIAJES', `Con el mapa de cada viaje entran hasta ${MAX_SHEETS}.`);
  if (b.from && b.to && b.from > b.to) throw bad('FECHAS', 'La fecha final es anterior a la inicial.');
  const r = await tripReport(ctx, me, {}, ids);
  if (r.items.length < ids.length) {
    const seen = await ctx.db.query('select 1 from trips where id = any($1::uuid[]) and ($2::uuid is null or provider_id = $2)', [ids, scope ?? null]);
    throw seen.length < ids.length ? notFound('el viaje') : conflict('ESTADO', 'El reporte lleva viajes finalizados y con sus km confirmados.');
  }
  const old = r.items.filter((t) => t.report).length;
  if (old && !b.again) throw again(old);
  // Se leen del más viejo al más nuevo.
  r.items.reverse();
  const days = r.items.flatMap((t) => (t.startedAt ? [pyDay(t.startedAt)] : [])).sort(), owners = new Set(r.items.map((t) => t.providerId));
  const from = b.from ?? days[0] ?? b.to ?? pyDay(ctx.now().toISOString()), to = b.to ?? days.at(-1) ?? from, providerId = scope ?? (owners.size === 1 ? [...owners][0]! : null);
  const code = `RP-${String((await ctx.db.query(`select nextval('trip_report_seq')::int as n`))[0]!.n).padStart(6, '0')}`;
  const table = sheets ? null : await tripTable(ctx, r, { code, from, to, providerId }), draws: ((doc: Doc) => void)[] = [];
  // De a una: cada hoja lee todos los puntos de su viaje.
  if (sheets) for (const t of r.items) draws.push(await tripSheet(ctx, me, t.id, b.maps?.[t.id], geo));
  const data = await render(table ? WIDE : TALL, `Reporte ${code}`, `ALAS Fleet · ${code} · ${at(ctx.now())} · ${me.fullName}`, (doc) => { table?.(doc); draws.forEach((draw, i) => { if (i) doc.addPage(TALL); draw(doc); }); });
  return ctx.db.tx(async (q) => {
    // Dos a la vez sobre los mismos viajes: el segundo espera, y se entera de que ya salieron.
    await q.query('select id from trips where id = any($1::uuid[]) order by id for update', [ids]);
    const had = await reportsOf(q, me, ids);
    if (had.size && !b.again) throw again(had.size);
    const [made] = await q.query(`insert into trip_reports(code, provider_id, by_office, format, date_from, date_to, trips, distance_m, amount_pyg, amount_usd, prices, located, repeated, created_by, created_at, pdf) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) returning id`,
      [code, providerId, !scope, format, from, to, r.items.length, Math.round(r.totals.distanceM), r.totals.amountMinor.PYG, r.totals.amountMinor.USD, r.prices, sheets && me.role !== 'FINANZAS', had.size, me.id, ctx.now(), data]);
    await q.query(`insert into trip_report_items(report_id, trip_id, position, repeated, row) select $1, x.id, x.n, x.again, x.row from jsonb_to_recordset($2::jsonb) as x(id uuid, n int, again boolean, row jsonb)`, [made!.id, JSON.stringify(r.items.map((t, n) => ({
      id: t.id, n, again: had.has(t.id), row: { code: t.code, plate: t.plate, truckName: t.truckName, driverName: t.driverName, providerName: t.providerName, originName: t.originName, destinationName: t.destinationName, startedAt: t.startedAt, distanceM: t.recognizedM ?? t.gpsM, price: t.price, before: had.get(t.id)?.code ?? null } })))]);
    return { id: made!.id as string, code, repeated: had.size, name: `Reporte-${code}.pdf`, data };
  });
}

export const MadeQuery = page.extend({ from: date.optional(), to: date.optional(), providerId: uuid.optional(), q: z.string().trim().max(100).optional() });
const MADE = `select r.id, r.code, r.provider_id, p.legal_name as provider_name, r.by_office, r.format, r.date_from::text, r.date_to::text, r.trips, r.distance_m::float8, r.amount_pyg::text, r.amount_usd::text, r.prices, r.located, r.repeated, r.created_at, u.full_name as created_by_name, coalesce(d.n, 0)::int as downloads, d.last as last_download_at
  from trip_reports r join users u on u.id = r.created_by left join providers p on p.id = r.provider_id left join lateral (select count(*) as n, max(at) as last from trip_report_downloads where report_id = r.id) d on true`;
/** El Supervisor no ve importes, y Finanzas no ve por dónde anduvo cada uno: tampoco dentro de un archivo ajeno. */
const opens = (me: Me, r: Row) => !(r.prices && !seesPrices(me)) && !(r.located && me.role === 'FINANZAS');
const madeRow = (me: Me, r: Row) => { const { amount_pyg, amount_usd, located, ...x } = r; return { ...toApi(x), canOpen: opens(me, r), amountMinor: r.prices && seesPrices(me) ? { PYG: amount_pyg as string, USD: amount_usd as string } : null }; };
export async function listMade(ctx: Ctx, me: Me, f: z.infer<typeof MadeQuery>) {
  const rows = await ctx.db.query(`${MADE} where ($1::uuid is null or (r.provider_id = $1 and not r.by_office)) and ($2::uuid is null or r.provider_id = $2) and ($3::date is null or (r.created_at at time zone 'America/Asuncion')::date >= $3) and ($4::date is null or (r.created_at at time zone 'America/Asuncion')::date <= $4)
      and ($5::text is null or concat_ws(' ', r.code, p.legal_name, u.full_name) ilike '%' || $5 || '%' or exists (select 1 from trip_report_items i where i.report_id = r.id and concat_ws(' ', i.row->>'code', i.row->>'plate', i.row->>'truckName', i.row->>'driverName') ilike '%' || $5 || '%'))
    order by r.created_at desc, r.code desc limit $6 offset $7`, [scopeOf(me) ?? null, f.providerId ?? null, f.from ?? null, f.to ?? null, f.q ? f.q.replace(/[\\%_]/g, '\\$&') : null, f.limit + 1, f.cursor]);
  return { items: rows.slice(0, f.limit).map((r) => madeRow(me, r)), nextCursor: rows.length > f.limit ? String(f.cursor + f.limit) : null };
}
async function findMade(q: Q, me: Me, id: string): Promise<Row> {
  const [r] = await q.query(`${MADE} where r.id = $1 and ($2::uuid is null or (r.provider_id = $2 and not r.by_office))`, [id, scopeOf(me) ?? null]);
  if (!r) throw notFound('el reporte');
  return r;
}
/** Un reporte con sus viajes, tal como salieron, y cada vez que se descargó. */
export async function getMade(ctx: Ctx, me: Me, id: string) {
  const r = await findMade(ctx.db, me, id), money = seesPrices(me);
  const items = await ctx.db.query('select trip_id, repeated, row from trip_report_items where report_id = $1 order by position', [id]);
  const downloads = await ctx.db.query('select d.id, d.at, d.by_office, u.full_name as by_name from trip_report_downloads d join users u on u.id = d.user_id where d.report_id = $1 order by d.at desc limit 100', [id]);
  return { ...madeRow(me, r), items: items.map((i) => ({ id: i.trip_id, repeated: i.repeated, ...i.row, price: money ? i.row.price : null })), history: downloads.map((d) => (scopeOf(me) && d.by_office ? { ...toApi(d), byName: 'ALAS' } : toApi(d))) };
}
/** Vuelve a bajar el mismo archivo, y queda anotado quién y cuándo. */
export async function openMade(ctx: Ctx, me: Me, id: string): Promise<{ code: string; name: string; data: Buffer }> {
  return ctx.db.tx(async (q) => {
    const r = await findMade(q, me, id);
    if (!opens(me, r)) throw new ApiError(403, 'SIN_PERMISO', r.prices && !seesPrices(me) ? 'Ese reporte tiene importes.' : 'Ese reporte tiene recorridos.');
    const [file] = await q.query('select pdf from trip_reports where id = $1', [id]);
    await q.query('insert into trip_report_downloads(report_id, user_id, by_office, at) values ($1,$2,$3,$4)', [id, me.id, !scopeOf(me), ctx.now()]);
    return { code: r.code, name: `Reporte-${r.code}.pdf`, data: Buffer.from(file!.pdf) };
  });
}
