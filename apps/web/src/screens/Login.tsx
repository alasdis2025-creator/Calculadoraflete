import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, LoaderCircle, Plus, X } from 'lucide-react';
import { initials } from '../lib/format.ts';
import { openingView, opensDark } from '../lib/mapview.ts';
import { homeFor } from '../lib/perms.ts';
import { askToSave, dontAsk, findProfile, freeTone, readProfiles, removeProfile, saveProfile, type Profile } from '../lib/profiles.ts';
import { login, sessionExpired } from '../lib/session.tsx';
import type { Session } from '../lib/types.ts';
import { api } from '../lib/session.tsx';
import { LinkDot } from '../ui/LinkDot.tsx';
import { cx, ErrorState, IconButton, Notice } from '../ui/kit.tsx';
import { gsap, reduced, useGSAP } from '../ui/motion.tsx';
import { conceal } from '../ui/entry.ts';
import { ALAS, ARRIVE_ZOOM, startParaguay, type Scene } from '../ui/paraguay-map.ts';

/** En el teléfono el mapa va arriba; en la computadora, al costado. */
const place = (w: number, h: number) => (w < 768 ? { cx: w / 2, cy: Math.max(120, (h - 430) / 2 + 6), size: Math.min(w * 0.86, Math.max(220, h - 490)) }
  : h > w ? { cx: w / 2, cy: h * 0.27, size: Math.min(w * 0.78, h * 0.44) }
  : { cx: w < 1000 ? w * 0.72 : Math.max(w * 0.68, 480 + (w - 480) / 2), cy: h * 0.5, size: Math.min(h * 0.84, Math.max((w - 540) * 0.9, w * 0.42)) });

const Avatar = ({ name, tone, className, ...p }: { name: string; tone: number; className?: string; 'data-cara'?: string }) => <span aria-hidden {...p} data-tono={tone} className={cx('perfil-cara', className)}>{initials(name)}</span>;
const Title = ({ children }: { children: ReactNode }) => <h1 data-a className="mb-7 text-[26px] font-light leading-tight tracking-[-.015em] text-ink-800 max-md:mb-5 max-md:text-[23px]">{children}</h1>;

const idle = () => new Promise<void>((done) => { if ('requestIdleCallback' in window) requestIdleCallback(() => done(), { timeout: 500 }); else setTimeout(done, 50); });
/** Lo que se abre después se baja y se arma acá, de a partes y con el fondo quieto: al ingresar ya está listo y nada se traba. */
let ahead: Promise<void> | null = null;
const prepare = () => (ahead ??= (async () => {
  const [map] = await Promise.all([import('../map/index.ts'), import('./Control.tsx'), import('../map/truck-layer.ts')]);
  if (location.pathname !== '/') return;
  const view = openingView();
  await idle(); await map.warmMap({ ...view, ...ALAS, zoom: ARRIVE_ZOOM });
  const { loadPreviews } = await import('../map/TruckPreview.tsx'), { poiArt } = await import('../map/poi-art.ts');
  await idle(); await loadPreviews(); await idle(); poiArt(view.styleId === 'oscuro');
  if (!reduced()) await rehearse();
})().catch((error: unknown) => { console.error('[ingreso]', error); ahead = null; }));
/** La primera vez en cada equipo la placa prepara sombras, degradados y fundidos justo cuando aparecen, y eso frena el zoom. Acá los dibuja antes, casi invisibles. */
async function rehearse(): Promise<void> {
  const box = document.createElement('div'); box.className = 'ensayo glass'; box.setAttribute('aria-hidden', 'true');
  box.innerHTML = `<div class="velo"><div><i style="background:#E3E9F6;opacity:.5"></i><div class="velo-marca" style="transform:translate(90px,90px)"><i style="opacity:.5;transform:scale(.6)"></i></div></div></div>${['panel', 'panel glass', 'panel bg-brand-600', 'bg-gradient-to-br from-brand-600 to-brand-800 shadow-pill rounded-full', 'rounded-xl bg-brand-600 shadow-pill', 'rounded-full bg-white', 'skeleton'].map((c, i) => `<div class="${c}" style="opacity:${i % 2 ? 1 : 0.6};transform:translate3d(0,${i / 3}px,0) scale(.97);overflow:hidden"><b class="text-brand-700">Gs. 0</b><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 12a8 8 0 1 0 16 0M4 4l9 7"/><circle cx="12" cy="12" r="3" fill="#0D5B83" stroke-dasharray="3 2"/></svg><img src="/logo-alas.png" width="60" alt=""></div>`).join('')}`;
  document.body.append(box);
  await new Promise((done) => setTimeout(done, 450)); box.remove();
}
const greeting = () => { const h = new Date().getHours(); return h < 5 || h >= 19 ? 'Buenas noches' : h < 12 ? 'Buen día' : 'Buenas tardes'; };

