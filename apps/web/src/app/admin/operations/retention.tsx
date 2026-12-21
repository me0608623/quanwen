'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

type Counts = {
  members: number;
  d1: number;
  n1: number;
  d7: number;
  n7: number;
  d30: number;
  n30: number;
  week: number;
};
type Data = {
  since: string;
  until: string;
  active: number;
  returning: number;
  totals: Counts;
  buckets: ({ start: string; end: string } & Counts)[];
};
const fmt = (n: number) => n.toLocaleString('zh-TW');
const windows = [
  ['隔日', 'd1', 'n1'],
  ['第 7 天', 'd7', 'n7'],
  ['第 30 天', 'd30', 'n30'],
  ['首週內', 'week', 'n7'],
] as const;
function Ratio({ n, d, large = false }: { n: number; d: number; large?: boolean }) {
  return (
    <div className="tabular-nums">
      <p className={large ? 'text-2xl font-bold text-teal-800' : 'font-semibold'}>
        {d ? ((100 * n) / d).toFixed(1) + '%' : '—'}
      </p>
      <p className="text-xs text-slate-600">{d ? fmt(n) + ' / ' + fmt(d) : '尚無可評估者'}</p>
      {d > 0 && (
        <div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded bg-slate-100">
          <div className="h-full bg-teal-700" style={{ width: (100 * n) / d + '%' }} />
        </div>
      )}
    </div>
  );
}
export function Retention({ id }: { id: string }) {
  const [weeks, setWeeks] = useState(8);
  const q = useQuery<Data>({
    queryKey: ['management', id, 'retention', weeks],
    retry: 1,
    queryFn: async () => (await api.get('/admin/operations/retention', { params: { weeks } })).data,
  });
  const data = q.data;
  return (
    <section className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">填答者留存分析</h2>
        <div className="flex gap-2">
          <select
            aria-label="留存週數"
            value={weeks}
            className="min-h-11 rounded-lg border bg-white px-3 text-base"
            onChange={(e) => setWeeks(Number(e.target.value))}
          >
            {[8, 12, 26].map((n) => (
              <option key={n} value={n}>
                近 {n} 週
              </option>
            ))}
          </select>
          <button
            className="min-h-11 rounded-lg bg-teal-800 px-4 text-white"
            disabled={q.isFetching}
            onClick={() => q.refetch()}
          >
            更新留存
          </button>
        </div>
      </div>
      {q.isError ? (
        <p role="alert">無法取得留存資料，請按「更新留存」重試。</p>
      ) : !data ? (
        <p role="status">正在計算留存…</p>
      ) : (
        <>
          <p>
            {data.since} 至 {data.until}，統計至昨天。只計入會員填答者通過審核的站內交卷，排除封閉試填與自填。
          </p>
          <dl className="grid gap-3 rounded-xl bg-slate-900 p-4 text-white sm:grid-cols-3">
            {(
              [
                ['期間活躍', data.active],
                ['首次有效交卷', data.totals.members],
                ['過去曾交卷並回訪', data.returning],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-1 sm:block">
                <dt>{label}</dt>
                <dd className="text-xl font-bold tabular-nums">{fmt(value)} 人</dd>
              </div>
            ))}
          </dl>
          {!data.totals.members ? (
            <p>這段期間沒有首次有效交卷的填答者，可切換更長的統計期間。</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {windows.map(([label, n, d]) => (
                  <div key={n} className="rounded-xl border bg-white p-3">
                    <h3 className="mb-1 font-semibold">{label}回訪</h3>
                    <Ratio n={data.totals[n]} d={data.totals[d]} large />
                  </div>
                ))}
              </div>
              <div className="rounded-xl border bg-white p-4">
                <h3 className="text-base font-semibold">依首次有效交卷週別比較</h3>
                <p className="mt-1 leading-6 text-slate-600">
                  各欄顯示回訪人數 / 已滿觀察期人數。同日多份算一次。隔日、第 7 天及第 30
                  天只看指定當天，首週內看第 1 至 7 天任一天。每人須經過完整觀察期才納入該欄。
                </p>
                <div className="mt-3 hidden grid-cols-6 gap-3 bg-slate-50 p-2 font-semibold md:grid">
                  <span className="col-span-2">首次交卷期間與人數</span>
                  {windows.map(([label]) => (
                    <span key={label}>{label}</span>
                  ))}
                </div>
                {data.buckets.map((row) => (
                  <div
                    key={row.start}
                    className="grid grid-cols-2 gap-3 border-b py-4 last:border-b-0 md:grid-cols-6 md:px-2"
                  >
                    <h4 className="col-span-2 font-medium">
                      {row.start} 至 {row.end.slice(5)}
                      <span className="ml-2 text-slate-600 md:ml-0 md:block">{fmt(row.members)} 人</span>
                    </h4>
                    {windows.map(([label, n, d]) => (
                      <div key={n}>
                        <p className="text-xs text-slate-600 md:hidden">{label}</p>
                        <Ratio n={row[n]} d={row[d]} />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
