import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Eye, EyeOff, LoaderCircle, Plus, X } from 'lucide-react';
import { initials } from '../lib/format.ts';
import { opensDark } from '../lib/mapview.ts';
import { homeFor } from '../lib/perms.ts';
import { askToSave, dontAsk, findProfile, freeTone, readProfiles, removeProfile, saveProfile, TONES, type Profile } from '../lib/profiles.ts';
import { login, sessionExpired } from '../lib/session.tsx';
import type { Session } from '../lib/types.ts';
import { cx, ErrorState, IconButton, Notice } from '../ui/kit.tsx';
import { gsap, reduced, useGSAP } from '../ui/motion.tsx';
import { startParaguay, type Scene } from '../ui/paraguay-map.ts';

/** En el teléfono el mapa va arriba; en la computadora, al costado. */
const place = (w: number, h: number) => (w < 768 ? { cx: w / 2, cy: Math.max(120, (h - 430) / 2 + 6), size: Math.min(w * 0.86, Math.max(220, h - 490)) }
  : h > w ? { cx: w / 2, cy: h * 0.27, size: Math.min(w * 0.78, h * 0.44) }
  : { cx: w < 1000 ? w * 0.72 : Math.max(w * 0.68, 480 + (w - 480) / 2), cy: h * 0.5, size: Math.min(h * 0.84, Math.max((w - 540) * 0.9, w * 0.42)) });

const Avatar = ({ name, tone, className, ...p }: { name: string; tone: number; className?: string; 'data-cara'?: string }) => <span aria-hidden {...p} data-tono={tone} className={cx('perfil-cara', className)}>{initials(name)}</span>;
const Title = ({ children }: { children: ReactNode }) => <h1 data-a className="mb-6 text-[17px] font-normal leading-tight text-ink-700 max-md:mb-5">{children}</h1>;

/** Lo que se abre después de ingresar se va bajando mientras se escribe la contraseña. */
let warmed = false;
const warm = () => { if (warmed) return; warmed = true; for (const load of [() => import('./Control.tsx'), () => import('../map/index.ts'), () => import('../map/truck-layer.ts')]) load().catch(() => { warmed = false; }); };

/** `perfiles`: elegir quién. `clave`: el elegido pone su contraseña. `ingreso`: usuario y contraseña. `guardar`: ya entró, ¿queda en este equipo? */
type Step = 'perfiles' | 'clave' | 'ingreso' | 'guardar';

