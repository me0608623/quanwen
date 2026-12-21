'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/datetime';
import { extractApiError } from '@/lib/extract-error';
import { action } from './enterprise';
import { choices, costs, followStatus, pilotPath, type Pilot } from './pilot-model';

export const primary = action + ' bg-teal-800 text-white hover:bg-teal-900';
export const secondary = action + ' border border-slate-300 bg-white text-slate-700 hover:bg-slate-50';
export const box =
  'min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-800 sm:p-6';
export function usePilotAction() {
  const cache = useQueryClient();
  const mutation = useMutation({
    mutationFn: ({ path, input }: { path: string; input: object; message: string }) =>
      api.post(pilotPath + '/' + path, input),
    retry: false,
    onSuccess: async () => {
      await Promise.all(
        ['merchant-pilot', 'surveys', 'notifications', 'wallet'].map((k) => cache.invalidateQueries({ queryKey: [k] })),
      );
    },
  });
  return {
    busy: mutation.isPending,
    post: (path: string, input: object, message: string) => mutation.mutate({ path, input, message }),
    notice: mutation.isError ? (
      <p role="alert" className="text-red-700">
        {extractApiError(mutation.error, '無法儲存，請重新整理後再試。')}
      </p>
    ) : mutation.isSuccess ? (
      <p role="status" className="text-teal-800">
        {mutation.variables.message}
      </p>
    ) : null,
  };
}
export function PilotNumbers({ items }: { items: [string, string | number][] }) {
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {items.map(([label, n]) => (
        <div key={label} className="min-w-0 rounded-lg bg-teal-50 px-3 py-3">
          <dt className="text-xs leading-5 text-teal-900">{label}</dt>
          <dd className="mt-1 break-words text-lg font-semibold tabular-nums tracking-tight text-teal-950">{n}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PilotMetrics({ p }: { p: Pilot }) {
  const { net, per, redemption, visit } = costs(p);
  return (
    <div className="space-y-3">
      <PilotNumbers
        items={[
          ['有效填答', p.valid + ' / ' + p.survey?.target],
          ['每份有效成本', per],
          ['到店核銷率', redemption],
          ['每位到店成本', visit],
        ]}
      />
      <div className="space-y-1 leading-6 text-slate-600">
        <p>
          實付 {p.gross} 問幣（含手續費） · 平台補退 {p.reimbursed} 問幣 · 淨支出 {net} 問幣
        </p>
        <p>
          發券 {p.issued} 張 · 核銷 {p.redeemed} 張 · 到店 {p.visitors} 人 · 首次到店 {p.fresh} 筆
        </p>
        <p>
          待審 {p.pending} 份 · 已付款 {p.paid} 份 · 廣告另計 {p.points} 點
        </p>
      </div>
      <details className="text-xs leading-5 text-slate-600">
        <summary className="cursor-pointer font-medium text-teal-800">成本與核銷率怎麼算？</summary>
        <p className="mt-1">
          每份成本以已支付的淨問幣除以通過審核的份數。每位到店成本以相同淨支出除以核銷帳號數。核銷率為已核銷張數除以發券數。預留、未用預算退回、廣告點數及店家履約成本均不列入。審核與發獎完成前數字仍會變動，沒有分母時顯示「—」。
        </p>
      </details>
    </div>
  );
}

export function IntentLog({ p }: { p: Pilot }) {
  const [answer, ...previous] = p.history;
  if (!answer) return <p className="text-slate-600">尚未回覆續購意願</p>;
  function record(a: typeof answer) {
    return (
      <div className="space-y-1 leading-6">
        <p className="font-semibold">
          {choices[a.choice]}
          <span className="ml-2 text-xs font-normal text-slate-500">{formatDateTime(a.submittedAt)}</span>
        </p>
        {a.reason && <p className="whitespace-pre-line break-words">{a.reason}</p>}
        <p className="text-xs text-slate-600">
          {a.revision !== answer.revision && !a.contactedAt
            ? '已被新回覆取代'
            : p.state !== 'accepted' && !a.contactedAt
              ? '已停止追蹤'
              : followStatus(a)}
          {a.followOn && (a.revision === answer.revision ? ' · 約定 ' : ' · 原約定 ') + a.followOn}
          {a.contactedAt && ' · 登記於 ' + formatDateTime(a.contactedAt)}
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-lg bg-slate-50 p-3">
      {record(answer)}
      {!!previous.length && (
        <details>
          <summary className="cursor-pointer py-1 text-xs text-teal-800">歷次回覆（{previous.length}）</summary>
          {previous.map((a) => (
            <div className="border-t py-2" key={a.revision}>
              {record(a)}
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
