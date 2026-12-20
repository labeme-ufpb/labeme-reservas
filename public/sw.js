/* sw.js — Service worker do LABEME (v11.34/v11.35): só recebe e mostra notificações.
   Não guarda páginas em cache (o site continua sempre buscando a versão mais nova).
   Os avisos chegam pelo Firebase Cloud Messaging, enviados pelo Google Apps Script (apps-script/notificacoes.gs)
   como mensagens "data": { title, body, view, resId, tag }. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : '' }; }
  if (d && d.data && typeof d.data === 'object') d = d.data;               // formato do FCM
  else if (d && d.notification) d = Object.assign({}, d.notification, d.data || {});
  const title = d.title || 'LABEME';
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || '',
    icon: 'assets/icon-192.png',
    badge: 'assets/badge-96.png',
    tag: d.tag || undefined,
    renotify: !!d.tag,
    lang: 'pt-BR',
    data: { view: d.view || '', resId: d.resId || '' }
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const { view = '', resId = '' } = e.notification.data || {};
  const url = new URL('./' + (resId ? '?reserva=' + encodeURIComponent(resId) : '') + (view ? '#' + view : ''), self.registration.scope).href;
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const c = list.find(w => w.url.startsWith(self.registration.scope));
    if (c) {
      try { await c.focus(); } catch (_) {}
      c.postMessage({ type: 'labeme-open', view, resId });
      return;
    }
    await self.clients.openWindow(url);
  })());
});