/** Entrada en cascada: los bloques suben, las líneas de los campos se trazan y el botón cierra. */
function reveal(box: Element, at = 0): gsap.core.Timeline {
  const all = gsap.timeline({ delay: at, defaults: { ease: 'expo.out' } }), items = box.querySelectorAll('[data-a]'), lines = box.querySelectorAll('.dupla label');
  if (items.length) all.from(items, { y: 18, opacity: 0, duration: 0.8, stagger: 0.06, clearProps: 'opacity,transform' }, 0);
  if (lines.length) all.from(lines, { '--trazo': '0%', duration: 1.1, stagger: 0.1, ease: 'power3.inOut', clearProps: '--trazo' }, 0.05);
  return all;
}

/** `perfiles`: elegir quién. `clave`: el elegido pone su contraseña. `ingreso`: usuario y contraseña. `guardar`: ya entró, ¿queda en este equipo? */
type Step = 'perfiles' | 'clave' | 'ingreso' | 'guardar';

export function Login() {
  const [saved, setSaved] = useState(readProfiles), [step, setStep] = useState<Step>(() => (readProfiles().length ? 'perfiles' : 'ingreso')), [who, setWho] = useState<Profile | null>(null), [editing, setEditing] = useState(false);
  const [user, setUser] = useState(''), [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(null), [shown, setShown] = useState(false), [caps, setCaps] = useState(false);
  const root = useRef<HTMLElement>(null), canvas = useRef<HTMLCanvasElement>(null), card = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null), form = useRef<HTMLFormElement>(null), scene = useRef<Scene | null>(null), button = useRef<HTMLButtonElement>(null), going = useRef(false), center = useRef<() => void>(() => {});
  const answer = useRef<((save: boolean) => void) | null>(null), before = useRef<{ height: number; face: DOMRect | null } | null>(null);

  useEffect(() => { const n = (scene.current = startParaguay(canvas.current!, place, () => prepare().then(() => (reduced() ? undefined : scene.current?.ready(opensDark()))))); return () => { n.stop(); scene.current = null; }; }, []);
  useGSAP(() => {
    if (reduced()) return;
    gsap.timeline({ defaults: { ease: 'expo.out' } })
      .fromTo('[data-logo]', { clipPath: 'inset(-10% 100% -10% 0%)', x: -10 }, { clipPath: 'inset(-10% 0% -10% 0%)', x: 0, duration: 1.1, ease: 'power3.inOut', clearProps: 'clipPath,transform' }, 0.15)
      .from('[data-barra]', { scaleY: 0, duration: 0.6, clearProps: 'transform' }, 0.8)
      .from('[data-letra]', { yPercent: 115, duration: 0.8, stagger: 0.045, clearProps: 'transform' }, 0.85)
      .from('[data-volver]', { opacity: 0, duration: 0.6, clearProps: 'opacity' }, 1.1)
      .add(reveal(body.current!), 0.55);
  }, { scope: root });
  // En el teléfono la pantalla ocupa lo que se ve de verdad: con el teclado abierto se achica, el mapa se retira y el botón queda a mano.
  useLayoutEffect(() => {
    const el = root.current!, v = window.visualViewport, bar = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]'), color = bar?.content;
    const fit = () => {
      const phone = innerWidth < 768, h = v && Math.abs(v.scale - 1) < 0.01 ? v.height : innerHeight;
      el.style.height = phone ? `${h}px` : ''; el.style.top = phone ? `${v?.offsetTop ?? 0}px` : '';
      el.toggleAttribute('data-justo', phone && h < 610);
    };
    fit(); v?.addEventListener('resize', fit); v?.addEventListener('scroll', fit); addEventListener('resize', fit);
    // La franja de la hora toma el color de esta pantalla.
    if (bar) bar.content = '#E3E9F6';
    return () => { v?.removeEventListener('resize', fit); v?.removeEventListener('scroll', fit); removeEventListener('resize', fit); if (bar && color) bar.content = color; };
  }, []);
  // El mapa acompaña apenas al puntero. Solo se corre el lienzo ya dibujado.
  useGSAP((_, safe) => {
    if (reduced() || !window.matchMedia('(pointer: fine)').matches) return;
    const x = gsap.quickTo(canvas.current, 'x', { duration: 1.4, ease: 'power3.out' }), y = gsap.quickTo(canvas.current, 'y', { duration: 1.4, ease: 'power3.out' });
    const move = safe!((e: PointerEvent) => { if (going.current) return; x((0.5 - e.clientX / innerWidth) * 18); y((0.5 - e.clientY / innerHeight) * 14); });
    const back = safe!(() => { x(0); y(0); }); center.current = back;
    window.addEventListener('pointermove', move, { passive: true }); return () => window.removeEventListener('pointermove', move);
  }, []);
  // Mientras se comprueba, el botón se cierra en un círculo; si algo falla, vuelve a abrirse.
  useGSAP(() => {
    const b = button.current; if (!b || reduced()) return;
    const side = busy ? (b.offsetWidth - b.offsetHeight) / 2 : 0, inside = b.querySelectorAll('[data-texto]');
    if (!busy && !b.style.clipPath) return;
    gsap.to(inside, { opacity: busy ? 0 : 1, duration: 0.2, delay: busy ? 0 : 0.2, overwrite: true });
    gsap.fromTo(b, { clipPath: b.style.clipPath || 'inset(0px 0px 0px 0px round 14px)' }, { clipPath: `inset(0px ${side}px 0px ${side}px round ${busy ? 24 : 14}px)`, duration: 0.5, ease: 'expo.out', overwrite: true, ...(busy ? {} : { clearProps: 'clipPath' }) });
  }, { dependencies: [busy] });

  /** Cambia el contenido: el alto acompaña y la cara elegida viaja hasta su lugar. */
  const go = (next: Step, face?: Element | null) => { before.current = { height: card.current!.offsetHeight, face: face?.getBoundingClientRect() ?? null }; setStep(next); };
  useLayoutEffect(() => {
    const from = before.current, box = card.current!; before.current = null;
    if (!from) return;
    if (step === 'clave' || (step === 'ingreso' && window.matchMedia('(pointer: fine)').matches)) box.querySelector<HTMLInputElement>(step === 'clave' ? '[name="password"]' : 'input')?.focus({ preventScroll: true });
    if (step === 'perfiles' || step === 'guardar') box.querySelector<HTMLElement>('[data-foco]')?.focus({ preventScroll: true });
    if (reduced()) return;
    gsap.killTweensOf(box);
    gsap.fromTo(box, { height: from.height }, { height: box.scrollHeight, duration: 0.5, ease: 'expo.out', clearProps: 'height' });
    reveal(body.current!, 0.04);
    const face = body.current!.querySelector('[data-cara="destino"]');
    if (!face) return;
    const to = face.getBoundingClientRect();
    gsap.from(face, from.face ? { x: from.face.left - to.left, y: from.face.top - to.top, scale: from.face.width / to.width, transformOrigin: '0 0', duration: 0.6, ease: 'expo.out', clearProps: 'transform' } : { scale: 0.6, opacity: 0, duration: 0.7, ease: 'back.out(1.6)', clearProps: 'transform,opacity' });
  }, [step]);
  useGSAP(() => {
    if (error === null) return;
    form.current?.querySelector<HTMLInputElement>('[name="password"]')?.focus();
    if (!reduced()) gsap.fromTo(form.current, { x: 0 }, { keyframes: { x: [0, -9, 8, -5, 3, 0] }, duration: 0.45, ease: 'none', clearProps: 'transform' });
  }, [error]);

  // Para el puntito: pregunta al entrar y cada tanto.
  useEffect(() => { const ask = () => { if (!document.hidden && !going.current) void api.get('/health').catch(() => undefined); }; ask(); const t = setInterval(ask, 15_000); return () => clearInterval(t); }, []);
  const open = (next: Step, p: Profile | null, face?: Element | null) => { setWho(p); setUser(p?.username ?? ''); setPassword(''); setError(null); setShown(false); setCaps(false); setEditing(false); go(next, face); };
  const remove = (p: Profile) => { const next = removeProfile(p.username); setSaved(next); if (!next.length) open('ingreso', null); };
  /** Ya adentro. Al que es nuevo en este equipo se le ofrece quedar guardado; la sesión espera su respuesta. */
  const ready = async ({ user: me }: Session) => {
    const known = findProfile(me.username);
    if (known) saveProfile({ ...known, name: me.fullName });
    else if (askToSave(me.username)) {
      const profile: Profile = { username: me.username, name: me.fullName, tone: freeTone() };
      setWho(profile); setBusy(false); scene.current?.hurry(false); go('guardar');
      const save = await new Promise<boolean>((done) => { answer.current = done; });
      if (save) saveProfile(profile); else dontAsk(me.username);
    }
    ahead = null;
    const map = !reduced() && !document.hidden && location.pathname === '/' && homeFor(me.role) === '/';
    if (!map) void import('../map/index.ts').then((m) => m.dropMap()).catch(() => undefined);
    if (reduced() || document.hidden) return;
    root.current?.setAttribute('data-ya', ''); // el acercamiento se ve aunque el teclado siga cerrándose
    if (map) scene.current?.dive(); else scene.current?.leave();
    gsap.to(card.current!.querySelectorAll('[data-sale], [data-a]'), { x: -26, opacity: 0, duration: 0.26, stagger: 0.02, ease: 'power2.in', overwrite: true });
    // El panel se arma con el velo ya puesto: el acercamiento termina encima.
    await new Promise((done) => setTimeout(done, map ? 340 : 460));
    if (map) conceal();
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !user.trim() || !password) return;
    if (innerWidth < 768) (document.activeElement as HTMLElement | null)?.blur();
    setBusy(true); setError(null); setShown(false); going.current = true; center.current(); scene.current?.hurry(true); if (!reduced()) void scene.current?.ready(opensDark());
    try { await login(user, password, ready); } catch (x) { setError(x); setPassword(''); setBusy(false); going.current = false; scene.current?.hurry(false); }
  };
  /** La tilde aparece sobre la cara y recién ahí entra. */
  const keep = async () => {
    if (!answer.current) return;
    const mark = body.current?.querySelector('[data-listo]');
    if (mark && !reduced() && !document.hidden) await Promise.race([gsap.fromTo(mark, { scale: 0, opacity: 1 }, { scale: 1, duration: 0.42, ease: 'back.out(2.2)', overwrite: true }).then(), new Promise((done) => setTimeout(done, 600))]);
    reply(true);
  };
  const reply = (save: boolean) => { answer.current?.(save); answer.current = null; };
  const onKey = (e: KeyboardEvent) => setCaps(e.getModifierState('CapsLock'));

  const bad = error !== null;
  const fields = (
    <form ref={form} onSubmit={(e) => { void submit(e); }}>
      <div data-a data-mal={bad || undefined} className="dupla">
        {step === 'clave'
          ? <input type="text" name="username" value={user} readOnly hidden autoComplete="username" />
          : <label><span>Usuario</span><input name="username" value={user} onChange={(e) => setUser(e.target.value)} required autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus={window.matchMedia('(pointer: fine)').matches} aria-invalid={bad || undefined} /></label>}
        <div className="relative">
          <label><span>Contraseña{caps && <em>Mayúsculas activadas</em>}</span><input name="password" type={shown ? 'text' : 'password'} value={password} onChange={(e) => { void prepare(); setPassword(e.target.value); }} onKeyDown={onKey} onKeyUp={onKey} onBlur={() => setCaps(false)} required autoComplete="current-password" autoCapitalize="none" spellCheck={false} aria-invalid={bad || undefined} className="!pr-12" /></label>
          <IconButton label={shown ? 'Ocultar contraseña' : 'Mostrar contraseña'} onClick={() => setShown(!shown)} className="absolute -right-2 bottom-0 !bg-transparent !text-ink-500">{shown ? <EyeOff size={18} strokeWidth={1.75} aria-hidden /> : <Eye size={18} strokeWidth={1.75} aria-hidden />}</IconButton>
        </div>
      </div>
      {bad && <div className="mt-3"><ErrorState compact error={error} /></div>}
      <div data-a className="mt-7"><button ref={button} type="submit" disabled={busy || !user.trim() || !password} aria-busy={busy || undefined} className="entrar"><span data-texto>{busy ? 'Ingresando' : 'Ingresar'}</span><ArrowRight data-texto size={17} strokeWidth={1.75} aria-hidden />{busy && <LoaderCircle size={20} strokeWidth={1.75} aria-hidden className="entrar-gira animate-spin" />}</button></div>
    </form>
  );

  return (
    <main ref={root} className="ingreso relative h-dvh overflow-x-hidden overflow-y-auto max-md:fixed max-md:inset-x-0 max-md:top-0">
      <canvas ref={canvas} aria-hidden className="pointer-events-none fixed inset-0 h-full w-full" />
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="ingreso-fuente fixed bottom-2 right-3 z-10 text-[10px] text-ink-500 hover:text-brand-700 max-md:bottom-[calc(6px+env(safe-area-inset-bottom))]">© OpenStreetMap</a>
      <div className="relative flex min-h-full items-center px-[clamp(32px,8vw,140px)] py-8 md:portrait:items-end md:portrait:justify-center md:portrait:pb-[9vh] max-md:items-end max-md:justify-center max-md:px-7 max-md:pb-[calc(36px+env(safe-area-inset-bottom))] max-md:pt-[calc(24px+env(safe-area-inset-top))]">
        <div ref={card} className="ingreso-cara w-full max-w-[340px] max-md:max-w-[420px]">
          <div data-sale className="mb-10 flex h-11 items-center gap-4 max-md:mb-7 max-md:gap-3.5">
            <img data-logo src="/logo-alas.png" alt="ALAS" width={315} height={100} className="h-[38px] w-auto max-md:h-[34px]" />
            <i data-barra aria-hidden className="h-7 w-px bg-brand-700/25" /><span className="text-[33px] font-light leading-none tracking-[-.01em] text-brand-700 max-md:text-[30px]"><span className="sr-only">Fleet</span><span aria-hidden className="-my-1 flex overflow-hidden py-1">{[...'Fleet'].map((x, i) => <span key={i} data-letra className="block">{x}</span>)}</span></span><LinkDot className="-ml-1.5 mt-2.5 self-center" />
            {step === 'perfiles' && <button data-volver type="button" aria-pressed={editing} onClick={() => setEditing(!editing)} className="-mr-2 ml-auto min-h-9 rounded-xl px-2 text-meta font-semibold text-ink-500 transition hover:text-brand-700">{editing ? 'Listo' : 'Editar'}</button>}
            {((step === 'ingreso' && saved.length > 0) || step === 'clave') && <IconButton data-volver label="Volver" disabled={busy} onClick={() => open('perfiles', null, step === 'clave' ? null : undefined)} className="-mr-2 ml-auto"><ArrowLeft size={18} aria-hidden /></IconButton>}
          </div>
          <div ref={body} key={step}>
            {sessionExpired() && error === null && step !== 'guardar' && <div data-a className="mb-5"><Notice tone="brand">Tu sesión venció.</Notice></div>}
            {step === 'perfiles' && <>
              <Title>¿Quién ingresa?</Title>
              <ul className="grid grid-cols-3 gap-x-3 gap-y-5">
                {saved.map((p, i) => (
                  <li key={p.username} data-a className="relative">
                    <button type="button" data-foco={i ? undefined : ''} disabled={editing} onClick={(e) => open('clave', p, e.currentTarget.firstElementChild)} className="perfil"><Avatar name={p.name} tone={p.tone} /><span className="perfil-nombre" title={p.name}>{p.name}</span></button>
                    {editing && <button type="button" aria-label={`Quitar a ${p.name} de este equipo`} onClick={() => remove(p)} className="perfil-quitar"><X size={14} strokeWidth={2.5} aria-hidden /></button>}
                  </li>
                ))}
                {!editing && <li data-a><button type="button" onClick={() => open('ingreso', null)} className="perfil"><span aria-hidden className="perfil-cara perfil-otro"><Plus size={26} strokeWidth={1.5} /></span><span className="perfil-nombre">Otro</span></button></li>}
              </ul>
            </>}
            {step === 'clave' && who && <>
              <div className="mb-6 flex items-center gap-4"><Avatar data-cara="destino" name={who.name} tone={who.tone} className="perfil-chica" /><div data-a className="min-w-0"><h1 className="title truncate text-[24px] leading-tight">{who.name}</h1><p className="truncate text-meta text-ink-500">{who.username}</p></div></div>
              {fields}
            </>}
            {step === 'ingreso' && <><Title>{greeting()}</Title>{fields}</>}
            {step === 'guardar' && who && <section aria-label="Guardar usuario">
              <div className="flex items-center gap-5">
                <span className="relative flex-none"><Avatar data-cara="destino" name={who.name} tone={who.tone} className="perfil-guardar" /><i data-listo aria-hidden className="perfil-listo"><Check size={15} strokeWidth={3} /></i></span>
                <div data-a className="min-w-0"><p className="title truncate text-[24px] leading-tight">{who.name}</p><p className="mt-0.5 truncate text-meta text-ink-500">{who.username}</p></div>
              </div>
              <div data-a className="perfil-linea" />
              <h1 data-a data-foco="" tabIndex={-1} className="text-[18px] font-medium leading-tight tracking-[-.01em] text-ink-800 outline-none">¿Guardar tu usuario?</h1>
              <p data-a className="mt-1.5 text-body text-ink-600">La próxima vez solo ponés tu contraseña.</p>
              <div data-a className="mt-7"><button type="button" onClick={() => { void keep(); }} className="entrar">Guardar en este equipo</button></div>
              <div data-a className="mt-2"><button type="button" onClick={() => reply(false)} className="entrar entrar-luego">Ahora no</button></div>
            </section>}
          </div>
        </div>
      </div>
    </main>
  );
}
