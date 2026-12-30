export async function memberApi<T>(path: string, body?: object): Promise<T> {
  const response = await fetch('/api/v1/' + path, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    signal: AbortSignal.timeout(35000),
    ...(body
      ? {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {}),
  }).catch(() => {
    throw new Error(
      body ? '連線中斷，操作結果未確認。請更新紀錄後再決定是否重試。' : '連線中斷，請稍後重新整理。',
    );
  });
  if (!response.ok)
    throw new Error(
      (
        {
          400: '請確認格式，說明請用 300 字內單行文字，不含聯絡資料或網址。',
          401: '請重新登入。',
          403: '請確認信箱驗證、角色及操作權限。',
          409: '狀態已變更、尚有待處理申請或已達上限，請更新紀錄。',
          429: '操作較頻繁，請稍後重試。',
        } as Record<number, string>
      )[response.status] || '無法取得結果，請先更新紀錄再操作。',
    );
  return response.json();
}
export type Groups = {
  low: number;
  high: number;
  lowCount: number;
  size: number;
} | null;
export type Hub = {
  progress?: MemberProgress;
  enterprise: { name: string; status: string; reason: string | null } | null;
  role: 'respondent' | 'surveyor';
  staff: boolean;
  merchant: boolean;
  balance: number;
  locked: number;
  flags: Record<string, boolean>;
  ledger: { id: string; amount: number; type: string; created: string }[];
  coupons: {
    id: string;
    title: string;
    expires: string;
    code: string | null;
    status: string;
  }[];
  tickets: {
    id: string;
    body: string;
    kind: string;
    created: string;
    reply: string | null;
  }[];
};
export const dateLabel = (value: string) =>
  new Date(value).toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
export type MemberProgress = {
  creator: boolean;
  drafts: number;
  published: number;
  submitted: number;
  pending: number;
  approved: number;
  saved: number;
  score: number;
  thresholds: { amount: number; score: number }[];
  projects: {
    id: string;
    title: string;
    status: 'draft' | 'published' | 'paused' | 'closed';
    completed: number;
    target: number;
    deadline: string | null;
    coupon: string | null;
    expires: string | null;
    issued: number;
    used: number;
    expired: number;
  }[];
};
