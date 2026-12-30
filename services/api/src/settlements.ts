import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { computeLine, formatMinor, SettlementError } from '@alas/core/settlement';
import type { Currency, SettlementLine } from '@alas/core/types';
import { toApi } from './db.ts';
import type { Q, Row } from './db.ts';
import type { Me } from './auth.ts';
import { audit, loadSettings } from './context.ts';
import type { Ctx } from './context.ts';
import { conflict, notFound } from './errors.ts';
import { tariffBook, tariffError } from './trips.ts';

const LIST = `select s.id, s.code, s.provider_id, p.legal_name as provider_name, p.ruc, s.period_from::text, s.period_to::text, s.currency, s.status, s.total_minor::text, s.created_at, s.approved_at, s.void_reason,
  s.created_by, uc.full_name as created_by_name, ua.full_name as approved_by_name, (select count(*)::int from settlement_items i where i.settlement_id = s.id) as item_count
  from settlements s join providers p on p.id = s.provider_id join users uc on uc.id = s.created_by left join users ua on ua.id = s.approved_by`;
export async function listSettlements(q: Q, f: { status?: string; providerId?: string; paidIn?: string; limit: number; offset: number }) {
  const rows = await q.query(`${LIST} where ($1::text is null or s.status = $1) and ($2::uuid is null or s.provider_id = $2)
    and ($5::text is null or exists (select 1 from payments y where y.settlement_id = s.id and to_char(y.paid_on, 'YYYY-MM') = $5)) order by s.created_at desc, s.id limit $3 offset $4`, [f.status ?? null, f.providerId ?? null, f.limit + 1, f.offset, f.paidIn ?? null]);
  return { items: rows.slice(0, f.limit).map((r) => toApi(r)), nextCursor: rows.length > f.limit ? String(f.offset + f.limit) : null };
}
/** Cantidad e importe por paso y moneda: lo que espera aprobación o pago, y lo pagado en el mes. */
export async function settlementSummary(q: Q, month: string) {
  const rows = await q.query(`select s.status, s.currency, count(*)::int as count, sum(s.total_minor)::text as total_minor from settlements s left join payments y on y.settlement_id = s.id
    where s.status in ('BORRADOR','APROBADA') or (s.status = 'PAGADA' and to_char(y.paid_on, 'YYYY-MM') = $1) group by s.status, s.currency`, [month]);
  return { month, items: rows.map((r) => toApi(r)) };
}
export async function getSettlement(q: Q, id: string) {
  const [s] = await q.query(`${LIST} where s.id = $1`, [id]);
  if (!s) throw notFound('el pago');
  const items = await q.query(`select i.id, i.trip_id, t.code as trip_code, k.plate, k.model as truck_name, t.started_at, coalesce(po.name, t.origin_text) as origin_name, coalesce(pd.name, t.destination_text) as destination_name, i.gps_m, i.odometer_m, i.recognized_m, i.tariff_id, i.tariff_level,
      i.price_per_km::text, i.fixed_minor::text, i.currency, i.base_minor::text, i.extras_minor::text, i.total_minor::text, i.extras, i.voided
    from settlement_items i join trips t on t.id = i.trip_id join trucks k on k.id = t.truck_id left join places po on po.id = t.origin_place_id left join places pd on pd.id = t.destination_place_id where i.settlement_id = $1 order by t.started_at`, [id]);
  const [pay] = await q.query('select y.paid_on::text, y.method, y.reference, y.amount_minor::text, y.currency, y.registered_at, u.full_name as registered_by_name from payments y join users u on u.id = y.registered_by where y.settlement_id = $1', [id]);
  return { ...toApi(s), items: items.map((i) => toApi(i)), payment: pay ? toApi(pay) : null };
}

