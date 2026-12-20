import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';
import { enableDraftPush, pushUnavailable } from './draft-push';

vi.mock('./api', () => ({ api: { get: vi.fn() } }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function browser(permission: NotificationPermission) {
  const keys = { auth: 'test', p256dh: 'public' };
  const endpoint = 'https://fcm.googleapis.com/fcm/send/fixture';
  const device = { endpoint, options: { applicationServerKey: new Uint8Array([1, 2, 3]).buffer },
    toJSON: () => ({ keys, expirationTime: null }) };
  const pushManager = { getSubscription: vi.fn(), subscribe: vi.fn().mockResolvedValue(device) };
  const register = vi.fn();
  const requestPermission = vi.fn().mockResolvedValue('default');
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', { permission, requestPermission });
  vi.stubGlobal('navigator', { serviceWorker: { register, ready: Promise.resolve({ pushManager }) } });
  vi.mocked(api.get).mockResolvedValue({ data: { publicKey: 'AQID' } });
  return { keys, endpoint, requestPermission, device, register, pushManager };
}

it('does not bind or call the API on dismissal, denied permissions or non-standalone iOS', async () => {
  const { requestPermission, register } = browser('default');
  expect(pushUnavailable()).toBeNull();
  expect(requestPermission).not.toHaveBeenCalled();
  await expect(enableDraftPush()).rejects.toThrow(/未取得/);
  expect(requestPermission).toHaveBeenCalledOnce();
  expect(register).not.toHaveBeenCalled();
  browser('denied');
  await expect(enableDraftPush()).rejects.toThrow(/已封鎖/);
  vi.stubGlobal('navigator', { userAgent: 'iPhone' });
  expect(pushUnavailable()).toMatch(/加入主畫面/);
  expect(api.get).not.toHaveBeenCalled();
});

it('uses an existing subscription for the same key and sends only the required fields', async () => {
  const { endpoint, keys, register, pushManager, device } = browser('granted');
  expect(await enableDraftPush()).toEqual({ keys, endpoint });
  expect(register).toHaveBeenCalledWith('/draft-reminders-sw.js');
  expect(pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: new Uint8Array([1, 2, 3]) });
  pushManager.getSubscription.mockResolvedValue(device);
  expect(await enableDraftPush()).toEqual({ keys, endpoint });
  expect(pushManager.subscribe).toHaveBeenCalledOnce();
});

it('replaces by tag, skips expired pushes and only opens the same-origin unfinished page', async () => {
  const listeners = new Map<string, (event: unknown) => void>();
  const showNotification = vi.fn();
  const clients = { matchAll: vi.fn().mockResolvedValue([]), openWindow: vi.fn() };
  runInNewContext(readFileSync('public/draft-reminders-sw.js', 'utf8'), { URL, self: {
    location: { origin: 'https://test.example' }, clients, registration: { showNotification },
    addEventListener: listeners.set.bind(listeners),
  } });
  const fire = async (event: string, expires = 0) => {
    let result: Promise<unknown> | undefined;
    listeners.get(event)!({ data: { json: () => ({ expires, tag: 'xyz', body: '提醒', url: 'https://other.example/' }) },
      notification: { close: vi.fn() }, waitUntil: (p: Promise<unknown>) => { result = p; } });
    await result;
  };
  await fire('push');
  expect(showNotification).not.toHaveBeenCalled();
  await fire('push', Date.now() + 60000);
  expect(showNotification.mock.calls[0][1]).toMatchObject({ tag: 'xyz', renotify: false });
  await fire('notificationclick');
  expect(clients.openWindow).toHaveBeenCalledWith('https://test.example/unfinished');
  const focus = vi.fn();
  clients.matchAll.mockResolvedValue([{ url: 'https://test.example/unfinished', focus }]);
  await fire('notificationclick');
  expect(focus).toHaveBeenCalledOnce();
  expect(clients.openWindow).toHaveBeenCalledOnce();
});

it('lets the editor recover from a stalled browser prompt without a late registration', async () => {
  vi.useFakeTimers();
  const { requestPermission, register } = browser('default');
  let grant!: (value: string) => void;
  requestPermission.mockImplementation(() => new Promise(resolve => { grant = resolve; }));
  const check = expect(enableDraftPush()).rejects.toThrow(/權限逾時/);
  await vi.advanceTimersByTimeAsync(15000);
  await check;
  grant('granted');
  expect(register).not.toHaveBeenCalled();
  expect(api.get).not.toHaveBeenCalled();
});

it('acknowledges only a displayed test push and ignores its supplied URL', async () => {
  const fetch = vi.fn().mockResolvedValue({});
  const showNotification = vi.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValue(undefined);
  const listeners = new Map<string, (event: unknown) => void>();
  runInNewContext(readFileSync('public/draft-reminders-sw.js', 'utf8'), { fetch, self: {
    registration: { showNotification }, addEventListener: listeners.set.bind(listeners),
  } });
  const testId = '11111111-1111-4111-8111-111111111111';
  const fire = (tag: string) => {
    let result!: Promise<unknown>;
    listeners.get('push')!({ data: { json: () => ({ expires: Date.now() + 60000, tag, testId,
      body: '測試', url: 'https://other.example' }) }, waitUntil: (p: Promise<unknown>) => { result = p; } });
    return result;
  };
  await expect(fire('qw-draft-test')).rejects.toThrow('denied');
  await fire('ordinary');
  expect(fetch).not.toHaveBeenCalled();
  await fire('qw-draft-test');
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith('/api/v1/public/tasks/drafts/push-received',
    expect.objectContaining({ body: JSON.stringify({ id: testId }), method: 'POST', redirect: 'error' }));
});

it('waits for the preview cold start without asking twice or subscribing before the key arrives', async () => {
  vi.useFakeTimers();
  const { pushManager, register, endpoint } = browser('granted');
  const progress = vi.fn();
  vi.mocked(api.get).mockImplementationOnce((_url, config) => new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error('request timed out')), config?.timeout ?? 0);
    setTimeout(() => resolve({ data: { publicKey: 'AQID' } }), 65000);
  }));
  const pending = enableDraftPush(progress);
  await vi.advanceTimersByTimeAsync(25000);
  expect(progress).toHaveBeenCalledWith(expect.stringContaining('休眠'));
  expect(register).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(40000);
  await expect(pending).resolves.toMatchObject({ endpoint });
  expect(pushManager.subscribe).toHaveBeenCalledOnce();
  expect(api.get).toHaveBeenCalledOnce();
});

