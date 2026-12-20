import { api } from './api';

export type DraftSubscription = { endpoint: string; keys: { auth: string; p256dh: string } };

export function pushUnavailable() {
  const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (appleMobile && !(navigator as Navigator & { standalone?: boolean }).standalone &&
    !window.matchMedia?.('(display-mode: standalone)').matches) {
    return '請先將券問加入主畫面，再從主畫面開啟（iOS 或 iPadOS 16.4 以上）。';
  }
  if (!window.isSecureContext || !navigator.serviceWorker || !window.PushManager || !window.Notification) {
    return '此瀏覽器無法接收推播，請改用支援通知的瀏覽器。';
  }
  if (Notification.permission === 'denied') return '通知權限已封鎖，請先在網站設定中允許通知。';
  return null;
}

export class PushSetupError extends Error {}

async function withDeadline<T>(work: Promise<T>, message: string) {
  let timer: number | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(new PushSetupError(message)), 15000);
    })]);
  } finally {
    window.clearTimeout(timer);
  }
}

export async function enableDraftPush(): Promise<DraftSubscription> {
  const reason = pushUnavailable();
  if (reason) throw new PushSetupError(reason);
  // Keep this first request in the save button's user activation, including on iOS.
  if (Notification.permission !== 'granted' && await withDeadline(
    Notification.requestPermission(), '等待通知權限逾時。請允許通知後重試，或取消勾選手機推播。',
  ) !== 'granted') {
    throw new PushSetupError('未取得通知權限。請允許通知，或取消勾選手機推播。');
  }
  const { data } = await api.get<{ publicKey: string }>('/public/tasks/drafts/push-key', { timeout: 12000 });
  const raw = data.publicKey.replace(/-/g, '+').replace(/_/g, '/');
  const key = Uint8Array.from(atob(raw), c => c.charCodeAt(0));
  return withDeadline((async () => {
    await navigator.serviceWorker.register('/draft-reminders-sw.js');
    const registration = await navigator.serviceWorker.ready;
    const manager = registration.pushManager;
    let current = await manager.getSubscription();
    if (current?.options.applicationServerKey) {
      const saved = new Uint8Array(current.options.applicationServerKey);
      if (saved.length !== key.length || saved.some((b, i) => b !== key[i])) {
        await current.unsubscribe();
        current = null;
      }
    }
    const sub = current ?? await manager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const keys = sub.toJSON().keys;
    if (!keys?.auth || !keys.p256dh) throw new PushSetupError('無法取得推播訂閱，請稍後再試。');
    return { endpoint: sub.endpoint, keys: { auth: keys.auth, p256dh: keys.p256dh } };
  })(), '推播啟動逾時。請稍後重試，或取消勾選手機推播。');
}

// Never initiate a permission prompt or replace another device during a test.
export async function currentPushDevice() {
  const reason = pushUnavailable();
  if (reason) throw new PushSetupError(reason);
  if (Notification.permission !== 'granted') return null;
  const existing = await withDeadline((async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    return reg?.pushManager.getSubscription();
  })(), '讀取推播訂閱逾時，請稍後再試。');
  if (!existing) return null;
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(existing.endpoint));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}
