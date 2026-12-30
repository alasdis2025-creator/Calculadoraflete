import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, FileSpreadsheet, FileText } from 'lucide-react';
import type { Currency } from '@alas/core/types';
import { nameOf, plateOf, fullName } from '../lib/fleet.ts';
import { date, dateTime, dayPy, int, km, money, NO_DATA } from '../lib/format.ts';
import { priceText } from '../lib/tariffs.ts';
import { EXTRA_KIND, SETTLEMENT_STATUS, TARIFF_LEVEL } from '../lib/labels.ts';
import { canApproveSettlement } from '../lib/perms.ts';
import { refresh } from '../lib/queries.ts';
import { api, useMe } from '../lib/session.tsx';
import type { SettlementDetail, SettlementItem } from '../lib/types.ts';
import { Button, Card, Empty, ErrorState, Fact, Field, Input, Loading, Notice, Page, StateBadge, Val } from '../ui/kit.tsx';
import { Changes, Confirm, FormDialog } from '../ui/dialog.tsx';
import { DataTable, type Column } from '../ui/table.tsx';
import { toast } from '../ui/toast.tsx';
import { StepLine } from './PaymentSteps.tsx';

const path = (i: SettlementItem) => `${i.originName ?? NO_DATA} → ${i.destinationName ?? NO_DATA}`;
const bare = (m: number | null) => km(m).replace(' km', '');
const columns = (c: Currency, odo: boolean): Column<SettlementItem>[] => [
  { key: 't', head: 'Viaje', w: '88px', cell: (i) => <Link to={`/viajes/${i.tripId}`} className="font-semibold text-brand-700 hover:underline">{i.tripCode}</Link> },
  { key: 'd', head: 'Fecha', w: '78px', cell: (i) => <Val>{date(i.startedAt)}</Val> },
  { key: 'p', head: 'Camión', w: 'minmax(120px,1fr)', cell: (i) => <span title={fullName(i)}><b className="block truncate font-semibold leading-tight">{nameOf(i)}</b><span className="block truncate text-meta leading-tight text-ink-500">{plateOf(i)}</span></span> },
  { key: 'r', head: 'Recorrido', w: 'minmax(120px,1.4fr)', cell: (i) => <span title={path(i)}>{path(i)}</span> },
  !odo ? { key: 'g', head: 'Km GPS', w: '84px', right: true, cell: (i) => <Val>{km(i.gpsM || null)}</Val> } : { key: 'g', head: 'Km GPS / odómetro', w: '126px', right: true, cell: (i) => (!i.gpsM && i.odometerM === null ? <Val>{null}</Val> : <span title={`GPS: ${km(i.gpsM || null)}. Odómetro: ${km(i.odometerM)}`}>{bare(i.gpsM || null)} / {bare(i.odometerM)}</span>) },
  { key: 'k', head: 'Km reconocidos', w: '92px', right: true, cell: (i) => <Val strong>{km(i.recognizedM)}</Val> },
  { key: 'f', head: 'Tarifa', w: '124px', right: true, cell: (i) => <span title={TARIFF_LEVEL[i.tariffLevel]}>{i.fixedMinor ? 'Por viaje' : priceText(i, c)}</span> },
  { key: 'b', head: 'Importe', w: 'minmax(98px,.7fr)', right: true, cell: (i) => money(i.baseMinor, c) },
  { key: 'x', head: 'Adicionales', w: 'minmax(84px,.6fr)', right: true, cell: (i) => money(i.extrasMinor, c) },
  { key: 'z', head: 'Total', w: 'minmax(118px,.8fr)', right: true, cell: (i) => <b className="font-semibold">{money(i.totalMinor, c)}</b> },
];

