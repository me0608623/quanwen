// Notifications only. Never cache or intercept survey requests.
self.addEventListener('push', event => {
  if (!event.data) return;
  const { body, tag, expires, testId } = event.data.json();
  if (typeof body !== 'string' || typeof tag !== 'string' || !(expires > Date.now())) return;
  event.waitUntil((async () => {
    const test = tag === 'qw-draft-test' && typeof testId === 'string' && /^[a-f0-9-]{36}$/.test(testId);
    await self.registration.showNotification(test ? '券問｜測試推播' : '券問｜未完成問卷提醒', {
      body, tag, icon: '/icon.svg', lang: 'zh-TW', renotify: false,
    });
    // Acknowledge only successful test displays, never ordinary reminders.
    if (test) {
      await fetch('/api/v1/public/tasks/drafts/push-received', {
        method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: testId }),
      }).catch(() => undefined);
    }
  })());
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
