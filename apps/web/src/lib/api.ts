import { sessionOwner } from './session-owner';
import { ensurePreview, previewClient } from './preview-ready';
import { nearbyPosition } from './nearby';
import axios from 'axios';
import { getToken, removeToken } from './token';

export const api = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1',
  withCredentials: true,
});

// 不把帳號識別資料送到伺服器，僅用來攔截跨帳號遲到的回應。
const requestOwners = new WeakMap<object, string | null>();

// 自動附 JWT
api.interceptors.request.use(async (config) => {
  const token = getToken();
  requestOwners.set(config, sessionOwner());
  if (previewClient() && (config.method === 'get' || config.url === '/tasks/visit' ||
      config.url === '/tasks/drafts' || config.url === '/public/tasks/drafts')) {
    const ready = await ensurePreview();
    if (token !== getToken()) throw new axios.CanceledError('Session changed');
    if (!ready) throw new Error('預覽服務暫時無法連線');
  }
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  const location = nearbyPosition();
  if (location && (config.url === '/promotions/serve' || /^\/tasks(?:$|\/(?:category-counts|[a-f\d-]{36}(?:\/(?:draft|submit))?)$)/i.test(config.url ?? ''))) {
    config.headers['x-qw-position'] = JSON.stringify(location);
  }
  return config;
});

// 統一處理 401 → 登出
// 只有「本來有 token 但後端拒絕」才視為 session expired 並跳回登入。
// 無 token 的 401（訪客訪問公開頁面觸發的 useMe）直接 reject，不跳轉。
api.interceptors.response.use(
  (res) => {
    if (requestOwners.has(res.config) && requestOwners.get(res.config) !== sessionOwner()) {
      throw new axios.CanceledError('Session changed');
    }
    return res;
  },
  (err) => {
    if (
      err.response?.status === 401 &&
      typeof window !== 'undefined' &&
      !window.location.pathname.startsWith('/auth/')
    ) {
      // 訪客或前一個帳號的請求可能在重新登入後才回傳 401。
      const currentToken = getToken();
      if (currentToken && err.config?.headers?.get?.('Authorization') === `Bearer ${currentToken}`) {
        removeToken();
        window.location.href = '/auth/login?expired=1';
      }
    }
    return Promise.reject(err as Error);
  },
);