export function SettlementPage() {
  const { id = '' } = useParams(), me = useMe(), qc = useQueryClient(), navigate = useNavigate(), state = useLocation().state as { skipped?: { tripCode: string; reason: string }[]; /** Acción elegida en la lista. */ open?: 'approve' | 'pay' } | null;
  const q = useQuery({ queryKey: ['settlement', id], queryFn: ({ signal }) => api.get<SettlementDetail>(`/settlements/${id}`, undefined, signal) }), s = q.data;
  const [action, setAction] = useState<'approve' | 'pay' | 'void' | null>(null), [busy, setBusy] = useState<string | null>(null), [failed, setFailed] = useState<unknown>(null);
  const cols = useMemo(() => columns(s?.currency ?? 'PYG', !!s?.items.some((i) => i.odometerM !== null)), [s]);
  // Abre lo elegido en la lista y lo olvida: al recargar no tiene que volver a abrirse.
  const open = state?.open;
  useEffect(() => {
    if (!s || !open) return;
    if (open === 'approve' ? canApproveSettlement(me, s) : s.status === 'APROBADA' && me.can('settlements.pay')) setAction(open);
    void navigate('.', { replace: true, state: null });
  }, [s, open, me, navigate]);
  const back = <Link to="/pagos" aria-label="Volver a pagos" className="-ml-2 grid h-9 w-9 place-items-center rounded-xl text-ink-600 hover:bg-white"><ChevronLeft size={19} aria-hidden /></Link>;
  if (!s) return <Page title="Pago" back={back}><Card>{q.error ? <ErrorState error={q.error} retry={q.refetch} /> : <Loading />}</Card></Page>;

  const total = money(s.totalMinor, s.currency), extras = s.items.flatMap((i) => (i.extras ?? []).map((e) => ({ ...e, tripCode: i.tripCode })));
  const post = async (what: string, body: unknown, text: string) => {
    qc.setQueryData(['settlement', id], await api.post<SettlementDetail>(`/settlements/${id}/${what}`, body));
    void refresh(qc, '/settlements', '/trips', 'trip', 'monthly', 'dashboard');
    toast(text);
  };
  const download = async (ext: 'xlsx' | 'pdf') => {
    setBusy(ext); setFailed(null);
    try { await api.download(`/settlements/${id}/export.${ext}`, `${s.code}.${ext}`); } catch (e) { setFailed(e); }
    setBusy(null);
  };
  const from = SETTLEMENT_STATUS[s.status].label, who = { label: 'Proveedor', to: s.providerName };
  return (
    <Page back={back} title={<>{s.code}<StateBadge chip meta={SETTLEMENT_STATUS[s.status]} /></>} right={<>
      <Button kind="ghost" icon={<FileSpreadsheet size={15} aria-hidden />} busy={busy === 'xlsx'} disabled={busy !== null} onClick={() => { void download('xlsx'); }}>Excel</Button>
      <Button kind="ghost" icon={<FileText size={15} aria-hidden />} busy={busy === 'pdf'} disabled={busy !== null} onClick={() => { void download('pdf'); }}>PDF</Button>
      {me.can('settlements.void') && (s.status === 'BORRADOR' || s.status === 'APROBADA') && <Button kind="ghost" onClick={() => setAction('void')}>Anular</Button>}
      {canApproveSettlement(me, s) && <Button kind="primary" onClick={() => setAction('approve')}>Aprobar</Button>}
      {me.can('settlements.pay') && s.status === 'APROBADA' && <Button kind="primary" onClick={() => setAction('pay')}>Registrar pago</Button>}
    </>}>
      {failed !== null && <ErrorState compact error={failed} />}
      {!!state?.skipped?.length && <Notice><p className="font-semibold">Viajes excluidos</p><ul className="list-disc pl-5">{state.skipped.map((x) => <li key={x.tripCode}>{x.tripCode}: {x.reason}</li>)}</ul></Notice>}
      {s.voidReason && <Notice tone="red">Anulado: {s.voidReason}</Notice>}
      {s.status === 'BORRADOR' && s.createdBy === me.id && <Notice tone="brand">Lo tiene que aprobar otra persona</Notice>}
      <section aria-label="Resumen" className="card grid shrink-0 items-center gap-x-12 gap-y-5 px-6 py-5 lg:grid-cols-[auto_minmax(420px,620px)] lg:justify-between">
        <div className="min-w-0"><p className="text-sm font-semibold text-ink-900">{s.providerName}</p><p className="figure mt-1 text-[44px]">{total}</p>
        <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
          <Fact label="RUC">{s.ruc}</Fact><Fact label="Período">{`${date(s.periodFrom)} a ${date(s.periodTo)}`}</Fact><Fact label="Viajes">{int(s.items.length)}</Fact>
        </dl></div>
        <StepLine status={s.status} steps={[
          { label: 'Creado', note: `${s.createdByName ?? NO_DATA}, ${dateTime(s.createdAt)}` },
          { label: 'Aprobado', note: s.approvedAt && `${s.approvedByName ?? NO_DATA}, ${dateTime(s.approvedAt)}` },
          { label: 'Pagado', note: s.payment && `${date(s.payment.paidOn)}, ${s.payment.method}, ${s.payment.reference}` },
        ]} />
      </section>
      <DataTable label="Viajes del pago" rows={s.items} columns={cols} rowKey={(i) => i.id} minHeight={260} dim={(i) => i.voided} empty={<Empty title="Sin viajes" />}
        foot={<><b>{int(s.items.length)} {s.items.length === 1 ? 'viaje' : 'viajes'}</b>{s.items.some((i) => i.recognizedM !== null) && <span>{km(s.items.reduce((a, i) => a + (i.recognizedM ?? 0), 0))} reconocidos</span>}<b className="ml-auto text-brand-800">Total {total}</b></>} />
      {extras.length > 0 && <Card title="Adicionales" className="max-h-52 shrink-0 overflow-y-auto"><ul className="divide-y divide-ink-100">{extras.map((e) => (
        <li key={e.id} className="flex flex-wrap gap-x-4 py-2"><b className="w-24 font-semibold">{e.tripCode}</b><span className="w-20">{EXTRA_KIND[e.kind]}</span><span className="min-w-0 flex-1 break-words text-ink-600">{e.reason}</span><span className="tabular-nums">{money(e.amountMinor, e.currency)}</span></li>
      ))}</ul></Card>}

      {action === 'approve' && <Confirm title={`Aprobar ${s.code}`} submit="Aprobar" onClose={() => setAction(null)} onConfirm={() => post('approve', {}, 'Pago aprobado')}
        changes={[who, { label: 'Estado', from, to: SETTLEMENT_STATUS.APROBADA.label }, { label: 'Viajes', to: int(s.items.length) }, { label: 'Total a pagar', to: total, strong: true }]}><p className="text-body text-ink-600">Los importes quedan fijos.</p></Confirm>}
      {action === 'void' && <Confirm danger title={`Anular ${s.code}`} submit="Anular" reason={{ label: 'Motivo', min: 10 }} onClose={() => setAction(null)} onConfirm={(reason) => post('void', { reason }, 'Pago anulado')}
        changes={[who, { label: 'Estado', from, to: 'Anulado' }, { label: 'Total anulado', to: total, strong: true }]}><p className="text-body text-ink-600">Los viajes vuelven a Aprobado.</p></Confirm>}
      {action === 'pay' && <Pay s={s} total={total} onClose={() => setAction(null)} save={(b) => post('pay', b, 'Pago registrado')} />}
    </Page>
  );
}

