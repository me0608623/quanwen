// Notifications only. Never cache or intercept survey requests.
self.addEventListener('push', event => {
  if (!event.data) return;
  const { body, tag, expires } = event.data.json();
  if (typeof body !== 'string' || typeof tag !== 'string' || !(expires > Date.now())) return;
  event.waitUntil(self.registration.showNotification('券問｜未完成問卷提醒', {
    body, tag, icon: '/icon.svg', lang: 'zh-TW', renotify: false,
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL('/unfinished', self.location.origin);
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = tabs.find(tab => tab.url === target.href);
    if (open) return open.focus();
    return self.clients.openWindow(target.href);
  })());
});
