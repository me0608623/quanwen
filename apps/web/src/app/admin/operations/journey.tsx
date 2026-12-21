'use client';

import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { api } from '@/lib/api';

type Stats = {
  since: string; today: string; d7From: string; d7To: string;
  opened: number; submitted: number; valid: number; rejected: number;
  ongoing: number; untouched: number; early: number; halfway: number; filled: number;
  eligible: number; returning: number;
};

export function JourneyStats({ data: d }: { data: Stats }) {
  const stages = [
    ['沒有已答紀錄', d.untouched], ['已答不到一半', d.early],
    ['至少一半，未答完', d.halfway], ['全數已填，未送出', d.filled],
  ] as const;
  const left = d.untouched + d.early + d.halfway + d.filled;
  const rates = [
    ['交卷完成率', d.submitted, d.opened, '已交卷／開啟問卷'],
    ['中途離開率', left, d.opened, '中斷滿 24 小時／開啟問卷'],
    ['有效填答率', d.valid, d.valid + d.rejected, '已通過／審核已結案'],
    ['第 7 天回訪率', d.returning, d.eligible, '當日回訪／觀察期完整的會員'],
  ] as const;
  return (
    <div className="space-y-5 text-sm">
      <p>{d.since} 至 {d.today} 首次開啟的站內任務，每位填答者每份問卷只計一次。排除訪客、自填、互惠、封閉試填和外部連結。</p>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {rates.map(([name, n, base, caption]) => (
          <div key={name} className="rounded-xl border bg-white p-4">
            <dt className="font-semibold">{name}</dt>
            <dd className="my-2 text-2xl font-bold tabular-nums text-teal-800">{base ? (100*n/base).toFixed(1)+'%' : '—'}</dd>
            <dd className="tabular-nums">{n} / {base}</dd>
            <dd className="text-xs leading-5 text-slate-600">{caption}</dd>
          </div>
        ))}
      </dl>
      <section className="rounded-xl border bg-white p-5">
        <h3 className="text-lg font-semibold">離開時的填答進度</h3>
        <p className="my-3 leading-6">共開啟 {d.opened} 份，已交卷 {d.submitted} 份，仍在進行 {d.ongoing} 份，已中斷 {left} 份。</p>
        {left ? <ul className="space-y-3">{stages.map(([name, count]) => (
          <li className="grid grid-cols-[minmax(0,1fr)_1fr_auto] items-center gap-3" key={name}>
            <span>{name}</span>
            <div className="h-2 rounded-full bg-slate-100" aria-hidden>
              <div className="h-full rounded-full bg-teal-700" style={{width: (count*100/left)+'%'}} />
            </div>
            <span>{count} 份</span>
          </li>
        ))}</ul> : <p className="text-teal-800">這段期間尚無中斷紀錄。</p>}
        <p className="mt-4 text-sm leading-6 text-slate-600">最後開卷或儲存草稿後滿 24 小時仍未交卷，才算中斷。依曾儲存的最高進度分組，之後交卷會移出中斷統計。未同步的作答可能沒有紀錄。</p>
      </section>
      <div className="space-y-2 leading-6">
        <p>已通過 {d.valid} 份，未通過 {d.rejected} 份，待審 {d.submitted-d.valid-d.rejected} 份。有效率隨複核結果更新。</p>
        <p>回訪按首次記錄的任務首頁瀏覽日計算。第 7 天落在 {d.d7From} 至 {d.d7To} 的會員才納入，當天回到任務首頁就算回訪，無須交卷。</p>
      </div>
    </div>
  );
}

export function Journey({ id, days }: { id: string; days: number }) {
  const q = useQuery<Stats>({
    queryKey: ['management', id, 'journey', days],
    queryFn: async () => (await api.get('/admin/operations/journey', { params: { days } })).data,
    retry: 1,
  });
  return <section aria-label="填答行為分析" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold">填答行為分析</h2>
      <button onClick={() => q.refetch()} disabled={q.isFetching}
        className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-teal-800 px-4 text-sm text-white">
        <RefreshCw aria-hidden size={15}/>{q.isFetching ? '更新中' : '更新分析'}
      </button>
    </div>
    {q.isError ? <p role="alert">無法更新分析，請稍後重試。</p>
      : !q.data ? <p role="status">正在計算填答進度…</p> : <JourneyStats data={q.data} />}
  </section>;
}
