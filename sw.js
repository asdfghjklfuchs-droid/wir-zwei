// Nur für Push-Mitteilungen. Kein Offline-Cache.
self.addEventListener('push', (e) => {
  let d = { title: 'Wir zwei', body: 'Es gibt Neues.' };
  try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title, { body: d.body, icon: 'icon-192.png' }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window' }).then((w) => (w[0] ? w[0].focus() : clients.openWindow('./'))));
});
