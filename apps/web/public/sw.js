// Recibe las notificaciones aunque el sistema esté cerrado, y abre el panel aunque el servidor no conteste. No guarda datos: solo la pantalla.
const SHELL = 'alas-panel', PAGE = '/index.html', FILES = ['/logo-alas.png', '/marca-alas.png', '/favicon.png', '/icono-192.png', '/manifest.webmanifest', '/camiones/chico.png', '/camiones/grande.png', '/camiones/abierto.png'];
async function keep() {
  const box = await caches.open(SHELL), get = (u) => fetch(u, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(u); return r; });
  const list = await get('/guardar.json').then((r) => r.json()), page = await get('/');
  // La página va al final: nunca queda una que pida partes que faltan.
  for (const u of list) if (!(await box.match(u))) await box.put(u, await get(u));
  await Promise.all(FILES.map((u) => get(u).then((r) => box.put(u, r)).catch(() => {})));
  await box.put(PAGE, page);
  for (const r of await box.keys()) { const p = new URL(r.url).pathname; if (p.startsWith('/assets/') && !list.includes(p)) await box.delete(r); }
}
let keeping = null;
self.addEventListener('message', (e) => { if (e.data?.keep) e.waitUntil((keeping ??= keep().catch(() => {}).finally(() => { keeping = null; }))); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin || u.pathname.startsWith('/v1')) return;
  const saved = (k) => caches.open(SHELL).then((c) => c.match(k));
  // Primero el servidor, para no quedar en una versión vieja. Si no contesta en 6 segundos, o contesta otro en su lugar, lo guardado.
  if (e.request.mode === 'navigate' && !/\.\w+$/.test(u.pathname)) e.respondWith((async () => {
    try { const r = await fetch(e.request, { signal: AbortSignal.timeout(6_000) }); if (r.ok || r.type === 'opaqueredirect') return r; return (await saved(PAGE)) || r; } catch (x) { const s = await saved(PAGE); if (s) return s; throw x; }
  })());
  else if (u.pathname.startsWith('/assets/')) e.respondWith(saved(u.pathname).then((s) => s || fetch(e.request)));
  else if (FILES.includes(u.pathname)) e.respondWith(fetch(e.request).then((r) => (r.ok ? r : saved(u.pathname).then((s) => s || r)), (x) => saved(u.pathname).then((s) => { if (s) return s; throw x; })));
});
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// Sin los teléfonos de la vista móvil: son marcos dentro de una ventana.
const windows = async () => (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((w) => w.frameType !== 'nested');
// iPhone quita el permiso si una notificación no se muestra.
const strict = /iPhone|iPad|Macintosh/.test(self.navigator.userAgent);

self.addEventListener('push', (e) => {
  let n;
  try { n = e.data.json(); } catch { n = {}; }
  e.waitUntil((async () => {
    // Con el sistema a la vista ya sale el aviso adentro.
    if (!strict && n.tag !== 'activadas' && (await windows()).some((w) => w.focused && w.visibilityState === 'visible')) return;
    // Un viaje que sale o llega queda en la lista sin sonar. Suenan los mensajes y lo urgente.
    const chat = /^(chat|m):|^activadas$/.test(n.tag || '');
    await self.registration.showNotification(n.title || 'ALAS Fleet', {
      body: n.body || '', tag: n.tag || 'alas', renotify: !!n.urgent || chat, silent: !n.urgent && !chat, icon: '/icono-192.png', badge: '/insignia.png', lang: 'es', data: { url: n.url || '/' },
      requireInteraction: !!n.urgent, ...(n.urgent ? { vibrate: [300, 150, 300] } : chat ? { vibrate: [60] } : {}),
    });
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  // Solo direcciones de este mismo sistema.
  const at = new URL(e.notification.data?.url || '/', self.location.origin), url = at.origin === self.location.origin ? at.pathname + at.search : '/';
  e.waitUntil((async () => {
    const open = (await windows())[0];
    if (!open) return self.clients.openWindow(url);
    await open.focus();
    open.postMessage({ go: url });
  })());
});
