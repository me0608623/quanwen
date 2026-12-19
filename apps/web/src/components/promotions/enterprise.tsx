'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Building2 } from 'lucide-react';
import { api } from '@/lib/api';
import { extractApiError } from '@/lib/extract-error';

export type Enterprise = {
  id: string;
  name: string;
  registration: string;
  contact: string;
  website: string;
  status: 'pending' | 'approved' | 'rejected' | 'revoked';
  reason: string | null;
  createdAt: string;
  reviewedAt: string | null;
};
export type Account = { enterprise: Enterprise | null; balance: number; unitPrice: number };
export const states = { pending: '待審核', approved: '已認證', rejected: '未通過', revoked: '已撤銷' };
export const field = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900';
export const action = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold disabled:opacity-50';

export function EnterprisePanel({ account }: { account: Account }) {
  const { enterprise: row, balance, unitPrice } = account;
  const cache = useQueryClient();
  const [notice, setNotice] = useState('');
  const submit = useMutation({
    mutationFn: (values: Record<string, FormDataEntryValue>) => api.post('/promotions/enterprise', values),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['promotions'] }),
    onError: err => setNotice(extractApiError(err, '申請失敗，請稍後重試。')),
  });
  const apply = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setNotice('');
    if (!submit.isPending) submit.mutate(Object.fromEntries(new FormData(e.currentTarget)));
  };
  const verified = row?.status === 'approved';
  const Icon = verified ? BadgeCheck : Building2;
  return (
    <section className="rounded-xl border bg-white p-5 text-sm sm:p-6" aria-label="企業認證">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Icon aria-hidden className="shrink-0 text-teal-700" size={26} />
          <div className="min-w-0">
            <h2 className="break-all text-base font-semibold">{row?.name ?? '申請企業認證'}</h2>
            <p className="mt-1 text-sm text-teal-800" role="status">{row ? '企業認證 · ' + states[row.status] : '管理員核准後即可建立廣告'}</p>
          </div>
        </div>
        <div className="text-sm text-slate-600">可用點數 <strong className="text-xl tabular-nums text-slate-900">{balance.toLocaleString('zh-TW')}</strong> 點</div>
      </div>
      <p className="mt-4 border-t pt-3 leading-6 text-slate-600">
        每次有效點擊 {unitPrice} 點。同帳號同一廣告每天只計費一次，曝光和交卷不另收費。預覽站使用測試點數。
      </p>
      {verified && <p className="mt-1 break-all text-slate-600">認證官網 · {row.website}</p>}
      {row?.reason && <p className="mt-3 break-words rounded-lg bg-amber-50 p-3 text-amber-900">審核說明 · {row.reason}</p>}
      {row?.status === 'pending' && <p className="mt-3 break-all text-slate-700">已送出申請，請等待管理員核對企業登記與聯絡資料。重新整理可查看結果。</p>}
      {!verified && row?.status !== 'pending' && (
        <form className="mt-5 space-y-4" onSubmit={apply}>
          <p className="text-sm text-slate-600">請使用測試資料。核准後，企業名稱會直接顯示在廣告上，其餘認證資料不會提供給填答者。</p>
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <label className="min-w-0 font-medium">企業登記名稱<input aria-label="企業登記名稱" required name="name" className={field} minLength={2} maxLength={40} defaultValue={row?.name} /></label>
            <label className="min-w-0 font-medium">統一編號<input aria-label="統一編號" required name="registration" className={field} inputMode="numeric" pattern="[0-9]{8}" maxLength={8} placeholder="8 位數字" defaultValue={row?.registration} /></label>
            <label className="min-w-0 font-medium">企業官網<input aria-label="企業官網" required name="website" type="url" className={field} pattern="https://.+" placeholder="https://example.com" maxLength={500} defaultValue={row?.website} /></label>
            <label className="min-w-0 font-medium">企業聯絡信箱<input aria-label="企業聯絡信箱" required name="contact" type="email" className={field} maxLength={254} defaultValue={row?.contact} /></label>
          </div>
          {notice && <p role="alert" className="text-red-700">{notice}</p>}
          <button type="submit" className={action + ' bg-[#126b8a] text-white'} disabled={submit.isPending}>
            {submit.isPending ? '送出中…' : row ? '重新送審' : '送出認證申請'}
          </button>
        </form>
      )}
    </section>
  );
}
