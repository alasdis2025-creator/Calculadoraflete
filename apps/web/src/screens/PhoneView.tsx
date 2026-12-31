// Vista móvil: el sistema como lo ve el administrador y como lo ve otra cuenta, en dos teléfonos.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { RotateCw, Smartphone } from 'lucide-react';
import { SERVER } from '../lib/api.ts';
import { ROLE } from '../lib/labels.ts';
import { onPreviewEnded, type PreviewFrame } from '../lib/preview.ts';
import { useCatalog } from '../lib/queries.ts';
import { api, useMe } from '../lib/session.tsx';
import type { Session, UserRow } from '../lib/types.ts';
import { Badge, Button, Empty, ErrorState, IconButton, Loading, Page, Segmented, Select, useMedia } from '../ui/kit.tsx';

/** Pantalla de un teléfono corriente y el borde que la rodea. */
const W = 390, H = 800, EDGE = 12;
const close = (token: string) => { void fetch(`${SERVER}/v1/auth/logout`, { method: 'POST', keepalive: true, headers: { authorization: `Bearer ${token}` } }).catch(() => undefined); };
/** Primero los que lo usan en el teléfono: conductores y proveedores. */
const ORDER: UserRow['role'][] = ['CONDUCTOR', 'PROVEEDOR', 'OPERADOR', 'FINANZAS'], rank = (u: UserRow) => ORDER.indexOf(u.role);
export const viewable = (users: readonly UserRow[]): UserRow[] => users.filter((u) => u.active && u.role !== 'ADMIN').toSorted((a, b) => rank(a) - rank(b) || a.fullName.localeCompare(b.fullName, 'es'));

function Phone({ userId, name, head, app = false }: { userId: string; name: string; head: ReactNode; /** La app Android del conductor, en lugar de la web. */ app?: boolean }) {
  const [session, setSession] = useState<Session | null>(null), [error, setError] = useState<unknown>(null), [ended, setEnded] = useState(false), [turn, setTurn] = useState(0);
  const box = useRef<HTMLDivElement>(null), [scale, setScale] = useState(0);
  useEffect(() => {
    let on = true, token: string | null = null;
    setSession(null); setError(null); setEnded(false);
    api.post<Session>(`/users/${userId}/preview`).then((s) => { if (on) { token = s.token; setSession(s); } else close(s.token); }, (e: unknown) => { if (on) setError(e); });
    return () => { on = false; if (token) close(token); };
  }, [userId, turn]);
  useEffect(() => {
    const el = box.current!, fit = () => setScale(Math.min(1, el.clientWidth / (W + EDGE * 2), el.clientHeight / (H + EDGE * 2)));
    const ro = new ResizeObserver(fit); ro.observe(el); fit();
    return () => ro.disconnect();
  }, []);
  // La sesión se le da al marco antes de que empiece a cargar.
  const mount = useCallback((el: PreviewFrame | null) => { if (!el || !session) return; el.vista = session; return onPreviewEnded(el, () => setEnded(true)); }, [session]);
  const reopen = () => setTurn((n) => n + 1);
  return (
    <section aria-label={name} className="flex min-h-0 min-w-0 flex-1 flex-col items-center gap-3">
      <header className="flex min-h-9 max-w-full items-center gap-2">{head}<IconButton label="Recargar" onClick={reopen}><RotateCw size={16} aria-hidden /></IconButton></header>
      <div ref={box} className="grid min-h-0 w-full flex-1 justify-items-center overflow-hidden">
        <div style={{ width: (W + EDGE * 2) * scale, height: (H + EDGE * 2) * scale }}>
          <div className="origin-top-left rounded-[52px] bg-brand-900" style={{ width: W + EDGE * 2, height: H + EDGE * 2, padding: EDGE, transform: `scale(${scale})` }}>
            <div className="grid h-full w-full overflow-hidden rounded-[40px] bg-page">
              {error ? <div className="self-center"><ErrorState error={error} retry={reopen} /></div>
                : ended ? <div className="self-center"><Empty icon={<Smartphone size={20} />} title="La vista venció"><Button kind="primary" onClick={reopen}>Abrir de nuevo</Button></Empty></div>
                : session ? <iframe key={session.token} ref={mount} src={app ? '/telefono.html' : '/'} title={`Vista móvil: ${name}`} allow="geolocation 'none'" className="h-full w-full border-0" />
                : <div className="self-center"><Loading /></div>}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function PhoneView() {
  const me = useMe(), users = useCatalog('users'), [params, setParams] = useSearchParams(), both = useMedia('(min-width: 760px)'), [side, setSide] = useState<'admin' | 'usuario'>('usuario');
  const list = viewable(users.data ?? []), user = list.find((u) => u.id === params.get('cuenta')) ?? list[0];
  return (
    <Page title="Vista móvil" right={<><Badge tone="brand">Solo lectura</Badge>{!both && <Segmented label="Teléfono" value={side} options={[{ value: 'usuario', label: 'Usuario' }, { value: 'admin', label: 'Administrador' }]} onChange={setSide} />}</>}>
      <div className="mx-auto flex min-h-0 w-full max-w-[1000px] flex-1 gap-6">
        {(both || side === 'admin') && <Phone key="admin" userId={me.id} name={ROLE.ADMIN} head={<h2 className="text-sm font-semibold text-ink-900">{ROLE.ADMIN}</h2>} />}
        {(both || side === 'usuario') && (user
          ? <Phone key="usuario" userId={user.id} name={user.fullName} app={user.role === 'CONDUCTOR'} head={<>{user.role === 'CONDUCTOR' && <Badge tone="amber">Viaje simulado</Badge>}<Select aria-label="Cuenta" className="min-w-0 !w-auto max-w-[280px] font-semibold" value={user.id} onChange={(e) => setParams({ cuenta: e.target.value }, { replace: true })}
            options={list.map((u) => ({ value: u.id, label: `${u.fullName} · ${ROLE[u.role]}` }))} /></>} />
          : <section className="card flex-1 self-start">{users.error ? <ErrorState error={users.error} retry={users.refetch} /> : users.data ? <Empty title="Sin cuentas de usuario" icon={<Smartphone size={20} />} /> : <Loading />}</section>)}
      </div>
    </Page>
  );
}
