'use client';
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { api } from '@/lib/api';
import { extractApiError } from '@/lib/extract-error';
import { previewOrigin } from '@/lib/preview-origin';

type Row = {
  ref: string;
  amount: number;
  status: string;
  refund: string | null;
  createdAt: string;
  checkedAt: string | null;
};
type Action =
  | { kind: 'start'; amount: number; requestId: string }
  | { kind: 'check' | 'refund'; ref: string };
const primary = 'min-h-11 rounded-lg bg-[#126b8a] px-4 text-sm font-semibold text-white disabled:opacity-60';
const secondary =
  'min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-800 disabled:opacity-60';
function status(row: Row) {
  if (row.refund === 'success') return '已退款';
  if (row.refund === 'processing') return '退款核對中，問幣已保留';
  if (row.refund === 'failed') return '退款未成功，問幣已解除保留';
  return row.status === 'pending' ? '等待付款確認' : row.status === 'success' ? '已入帳' : '付款失敗';
}
export function StagePayments({ id }: { id: string }) {
  const active = typeof window !== 'undefined' && window.location.origin === previewOrigin;
  const client = useQueryClient();
  const [amount, setAmount] = useState('100');
  const [note, setNote] = useState('');
  const [refund, setRefund] = useState('');
  const q = useQuery<Row[]>({
    queryKey: ['stage-payments', id],
    queryFn: async () => (await api.get('/wallet/stage')).data,
    enabled: active,
    retry: false,
    refetchOnMount: 'always',
  });
  const submit = useMutation({
    mutationFn: async (a: Action) => {
      setNote('');
      if (a.kind === 'start') {
        const { data } = await api.post<{ url: string; fields: Record<string, string> }>(
          '/wallet/stage/start',
          { amount: a.amount, requestId: a.requestId },
        );
        if (data.url !== 'https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5')
          throw new Error('測試付款網址不符');
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = data.url;
        Object.entries(data.fields).forEach(([name, value]) => {
          const field = document.createElement('input');
          field.type = 'hidden';
          field.name = name;
          field.value = value;
          form.append(field);
        });
        document.body.append(form);
        form.submit();
        form.remove();
        return;
      }
      const { data } = await api.post('/wallet/stage/' + a.ref + '/' + a.kind);
      setNote(
        a.kind === 'check'
          ? '已更新訂單。若仍在等待，請於付款 10 分鐘後查詢。'
          : data.ok
            ? '已完成測試退款。'
            : '綠界未接受退款，已解除保留。',
      );
    },
    onSettled: async () => {
      setRefund('');
      await Promise.all([q.refetch(), client.invalidateQueries({ queryKey: ['wallet'] })]);
    },
  });
  if (!active) return null;
  const valid = /^\d+$/.test(amount) && Number(amount) >= 100 && Number(amount) <= 10000;
  return (
    <section
      className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm"
      id="stage-payments"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">企業問幣儲值</h2>
        <Link className="py-2 font-semibold text-[#126b8a] underline" href="/wallet">
          查看錢包
        </Link>
      </div>
      <p className="rounded-lg bg-amber-50 p-3 leading-6 text-amber-950">
        綠界測試環境，僅限測試卡，請勿輸入真實卡號。問幣可支付問卷獎勵，廣告仍使用點數。每筆 100 至 10,000
        問幣。
      </p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !submit.isPending)
            submit.mutate({ kind: 'start', amount: Number(amount), requestId: crypto.randomUUID() });
        }}
      >
        <label className="min-w-0 flex-1 font-medium">
          儲值問幣數
          <input
            required
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="mt-1 block min-h-11 w-full min-w-24 rounded-lg border px-3 text-base"
          />
        </label>
        <button type="submit" className={primary} disabled={!valid || submit.isPending || !q.data}>
          前往綠界測試
        </button>
      </form>
      {q.isError && (
        <button className={secondary} onClick={() => q.refetch()}>
          暫時無法取得測試訂單，按此重試
        </button>
      )}
      {submit.isError && (
        <p role="alert" className="text-red-800">
          {extractApiError(submit.error)}
        </p>
      )}
      {note && <p role="status">{note}</p>}
      {q.data && (
        <details open={q.data.length > 0}>
          <summary className="cursor-pointer py-3 font-medium">
            測試訂單與退款（最近 30 筆，待核對優先）
          </summary>
          {!q.data.length && <p>尚無測試訂單。</p>}
          <div className="max-h-96 divide-y overflow-y-auto">
            {q.data.map((r) => (
              <div key={r.ref} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <p className="font-medium">
                    {r.amount} 問幣 · {status(r)}
                  </p>
                  <p className="break-all text-xs leading-6 text-slate-600">
                    {new Date(r.createdAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })} · {r.ref}
                  </p>
                </div>
                {(r.status === 'pending' || r.refund === 'processing') && (
                  <button
                    className={secondary}
                    disabled={submit.isPending}
                    onClick={() => submit.mutate({ kind: 'check', ref: r.ref })}
                  >
                    查詢付款與退款
                  </button>
                )}
                {r.status === 'success' &&
                  !r.refund &&
                  (refund !== r.ref ? (
                    <button
                      className={secondary}
                      disabled={submit.isPending}
                      onClick={() => setRefund(r.ref)}
                    >
                      申請退款
                    </button>
                  ) : (
                    <div className="w-full space-y-2 rounded-lg bg-slate-50 p-3">
                      <p>確認全額退回這筆測試儲值？系統會先保留 {r.amount} 問幣，確認後從錢包扣回。</p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          className={secondary}
                          disabled={submit.isPending}
                          onClick={() => setRefund('')}
                        >
                          取消
                        </button>
                        <button
                          className={primary}
                          disabled={submit.isPending}
                          onClick={() => submit.mutate({ kind: 'refund', ref: r.ref })}
                        >
                          確認全額退款
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