it('distinguishes a sleeping server, worker failure, and denied push subscription', async () => {
  const { pushManager, register } = browser('granted');
  vi.mocked(api.get).mockRejectedValueOnce(new Error('network'));
  await expect(enableDraftPush()).rejects.toThrow(/推播公鑰/);
  register.mockRejectedValueOnce(new Error('unsupported'));
  await expect(enableDraftPush()).rejects.toThrow(/通知元件/);
  pushManager.subscribe.mockRejectedValueOnce({ name: 'NotAllowedError' });
  await expect(enableDraftPush()).rejects.toThrow(/允許券問/);
});

it('displays a reminder once across concurrent delivery and worker restart and acknowledges the right event', async () => {
  const fetch = vi.fn().mockResolvedValue({});
  const active = new Map<string, { data: { id: string } }>();
  const showNotification = vi.fn(async (_title: string, options: { tag: string; data: { id: string } }) => {
    active.set(options.tag, { data: options.data });
  });
  const getNotifications = async ({ tag }: { tag: string }) => active.has(tag) ? [active.get(tag)] : [];
  const worker = () => {
    const listeners = new Map<string, (event: unknown) => void>();
    runInNewContext(readFileSync('public/draft-reminders-sw.js', 'utf8'), { fetch, self: {
      registration: { showNotification, getNotifications }, addEventListener: listeners.set.bind(listeners),
    } });
    return (deliveryId: string) => {
      let result!: Promise<unknown>;
      listeners.get('push')!({ data: { json: () => ({ deliveryId, expires: Date.now() + 30000,
        body: '提醒', tag: 'survey' }) }, waitUntil: (p: Promise<unknown>) => { result = p; } });
      return result;
    };
  };
  const first = worker(), id = '77777777-7777-4777-8777-777777777771';
  await Promise.all([first(id), first(id)]);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][1].body).toBe(JSON.stringify({ id }));
  const restarted = worker();
  await restarted(id);
  expect(showNotification).toHaveBeenCalledOnce();
  await restarted('77777777-7777-4777-8777-777777777772');
  expect(showNotification).toHaveBeenCalledTimes(2);
  expect(active.size).toBe(1);
});