function Pay({ s, total, onClose, save }: { s: SettlementDetail; total: string; onClose: () => void; save: (b: { paidOn: string; method: string; reference: string }) => Promise<void> }) {
  const today = dayPy(api.now()), [f, setF] = useState({ paidOn: today, method: 'Transferencia', reference: '' }), [tried, setTried] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const badDate = !f.paidOn || f.paidOn > today, method = f.method.trim(), reference = f.reference.trim();
  return (
    <FormDialog title={`Registrar pago de ${s.code}`} submit="Registrar pago" onClose={onClose} onSubmit={async () => { setTried(true); if (badDate || !method || !reference) return false; await save({ paidOn: f.paidOn, method, reference }); }}>
      <Changes items={[{ label: 'Proveedor', to: s.providerName }, { label: 'Estado', from: SETTLEMENT_STATUS.APROBADA.label, to: SETTLEMENT_STATUS.PAGADA.label }, { label: 'Importe pagado', to: total, strong: true }]} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Fecha de pago" required error={badDate ? 'Hoy o antes.' : null}><Input type="date" max={today} value={f.paidOn} onChange={set('paidOn')} /></Field>
        <Field label="Forma de pago" required error={tried && !method ? 'Completá este dato.' : null}><Input list="formas-de-pago" maxLength={60} value={f.method} onChange={set('method')} /></Field>
      </div>
      <datalist id="formas-de-pago"><option value="Transferencia" /><option value="Cheque" /><option value="Efectivo" /></datalist>
      <Field label="Comprobante" required error={tried && !reference ? 'Completá este dato.' : null}><Input maxLength={120} value={f.reference} onChange={set('reference')} /></Field>
      <p className="text-body text-ink-600">Solo registra el pago. No se puede deshacer.</p>
    </FormDialog>
  );
}