export async function createSettlement(ctx: Ctx, me: Me, b: { providerId: string; from: string; to: string; currency: Currency }) {
  const out = await ctx.db.tx(async (q) => {
    const trips = await q.query(`select t.* from trips t where t.provider_id = $1 and not t.demo and t.status = 'APROBADO' and (t.started_at at time zone 'America/Asuncion')::date between $2::date and $3::date
      and not exists (select 1 from settlement_items i where i.trip_id = t.id and not i.voided) order by t.started_at for update of t`, [b.providerId, b.from, b.to]);
    const lines: { t: Row; line: SettlementLine; tariffId: string; level: string; ex: Row[] }[] = [];
    const skipped: { tripCode: string; reason: string }[] = [];
    // Se lee y se guarda en bloque: viaje por viaje, un mes grande hacía más de mil consultas.
    const tariffOf = await tariffBook(q, trips as any[]), extrasOf = new Map<string, Row[]>();
    for (const e of await q.query('select id, trip_id, kind, amount_minor::text, currency, reason from settlement_extras where trip_id = any($1::uuid[]) and settlement_item_id is null order by created_at', [trips.map((t) => t.id)])) extrasOf.set(e.trip_id, [...extrasOf.get(e.trip_id) ?? [], e]);
    for (const t of trips) {
      const r = tariffOf(t as any);
      if ('error' in r) throw tariffError(r, t.code);
      if (r.tariff.currency !== b.currency) { skipped.push({ tripCode: t.code, reason: `Su tarifa está en ${r.tariff.currency}.` }); continue; }
      if (r.tariff.pricePerKm != null && t.recognized_m == null) { skipped.push({ tripCode: t.code, reason: 'Sin km reconocidos.' }); continue; }
      const all = extrasOf.get(t.id) ?? [], ex = all.filter((e) => e.currency === b.currency);
      // Uno cargado por error en otra moneda y compensado con un ajuste no frena el pago del viaje.
      if (all.filter((e) => e.currency !== b.currency).reduce((n, e) => n + BigInt(e.amount_minor), 0n) !== 0n) { skipped.push({ tripCode: t.code, reason: 'Tiene adicionales en otra moneda sin compensar.' }); continue; }
      let line: SettlementLine;
      try {
        line = computeLine({ recognizedM: t.recognized_m, pricePerKm: r.tariff.pricePerKm, fixedMinor: r.tariff.fixedMinor, currency: b.currency, extras: ex.map((e) => ({ kind: e.kind, amountMinor: BigInt(e.amount_minor), reason: e.reason })) });
      } catch (e) {
        if (e instanceof SettlementError && e.code === 'TOTAL_NEGATIVO') throw conflict(e.code, `${t.code}: los ajustes superan el importe del viaje.`);
        throw e;
      }
      lines.push({ t, line, tariffId: r.tariff.id, level: r.level, ex });
    }
    if (!lines.length) throw conflict('SIN_VIAJES', skipped.length ? `No hay viajes para pagar en ${b.currency}. ${skipped.map((s) => `${s.tripCode}: ${s.reason}`).join(' ')}` : 'Sin viajes aprobados en ese período.');
    const total = lines.reduce((s, l) => s + l.line.totalMinor, 0n);
    const [s] = await q.query('insert into settlements(provider_id, period_from, period_to, currency, total_minor, created_by, created_at) values ($1,$2,$3,$4,$5::bigint,$6,$7) returning id, code', [b.providerId, b.from, b.to, b.currency, total.toString(), me.id, ctx.now()]);
    const { useOdometer } = (await loadSettings(q)).validation;
    // Los importes van como texto dentro del JSON: ninguno pasa por coma flotante.
    const items = lines.map(({ t, line, tariffId, level, ex }) => ({
      id: randomUUID(), trip_id: t.id, gps_m: t.gps_m, odometer_m: useOdometer && t.odometer_start_km != null && t.odometer_end_km != null ? Math.round((Number(t.odometer_end_km) - Number(t.odometer_start_km)) * 1000) : null, recognized_m: t.recognized_m,
      tariff_id: tariffId, tariff_level: level, price_per_km: line.pricePerKm, fixed_minor: line.fixedMinor?.toString() ?? null, base_minor: line.baseMinor.toString(), extras_minor: (line.totalMinor - line.baseMinor).toString(), total_minor: line.totalMinor.toString(),
      extras: ex.map((e) => ({ id: e.id, kind: e.kind, amountMinor: e.amount_minor, currency: e.currency, reason: e.reason })),
    }));
    await q.query(`insert into settlement_items(id, settlement_id, trip_id, gps_m, odometer_m, recognized_m, tariff_id, tariff_level, price_per_km, fixed_minor, currency, base_minor, extras_minor, total_minor, extras)
      select id, $2, trip_id, gps_m, odometer_m, recognized_m, tariff_id, tariff_level, price_per_km, fixed_minor, $3, base_minor, extras_minor, total_minor, extras
      from jsonb_to_recordset($1::jsonb) as x(id uuid, trip_id uuid, gps_m int, odometer_m int, recognized_m int, tariff_id uuid, tariff_level text, price_per_km numeric, fixed_minor bigint, base_minor bigint, extras_minor bigint, total_minor bigint, extras jsonb)`, [JSON.stringify(items), s!.id, b.currency]);
    await q.query('update settlement_extras e set settlement_item_id = i.id from settlement_items i where i.settlement_id = $1 and e.trip_id = i.trip_id and e.id = any($2::uuid[])', [s!.id, lines.flatMap((l) => l.ex.map((e) => e.id))]);
    await audit(q, me, 'CREAR_LIQUIDACION', 'settlements', s!.id, null, { ...b, totalMinor: total, trips: lines.map((l) => l.t.code), skipped });
    return { id: s!.id as string, skipped };
  });
  return { ...(await getSettlement(ctx.db, out.id)), skipped: out.skipped };
}
const lock = async (q: Q, id: string) => { const [s] = await q.query('select *, total_minor::text as total from settlements where id = $1 for update', [id]); if (!s) throw notFound('el pago'); return s; };

