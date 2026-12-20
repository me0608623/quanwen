// Notifications only. Never cache or intercept survey requests.
// Activating a new version here does not change the registration or its subscription.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
const displaying = new Map();
const validId = value => typeof value === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);

async function display(body, tag, test, id) {
  const registration = self.registration;
  const active = id && registration.getNotifications
    ? await registration.getNotifications({ tag }).catch(() => []) : [];
  // A deliberate repeat has a new ID but the same tag, so it replaces the old
  // notification. Parallel deliveries of the same event share one display.
  if (!id || !active.some(notification => notification.data?.id === id)) {
    await registration.showNotification(test ? '券問｜測試推播' : '券問｜未完成問卷提醒', {
      body, tag, icon: '/icon.svg', lang: 'zh-TW', renotify: false, data: id ? { id } : undefined,
    });
  }
  if (id) {
    await fetch('/api/v1/public/tasks/drafts/push-received', {
      method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    }).catch(() => undefined);
  }
}

self.addEventListener('push', event => {
  if (!event.data) return;
  const { body, tag, expires, testId, deliveryId } = event.data.json();
  if (typeof body !== 'string' || typeof tag !== 'string' || !(expires > Date.now())) return;
  const test = tag === 'qw-draft-test' && validId(testId);
  const id = test ? testId : validId(deliveryId) ? deliveryId : null;
  if (!id) return event.waitUntil(display(body, tag, false, null)); // Existing queued notifications.
  if (!displaying.has(id)) {
    displaying.set(id, display(body, tag, test, id).finally(() => displaying.delete(id)));
  }
  event.waitUntil(displaying.get(id));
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
