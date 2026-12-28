import { useRef, useState, type FormEvent } from 'react';
import { login, sessionExpired } from '../lib/session.tsx';
import { Button, ErrorState, Field, Input, Notice } from '../ui/kit.tsx';
import { useCascade } from '../ui/motion.tsx';

export function Login() {
  const [user, setUser] = useState(''), [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(null);
  const box = useRef<HTMLDivElement>(null);
  useCascade(box, 0);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try { await login(user, password); } catch (x) { setError(x); setPassword(''); setBusy(false); }
  };
  return (
    <main className="grid h-dvh place-items-center overflow-auto p-4">
      <div ref={box} className="panel w-full max-w-sm p-8">
        <img data-a src="/logo-alas.png" alt="ALAS" className="h-7 w-auto" />
        <h1 data-a className="title mb-6 mt-6 text-[40px] leading-none">Fleet</h1>
        {sessionExpired() && error === null && <div className="mb-3"><Notice>Tu sesión venció.</Notice></div>}
        <form onSubmit={(e) => { void submit(e); }} className="space-y-3.5">
          <div data-a><Field label="Usuario" required><Input value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" autoCapitalize="none" autoFocus /></Field></div>
          <div data-a><Field label="Contraseña" required><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></Field></div>
          {error !== null && <ErrorState compact error={error} />}
          <div data-a><Button type="submit" kind="primary" busy={busy} disabled={!user.trim() || !password} className="w-full">Ingresar</Button></div>
        </form>
      </div>
    </main>
  );
}