export async function approveSettlement(ctx: Ctx, me: Me, id: string) {
  await ctx.db.tx(async (q) => {
    const s = await lock(q, id);
    if (s.status !== 'BORRADOR') throw conflict('ESTADO', 'El pago ya no está para aprobar.');
    if (s.created_by === me.id) throw conflict('MISMA_PERSONA', 'Lo tiene que aprobar otra persona.');
    await q.query(`update settlements set status = 'APROBADA', approved_by = $2, approved_at = $3 where id = $1`, [id, me.id, ctx.now()]);
    await q.query(`update trips set status = 'LIQUIDADO' where id in (select trip_id from settlement_items where settlement_id = $1 and not voided)`, [id]);
    await audit(q, me, 'APROBAR_LIQUIDACION', 'settlements', id, { status: s.status }, { status: 'APROBADA', totalMinor: s.total });
  });
  return getSettlement(ctx.db, id);
}
export async function paySettlement(ctx: Ctx, me: Me, id: string, b: { paidOn: string; method: string; reference: string }) {
  await ctx.db.tx(async (q) => {
    const s = await lock(q, id);
    if (s.status !== 'APROBADA') throw conflict('ESTADO', 'Primero hay que aprobarlo.');
    await q.query('insert into payments(settlement_id, paid_on, method, reference, amount_minor, currency, registered_by, registered_at) values ($1,$2,$3,$4,$5::bigint,$6,$7,$8)', [id, b.paidOn, b.method, b.reference, s.total, s.currency, me.id, ctx.now()]);
    await q.query(`update settlements set status = 'PAGADA' where id = $1`, [id]);
    await audit(q, me, 'REGISTRAR_PAGO', 'settlements', id, { status: s.status }, { status: 'PAGADA', ...b, amountMinor: s.total });
  });
  return getSettlement(ctx.db, id);
}
export async function voidSettlement(ctx: Ctx, me: Me, id: string, reason: string) {
  await ctx.db.tx(async (q) => {
    const s = await lock(q, id);
    if (!['BORRADOR', 'APROBADA'].includes(s.status)) throw conflict('ESTADO', `Un pago ${STATUS[s.status]!.toLowerCase()} no se puede anular.`);
    const trips = (await q.query('select trip_id from settlement_items where settlement_id = $1 and not voided', [id])).map((r) => r.trip_id);
    await q.query('update settlement_extras set settlement_item_id = null where settlement_item_id in (select id from settlement_items where settlement_id = $1)', [id]);
    await q.query('update settlement_items set voided = true where settlement_id = $1 and not voided', [id]);
    await q.query(`update settlements set status = 'ANULADA', void_reason = $2 where id = $1`, [id, reason]);
    await q.query(`update trips set status = 'APROBADO' where id = any($1::uuid[]) and status = 'LIQUIDADO'`, [trips]);
    await audit(q, me, 'ANULAR_LIQUIDACION', 'settlements', id, { status: s.status }, { status: 'ANULADA', reason });
  });
  return getSettlement(ctx.db, id);
}

