import { useState } from 'react';
import { Button, Field, Notice, Page, T, useAction, useApp } from '../kit.tsx';

export function Login({ again = false }: { again?: boolean }) {
  const { rt, refresh, back } = useApp();
  const [username, setUsername] = useState(rt.session?.user.username ?? ''), [password, setPassword] = useState('');
  const [busy, run] = useAction();
  const pending = rt.store.pendingCount();
  return (
    <Page title="ALAS FLEET" back={again}>
      {pending > 0 ? <Notice tone="warn">{pending} sin enviar. Entrá para enviarlos.</Notice> : null}
      <Field label="Usuario" value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} autoComplete="username" />
      <Field label="Contraseña" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="current-password" />
      <Button label="Entrar" busy={busy} disabled={!username.trim() || !password} onPress={() => run(async () => { await rt.login(username, password); setPassword(''); refresh(); if (again) back(); })} />
    </Page>
  );
}

export function Privacy() {
  const { rt, refresh } = useApp();
  const [busy, run] = useAction();
  const [out, runOut] = useAction();
  return (
    <Page title="Tu ubicación y tus datos" back={false} footer={<>
      <Button label="Leí y acepto" busy={busy} onPress={() => run(async () => { await rt.acceptPrivacy(); refresh(); })} />
      <Button kind="plain" label="No acepto, cerrar sesión" busy={out} onPress={() => runOut(async () => { await rt.logout(); refresh(); })} />
    </>}>
      <T bold>Qué se registra</T>
      <T>Mientras tenés un viaje en curso: ubicación, velocidad, precisión, hora, nivel de batería y si había internet. También el odómetro y lo que escribas en incidencias y observaciones.</T>
      <T bold>Cuándo</T>
      <T>Solo entre "Iniciar viaje" y "Finalizar viaje", también con la pantalla bloqueada. En ese tiempo vas a ver una notificación fija. Fuera de un viaje la app no guarda tu ubicación.</T>
      <T bold>Para qué</T>
      <T>Para medir los kilómetros, reconocer paradas y calcular el pago al proveedor de transporte. Lo ven las personas autorizadas de ALAS.</T>
      <T bold>Dónde queda</T>
      <T>En este teléfono, cifrado, hasta que el servidor confirma que lo recibió; después se borra del teléfono al cumplirse el plazo de retención.</T>
      <T bold>Tus dudas</T>
      <T>Podés preguntar qué datos tuyos hay o pedir que se corrijan en la oficina de ALAS.</T>
    </Page>
  );
}
