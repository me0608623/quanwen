'use client';

import { PilotAdmin } from '@/components/promotions/pilot-admin';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMe } from '@/hooks/use-auth';
import { api } from '@/lib/api';
import { extractApiError } from '@/lib/extract-error';
import { type Enterprise, action, field, states } from '@/components/promotions/enterprise';

type Review = Enterprise & { self: boolean };
type Decision = Exclude<Enterprise['status'], 'pending'>;
const buttons = { approved: '核准認證', rejected: '退回補件', revoked: '撤銷認證' };

function ReviewItem({ row }: { row: Review }) {
  const [choice, setChoice] = useState<Decision>();
  const [reason, setReason] = useState('');
  const cache = useQueryClient();
  const review = useMutation({
    mutationFn: (status: Decision) => api.post('/promotions/enterprise/reviews/' + row.id, { status, reason: reason.trim() }),
    onSuccess: async () => {
      setChoice(undefined);
      setReason('');
      await cache.invalidateQueries({ queryKey: ['promotions'] });
    },
  });
  return (
    <article className="space-y-3 rounded-xl border bg-white p-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="break-all text-lg font-semibold">{row.name}</h2>
        <span className="rounded-md bg-slate-100 px-2 py-1 font-medium">{states[row.status]}</span>
      </div>
      <dl className="grid gap-3 text-slate-800 sm:grid-cols-2">
        {[
          ['統一編號', row.registration], ['申請日期', new Date(row.createdAt).toLocaleDateString('zh-TW')],
          ['官網', row.website], ['聯絡信箱', row.contact],
        ].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-slate-500">{label}</dt>
          <dd className="mt-0.5 break-all">{value}</dd></div>)}
      </dl>
      {row.reason && <p className="break-all">審核說明 · {row.reason}</p>}
      {row.self ? <p>請由其他管理員審核。</p> : (row.status === 'pending' || row.status === 'approved') && (
        choice ? <form className="space-y-3 border-t pt-3" onSubmit={e => { e.preventDefault(); review.mutate(choice); }}>
          {choice === 'approved' ? <p>請確認已核對企業身分與申請人的授權。通過後即可投放廣告。</p> : <>
            {choice === 'revoked' && <p>撤銷後會立即停止此企業所有廣告。</p>}
            <label className="block">審核原因<textarea aria-label="審核原因" className={field} value={reason} onChange={e => setReason(e.target.value)} required maxLength={240} /></label>
          </>}
          <div className="flex flex-wrap gap-2">
            <button className={action + ' bg-[#126b8a] text-white'} disabled={review.isPending || (choice !== 'approved' && !reason.trim())}>確認{buttons[choice]}</button>
            <button className={action + ' border'} type="button" disabled={review.isPending} onClick={() => { setChoice(undefined); setReason(''); review.reset(); }}>取消</button>
          </div>
          {review.isError && <p role="alert" className="text-red-700">{extractApiError(review.error)}</p>}
        </form> : <div className="flex flex-wrap gap-2">
          {row.status === 'pending' ? <>
            <button className={action + ' bg-[#126b8a] text-white'} onClick={() => setChoice('approved')}>核准認證</button>
            <button className={action + ' border'} onClick={() => setChoice('rejected')}>退回補件</button>
          </> : <button className={action + ' border text-red-700'} onClick={() => setChoice('revoked')}>撤銷認證</button>}
        </div>
      )}
    </article>
  );
}

export default function EnterpriseReviews() {
  const { data: me } = useMe();
  const [pendingOnly, setPendingOnly] = useState(false);
  const queue = useQuery({
    queryKey: ['promotions', 'reviews', me?.id], enabled: me?.role === 'admin',
    queryFn: async () => (await api.get<Review[]>('/promotions/enterprise/reviews')).data,
  });
  const rows = (queue.data ?? []).filter(row => !pendingOnly || row.status === 'pending');
  return (
    <main className="mx-auto max-w-4xl space-y-5 px-4 py-7">
      <Link href="/admin" className="text-sm text-[#126b8a]">← 管理後台</Link>
      <h1 className="text-2xl font-semibold">企業認證審核</h1>
      <p className="text-sm leading-6 text-slate-600">請人工核對公司登記、官網和聯絡信箱，並確認申請人有權代表企業。預覽站只使用虛構資料。</p>
      {me?.role==='admin' && queue.data && <PilotAdmin companies={queue.data} adminId={me.id}/>}
      <div className="flex items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm"><input aria-label="只看待審核" type="checkbox" checked={pendingOnly} onChange={e => setPendingOnly(e.target.checked)} />只看待審核</label>
        <button className={action + ' border'} onClick={() => queue.refetch()}>重新整理</button>
      </div>
      {queue.isError && <p role="alert">載入申請失敗，請確認管理員權限。</p>}
      {queue.isPending && <p>載入中…</p>}
      {queue.isSuccess && !rows.length && <p>沒有符合的認證申請。</p>}
      {rows.map(row => <ReviewItem row={row} key={row.id} />)}
    </main>
  );
}