export async function monthlyReport(q: Q, month: string) {
  const { useOdometer } = (await loadSettings(q)).validation;
  // Un viaje tiene como mucho una línea vigente (one_live_item_per_trip): la unión no lo cuenta dos veces.
  const rows = await q.query(`select p.id as provider_id, p.legal_name as provider_name, p.ruc, count(*)::int as trips, coalesce(sum(t.gps_m),0)::float8 as gps_m, coalesce(sum(t.recognized_m),0)::float8 as recognized_m,
      (sum(case when t.odometer_end_km >= t.odometer_start_km then (t.odometer_end_km - t.odometer_start_km) * 1000 end))::float8 as odometer_m,
      count(*) filter (where i.id is null)::int as pending_trips, count(*) filter (where t.status = 'EN_REVISION')::int as review_trips,
      coalesce(sum(i.total_minor) filter (where i.currency = 'PYG'),0)::text as settled_pyg, coalesce(sum(i.total_minor) filter (where i.currency = 'USD'),0)::text as settled_usd,
      coalesce(sum(i.total_minor) filter (where i.currency = 'PYG' and s.status = 'PAGADA'),0)::text as paid_pyg, coalesce(sum(i.total_minor) filter (where i.currency = 'USD' and s.status = 'PAGADA'),0)::text as paid_usd
    from trips t join providers p on p.id = t.provider_id left join settlement_items i on i.trip_id = t.id and not i.voided left join settlements s on s.id = i.settlement_id
    where not t.demo and t.status not in ('PROGRAMADO','ANULADO') and to_char(t.started_at at time zone 'America/Asuncion', 'YYYY-MM') = $1 group by p.id order by p.legal_name`, [month]);
  return { month, items: rows.map(({ settled_pyg, settled_usd, paid_pyg, paid_usd, ...r }) => ({ ...toApi(r), ...(!useOdometer && { odometerM: null }), settledMinor: { PYG: settled_pyg, USD: settled_usd }, paidMinor: { PYG: paid_pyg, USD: paid_usd } })) };
}

const km = (m: number | null) => (m == null ? null : m / 1000);
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('/');
const STATUS: Record<string, string> = { BORRADOR: 'Falta aprobar', APROBADA: 'Falta pagar', PAGADA: 'Pagado', ANULADA: 'Anulado' };
const day = (iso: string) => new Intl.DateTimeFormat('es-PY', { timeZone: 'America/Asuncion', dateStyle: 'short' }).format(new Date(iso));
// Un texto que empieza con = + - @ se ejecutaría como fórmula al abrirlo en Excel.
const safe = (s: string | null) => (s && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s ?? '');