export function Login() {
  const [saved, setSaved] = useState(readProfiles), [step, setStep] = useState<Step>(() => (readProfiles().length ? 'perfiles' : 'ingreso')), [who, setWho] = useState<Profile | null>(null), [editing, setEditing] = useState(false);
  const [user, setUser] = useState(''), [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(null), [shown, setShown] = useState(false), [caps, setCaps] = useState(false);
  const root = useRef<HTMLElement>(null), canvas = useRef<HTMLCanvasElement>(null), card = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null), form = useRef<HTMLFormElement>(null), scene = useRef<Scene | null>(null);
  const answer = useRef<((save: boolean) => void) | null>(null), before = useRef<{ height: number; face: DOMRect | null } | null>(null), tone = useRef(0);
  tone.current = who?.tone ?? 0;

  useEffect(() => { const n = (scene.current = startParaguay(canvas.current!, place)); return () => { n.stop(); scene.current = null; }; }, []);
  useGSAP(() => {
    if (reduced()) return;
    gsap.timeline({ defaults: { ease: 'expo.out' } })
      .from('[data-a]', { y: 16, opacity: 0, duration: 0.7, stagger: 0.07, clearProps: 'opacity,transform' }, 0.3);
  }, { scope: root });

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
    gsap.from(body.current!.querySelectorAll('[data-a]'), { y: 12, opacity: 0, duration: 0.5, stagger: 0.045, delay: 0.05, ease: 'expo.out', clearProps: 'opacity,transform' });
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

  const open = (next: Step, p: Profile | null, face?: Element | null) => { setWho(p); setUser(p?.username ?? ''); setPassword(''); setError(null); setShown(false); setCaps(false); setEditing(false); go(next, face); };
  const remove = (p: Profile) => { const next = removeProfile(p.username); setSaved(next); if (!next.length) open('ingreso', null); };
  /** Ya adentro. Al que es nuevo en este equipo se le ofrece quedar guardado; la sesión espera su respuesta. */
  const ready = async ({ user: me }: Session) => {
    const known = findProfile(me.username);
    if (known) saveProfile({ ...known, name: me.fullName });
    else if (askToSave(me.username)) {
      setWho({ username: me.username, name: me.fullName, tone: freeTone() }); setBusy(false); scene.current?.hurry(false); go('guardar');
      const save = await new Promise<boolean>((done) => { answer.current = done; });
      if (save) saveProfile({ username: me.username, name: me.fullName, tone: tone.current }); else dontAsk(me.username);
    }
    if (reduced() || document.hidden) return;
    const map = location.pathname === '/' && homeFor(me.role) === '/';
    if (map) scene.current?.dive(opensDark()); else scene.current?.leave();
    gsap.to(card.current, { y: -14, scale: 0.98, opacity: 0, duration: 0.32, ease: 'power2.in' });
    // El panel se arma con el velo ya puesto: el acercamiento termina encima.
    await new Promise((done) => setTimeout(done, map ? 620 : 460));
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !user.trim() || !password) return;
    setBusy(true); setError(null); setShown(false); scene.current?.hurry(true);
    try { await login(user, password, ready); } catch (x) { setError(x); setPassword(''); setBusy(false); scene.current?.hurry(false); }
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
          <label><span>Contraseña{caps && <em>Mayúsculas activadas</em>}</span><input name="password" type={shown ? 'text' : 'password'} value={password} onChange={(e) => { warm(); setPassword(e.target.value); }} onKeyDown={onKey} onKeyUp={onKey} onBlur={() => setCaps(false)} required autoComplete="current-password" autoCapitalize="none" spellCheck={false} aria-invalid={bad || undefined} className="!pr-12" /></label>
          <IconButton label={shown ? 'Ocultar contraseña' : 'Mostrar contraseña'} onClick={() => setShown(!shown)} className="absolute -right-2 bottom-0 !bg-transparent !text-ink-500">{shown ? <EyeOff size={18} strokeWidth={1.75} aria-hidden /> : <Eye size={18} strokeWidth={1.75} aria-hidden />}</IconButton>
        </div>
      </div>
      {bad && <div className="mt-3"><ErrorState compact error={error} /></div>}
      <div data-a className="mt-7"><button type="submit" disabled={busy || !user.trim() || !password} aria-busy={busy || undefined} className="entrar"><span>{busy ? 'Ingresando' : 'Ingresar'}</span>{busy ? <LoaderCircle size={17} aria-hidden className="animate-spin" /> : <ArrowRight size={17} strokeWidth={1.75} aria-hidden />}</button></div>
    </form>
  );

  return (
    <main ref={root} className="ingreso relative h-dvh overflow-x-hidden overflow-y-auto">
      <canvas ref={canvas} aria-hidden className="pointer-events-none fixed inset-0 h-full w-full" />
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="fixed bottom-2 right-3 z-10 text-[10px] text-ink-500 hover:text-brand-700 max-md:bottom-[calc(6px+env(safe-area-inset-bottom))]">© OpenStreetMap</a>
      <div className="relative flex min-h-full items-center px-[clamp(32px,8vw,140px)] py-8 md:portrait:items-end md:portrait:justify-center md:portrait:pb-[9vh] max-md:items-end max-md:justify-center max-md:px-7 max-md:pb-[calc(36px+env(safe-area-inset-bottom))] max-md:pt-48">
        <div ref={card} className="ingreso-cara w-full max-w-[340px] max-md:max-w-[420px]">
          <div data-a className="mb-9 flex h-11 items-center gap-4 max-md:mb-7 max-md:gap-3.5">
            <img src="/logo-alas.png" alt="ALAS" width={315} height={100} className="h-[38px] w-auto max-md:h-[34px]" />
            <i aria-hidden className="h-7 w-px bg-brand-700/25" /><span className="text-[33px] font-light leading-none tracking-[-.01em] text-brand-700 max-md:text-[30px]">Fleet</span>
            {step === 'perfiles' && <button type="button" aria-pressed={editing} onClick={() => setEditing(!editing)} className="-mr-2 ml-auto min-h-9 rounded-xl px-2 text-meta font-semibold text-ink-500 transition hover:text-brand-700">{editing ? 'Listo' : 'Editar'}</button>}
            {((step === 'ingreso' && saved.length > 0) || step === 'clave') && <IconButton label="Volver" disabled={busy} onClick={() => open('perfiles', null, step === 'clave' ? null : undefined)} className="-mr-2 ml-auto"><ArrowLeft size={18} aria-hidden /></IconButton>}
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
            {step === 'ingreso' && <><h1 className="sr-only">Ingresar</h1>{fields}</>}
            {step === 'guardar' && who && <section aria-label="Guardar usuario">
              <div className="flex items-center gap-4"><Avatar data-cara="destino" name={who.name} tone={who.tone} className="perfil-chica" />
                <div data-a role="radiogroup" aria-label="Color" className="flex">{Array.from({ length: TONES }, (_, i) => <button key={i} type="button" role="radio" aria-checked={who.tone === i} aria-label={`Color ${i + 1}`} onClick={() => setWho({ ...who, tone: i })} className="perfil-tono"><i data-tono={i} /></button>)}</div></div>
              <h1 data-a className="title mt-5 text-[24px] leading-tight">¿Guardar tu usuario?</h1>
              <p data-a className="mt-1.5 text-body text-ink-600">En este equipo. La contraseña no se guarda.</p>
              <div data-a className="mt-7 flex gap-3"><button type="button" onClick={() => reply(false)} className="entrar entrar-suave">Ahora no</button><button type="button" data-foco="" onClick={() => reply(true)} className="entrar">Guardar</button></div>
            </section>}
          </div>
        </div>
      </div>
    </main>
  );
}
