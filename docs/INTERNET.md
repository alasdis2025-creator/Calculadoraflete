# Abrir el servidor a internet

El servidor escucha solo en su propia PC. Un túnel de Cloudflare lo publica por https con una conexión **de salida**: no se abren puertos.

```
Teléfonos y navegadores ── https ──> Cloudflare ── túnel ──> PC (127.0.0.1) ──> Supabase
```

La dirección del túnel ya muestra el panel completo. Vercel es opcional: es otra puerta al mismo servidor.

## Antes de abrirlo

- Contraseñas largas en todas las cuentas de administrador (Ajustes → Usuarios).
- `DEMO_TOOLS` vacío en `services/api/.env`.
- El servidor instalado para arrancar con Windows: [SERVIDOR.md](SERVIDOR.md).

## 1. El túnel

Hace falta una cuenta de Cloudflare con un dominio adentro.

1. En Cloudflare, crear un túnel y publicar una aplicación: `fleet.<dominio>` → `http://127.0.0.1:<PORT>`.
   **Sin administrador:** `cloudflared tunnel login`, `tunnel create alas-fleet` y `tunnel route dns alas-fleet fleet.<dominio>`; armar un `config.yml` al lado del programa (con `metrics: 127.0.0.1:20240`) y ponerlo en `TUNNEL_CONFIG` de `services/api/.env`. El servidor la prende, la vigila y la levanta si se cae. El paso 2 no hace falta.
2. Instalar `cloudflared` en la PC y registrar el servicio, como administrador, con el comando que muestra Cloudflare. Lleva una clave: no compartirla ni guardarla en Git.
3. Comprobar que `https://fleet.<dominio>/alive` responda `{"ok":true}`.

Un dominio nuevo puede quedar bloqueado unos días por el filtro web de la oficina (Fortinet: "Newly Observed Domain"). Desde otras redes no afecta; lo destraba IT o la revisión de FortiGuard.

La red tiene que dejar salir a `region1.v2.argotunnel.com` y `region2.v2.argotunnel.com`, puerto 7844, TCP y UDP.

## 2. Vercel

1. En `services/api/.env`: `WEB_ORIGINS=https://alasfleet.vercel.app`, y reiniciar el servidor.
2. En Vercel, **Settings → Environment Variables**: `VITE_API_URL` = `https://fleet.<dominio>`, para Production.
3. Volver a publicar. La dirección queda dentro de la página, así que cada cambio pide publicar de nuevo.

El panel habla directo con el servidor, no a través de Vercel: sus reescrituras cortan a los 120 segundos y el mapa en vivo usa una conexión abierta.

El plan Hobby de Vercel es para uso personal o no comercial, según [sus términos](https://vercel.com/legal/terms).

## 3. Los teléfonos

La app Android se arma con `EXPO_PUBLIC_API_URL=https://fleet.<dominio>`.

## Qué no usar

- **Túneles rápidos** (`trycloudflare.com`): son de prueba, cambian de dirección y no admiten la conexión en vivo.
- **Tailscale Funnel** gratis: es para uso no comercial.

## Cortar el acceso

En el panel del Escritorio, **Acceso desde afuera**; con el servicio instalado, detener `cloudflared`. El sistema sigue andando dentro de la PC.

Fuentes, leídas el 29/12/2026: [túnel y puertos](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/tunnel-with-firewall/), [crear un túnel](https://developers.cloudflare.com/tunnel/get-started/), [túneles rápidos](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/), [límites de Vercel](https://vercel.com/docs/limits), [Tailscale](https://tailscale.com/pricing).