export async function exportXlsx(q: Q, id: string): Promise<{ name: string; data: Buffer }> {
  const s: any = await getSettlement(q, id);
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Pago');
  const cur = s.currency as Currency, money = (v: string) => (cur === 'PYG' ? Number(v) : Number(v) / 100), fmt = cur === 'PYG' ? '#,##0' : '#,##0.00';
  ws.addRows([[`Pago ${s.code}`], ['Proveedor', safe(s.providerName)], ['RUC', safe(s.ruc)], ['Período', `${dmy(s.periodFrom)} a ${dmy(s.periodTo)}`], ['Estado', STATUS[s.status] ?? s.status], []]);
  ws.getCell('A1').font = { bold: true, size: 14 };
  // Los pagos sin odómetro no llevan su columna; los de antes la conservan.
  const odo = s.items.some((i: any) => i.odometerM != null), only = <T>(...x: T[]) => (odo ? x : []), at = odo ? 0 : 1;
  const head = ws.addRow(['Viaje', 'Fecha', 'Chapa', 'Origen', 'Destino', 'Km GPS', ...only('Km odómetro'), 'Km reconocidos', 'Cobro', `Tarifa (${cur})`, 'Importe', 'Adicionales', 'Total']);
  head.eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0D5B83' } }; });
  for (const i of s.items) ws.addRow([i.tripCode, day(i.startedAt), safe(i.plate), safe(i.originName), safe(i.destinationName), km(i.gpsM), ...only(km(i.odometerM) ?? '—'), km(i.recognizedM) ?? '—', i.fixedMinor ? 'Por viaje' : 'Por km', i.fixedMinor ? money(i.fixedMinor) : Number(i.pricePerKm), money(i.baseMinor), money(i.extrasMinor), money(i.totalMinor)]);
  const tot = ws.addRow(['Total', '', '', '', '', '', ...only(''), '', '', '', '', '', money(s.totalMinor)]); tot.font = { bold: true };
  ws.columns.forEach((c, n) => { c.width = [16, 14, 12, 24, 24, 11, ...only(13), 15, 11, 16, 16, 14, 18][n]!; if (n >= 5 && n <= 7 - at) c.numFmt = '#,##0.0'; if (n >= 10 - at) c.numFmt = fmt; });
  const ex = s.items.flatMap((i: any) => i.extras.map((e: any) => [i.tripCode, e.kind, money(e.amountMinor), safe(e.reason)]));
  if (ex.length) { const w2 = wb.addWorksheet('Adicionales'); w2.addRow(['Viaje', 'Tipo', 'Importe', 'Motivo']).font = { bold: true }; w2.addRows(ex); w2.getColumn(3).numFmt = fmt; w2.columns.forEach((c) => { c.width = 24; }); }
  return { name: `${s.code}.xlsx`, data: Buffer.from(await wb.xlsx.writeBuffer()) };
}
export async function exportPdf(q: Q, id: string): Promise<{ name: string; data: Buffer }> {
  const s: any = await getSettlement(q, id), cur = s.currency as Currency;
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, bufferPages: true, info: { Title: `Pago ${s.code}` } });
  const chunks: Buffer[] = []; doc.on('data', (c: Buffer) => chunks.push(c)); const end = new Promise<void>((r) => doc.on('end', () => r()));
  doc.font('Helvetica-Bold').fontSize(16).fillColor('#0D5B83').text(`Pago ${s.code}`).fillColor('#132437').font('Helvetica').fontSize(10).moveDown(0.3)
    .text(`${s.providerName} · RUC ${s.ruc ?? '—'}`).text(`${dmy(s.periodFrom)} a ${dmy(s.periodTo)} · ${STATUS[s.status] ?? s.status}`).moveDown();
  const odo = s.items.some((i: any) => i.odometerM != null);
  const cols: [string, number, 'left' | 'right'][] = [['Viaje', 62, 'left'], ['Fecha', 52, 'left'], ['Chapa', 56, 'left'], ['Recorrido', odo ? 158 : 212, 'left'], ['Km GPS', 54, 'right'], ...(odo ? [['Km odóm.', 54, 'right'] as [string, number, 'right']] : []), ['Km recon.', 56, 'right'], ['Tarifa', 62, 'right'], ['Importe', 74, 'right'], ['Adic.', 62, 'right'], ['Total', 80, 'right']];
  const n1 = (v: number | null) => (v == null ? '—' : v.toLocaleString('es-PY', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
  const row = (cells: string[], bold = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
    const h = Math.max(...cells.map((c, i) => doc.heightOfString(c, { width: cols[i]![1] - 6 }))) + 7;
    if (doc.y + h > doc.page.height - 50) { doc.addPage(); if (!bold) row(cols.map((c) => c[0]), true); doc.font(bold ? 'Helvetica-Bold' : 'Helvetica'); }
    const y = doc.y; let x = 36;
    cells.forEach((c, i) => { doc.text(c, x + 3, y + 3, { width: cols[i]![1] - 6, align: cols[i]![2] }); x += cols[i]![1]; });
    doc.moveTo(36, y + h).lineTo(x, y + h).lineWidth(0.5).strokeColor('#CBD5E1').stroke(); doc.x = 36; doc.y = y + h;
  };
  row(cols.map((c) => c[0]), true);
  for (const i of s.items) row([i.tripCode, day(i.startedAt), i.plate, `${i.originName ?? '—'} - ${i.destinationName ?? '—'}`, n1(km(i.gpsM)), ...(odo ? [n1(km(i.odometerM))] : []), n1(km(i.recognizedM)), i.fixedMinor ? 'Por viaje' : `${Number(i.pricePerKm).toLocaleString('es-PY', { maximumFractionDigits: 4 })}/km`, formatMinor(BigInt(i.baseMinor), cur), formatMinor(BigInt(i.extrasMinor), cur), formatMinor(BigInt(i.totalMinor), cur)]);
  doc.moveDown().font('Helvetica-Bold').fontSize(12).text(`Total a pagar: ${formatMinor(BigInt(s.totalMinor), cur)}`, 36, undefined, { align: 'right', width: 770 });
  doc.font('Helvetica').fontSize(8).moveDown().text(`Creado por ${s.createdByName}. ${s.approvedByName ? `Aprobado por ${s.approvedByName}.` : 'Sin aprobar.'} ${s.payment ? `Pagado el ${dmy(s.payment.paidOn)}, ref. ${s.payment.reference}.` : ''}`, 36);
  doc.end(); await end;
  return { name: `${s.code}.pdf`, data: Buffer.concat(chunks) };
}
