import type { ReactNode } from 'react';
import { View } from 'react-native';
import type { IconName } from '../art.ts';
import { Badge, Button, Card, Page, T, useAction, useApp } from '../kit.tsx';

const Point = ({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) => <Card><View style={{ flexDirection: 'row', gap: 14 }}><Badge name={icon} /><View style={{ flex: 1, gap: 4 }}><T bold>{title}</T><T soft>{children}</T></View></View></Card>;

export function Privacy() {
  const { rt, refresh } = useApp();
  const [busy, run] = useAction();
  const [out, runOut] = useAction();
  return (
    <Page title="Tu ubicación y tus datos" back={false} footer={<>
      <Button label="Leí y acepto" busy={busy} onPress={() => run(async () => { await rt.acceptPrivacy(); refresh(); })} />
      <Button kind="plain" label="No acepto, cerrar sesión" busy={out} onPress={() => runOut(async () => { await rt.logout(); refresh(); })} />
    </>}>
      <Point icon="ubicacion" title="Qué se registra">Mientras tenés un viaje en curso: ubicación, velocidad, precisión, hora, nivel de batería y si había internet. También lo que escribas en incidencias y observaciones, y el odómetro si la oficina lo pide.</Point>
      <Point icon="reloj" title="Cuándo">Solo entre "Iniciar viaje" y "Finalizar viaje", también con la pantalla bloqueada. En ese tiempo vas a ver una notificación fija. Fuera de un viaje la app no guarda tu ubicación.</Point>
      <Point icon="ruta" title="Para qué">Para medir los kilómetros, reconocer paradas y calcular el pago al proveedor de transporte. Lo ven las personas autorizadas de ALAS.</Point>
      <Point icon="escudo" title="Dónde queda">En este teléfono, cifrado, hasta que el servidor confirma que lo recibió; después se borra del teléfono al cumplirse el plazo de retención.</Point>
      <Point icon="nota" title="Tus dudas">Podés preguntar qué datos tuyos hay o pedir que se corrijan en la oficina de ALAS.</Point>
    </Page>
  );
}
