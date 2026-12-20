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

// Render may need a full cold start. Stay below the preview proxy's 120 s budget.
export const REMINDER_TIMEOUT = 95000;

async function applicationKey() {
  if (navigator.onLine === false) throw new PushSetupError('目前離線，連線後請再儲存推播設定。');
  let encoded: string;
  try {
    const { data } = await api.get<{ publicKey: string }>('/public/tasks/drafts/push-key', { timeout: REMINDER_TIMEOUT });
    encoded = data?.publicKey;
  } catch {
    throw new PushSetupError('未取得推播公鑰。服務可能仍在啟動，請保持連線後再試。');
  }
  if (typeof encoded !== 'string' || !/^[\w-]+$/.test(encoded)) {
    throw new PushSetupError('推播服務回應異常，請重新開啟預覽頁面。');
  }
  const raw = encoded.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(raw), c => c.charCodeAt(0));
}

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

export async function enableDraftPush(progress?: (message: string) => void): Promise<DraftSubscription> {
  const reason = pushUnavailable();
  if (reason) throw new PushSetupError(reason);
  // Keep this first request in the save button's user activation, including on iOS.
  if (Notification.permission !== 'granted' && await withDeadline(
    Notification.requestPermission(), '等待通知權限逾時。請允許通知後重試，或取消勾選手機推播。',
  ) !== 'granted') {
    throw new PushSetupError('未取得通知權限。請允許通知，或取消勾選手機推播。');
  }
  progress?.('正在連線至推播服務。休眠後首次啟動可能需要約一分鐘，請保持頁面開啟。');
  const key = await applicationKey();
  progress?.('正在啟用這部裝置的通知…');
  let manager: PushManager;
  try {
    manager = await withDeadline((async () => {
      await navigator.serviceWorker.register('/draft-reminders-sw.js');
      return (await navigator.serviceWorker.ready).pushManager;
    })(), '通知元件啟動逾時，請重新開啟頁面再試。');
  } catch (err) {
    if (err instanceof PushSetupError) throw err;
    throw new PushSetupError('無法啟動通知元件，請用手機的預設瀏覽器開啟預覽頁面。');
  }
  return withDeadline((async () => {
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
  })(), '推播啟動逾時。請稍後重試，或取消勾選手機推播。').catch(err => {
    if (err instanceof PushSetupError) throw err;
    if (err?.name === 'NotAllowedError') throw new PushSetupError('請在手機及瀏覽器設定中允許券問顯示通知。');
    throw new PushSetupError('這部裝置未能完成推播訂閱。請檢查系統通知設定和網路後再試。');
  });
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
