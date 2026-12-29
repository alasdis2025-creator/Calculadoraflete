// Recibe las notificaciones aunque el sistema esté cerrado. No guarda páginas ni datos.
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
    await self.registration.showNotification(n.title || 'ALAS Fleet', {
      body: n.body || '', tag: n.tag || 'alas', renotify: true, icon: '/icono-192.png', badge: '/insignia.png', lang: 'es', data: { url: n.url || '/' },
      requireInteraction: !!n.urgent, vibrate: n.urgent ? [400, 150, 400, 150, 400] : [120, 80, 120],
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
