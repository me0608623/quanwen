'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

const labels = {
  pools: '抽獎池差異',
  coupons: '核銷紀錄差異',
  stock: '庫存差異',
  external: '外部活動帳差',
  shared: '多帳號共用裝置',
  frequent: '短時間多次領碼',
};
const flow = {
  issued: '發行',
  paid: '發獎',
  redeemed: '兌券',
  recovered: '回收',
  fees: '手續費',
  subsidy: '補貼',
};
type Day = { day: string } & Record<keyof typeof flow, number>;
type Report = {
  checked: string;
  daily: Day[];
  wallet: { available: number; locked: number };
  payable: number;
  waiting: number;
  risk: Record<keyof typeof labels, number>;
  stock: { since: string | null; count: number; low: number };
  pools: { count: number; reserved: number };
  coupons: { issued: number; used: number };
};
const box = 'min-w-0 rounded-xl border border-[#e6ddce] bg-white p-4 space-y-3';
const num = (n: number) => n.toLocaleString('zh-TW', { maximumFractionDigits: 2 });
const stamp = (date: string) =>
  new Date(date).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false });
const fields = ['預估有效份數', '每份獎勵', '手續費率 %', '補貼比例 %', '每份處理成本', '固定成本'];
const display = (list: [string, number][]) => (
  <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
    {list.map(([key, v]) => (
      <div className="rounded-lg bg-[#f8f6f1] p-3" key={key}>
        <dt className="text-xs text-slate-600">{key}</dt>
        <dd className="break-all text-lg font-semibold tabular-nums">{num(v)}</dd>
      </div>
    ))}
  </dl>
);

function Projection() {
  const [values, set] = useState(['1000', '20', '15', '5', '1', '300']);
  const [count, reward, rate, share, processing, fixed] = values.map(Number);
  const valid =
    values.every(
      (v, i) =>
        v.trim() !== '' &&
        Number(v) >= 0 &&
        Number(v) <= (i === 2 || i === 3 ? 100 : 1000000) &&
        /^\d+(?:\.\d{1,2})?$/.test(v),
    ) && Number.isInteger(count);
  const volume = count * reward,
    fees = (volume * rate) / 100,
    cost = (volume * share) / 100 + count * processing + fixed;
  const margin = Math.abs(fees - cost) < 1e-8 ? 0 : fees - cost;
  return (
    <section className={box} aria-label="營運試算">
      <h2 className="font-semibold">收入與毛利試算</h2>
      <p className="text-sm">預設為示例。金額單位為問幣。以有效獎勵總額估算手續費與補貼，僅在本機試算。</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {fields.map((name, i) => (
          <label key={name} className="text-sm">
            {name}
            <input
              className="mt-1 block min-h-11 w-full min-w-0 rounded-lg border p-2"
              value={values[i]}
              type="number"
              min="0"
              step={i ? '.01' : '1'}
              max={i === 2 || i === 3 ? 100 : 1000000}
              onChange={(e) => set(values.map((v, j) => (i === j ? e.target.value : v)))}
            />
          </label>
        ))}
      </div>
      {!valid ? (
        <p role="alert">請填入非負數，最多兩位小數，份數須為整數，比例上限 100%，其他上限 100 萬。</p>
      ) : (
        <>
          {display([
            ['有效獎勵總額', volume],
            ['手續費收入', fees],
            ['平台補貼', (volume * share) / 100],
            ['含處理的總成本', cost],
            ['預估毛利', margin],
          ])}
          <p aria-live="polite" className={margin < 0 ? 'text-rose-800' : 'text-teal-800'}>
            毛利率 {fees ? num((margin / fees) * 100) + '%' : '—'} ·{' '}
            {margin < 0 ? '預估虧損' : '預估可覆蓋成本'}
            {volume > 0 ? ' · 損益兩平費率 ' + num((cost / volume) * 100) + '%' : ''}
          </p>
        </>
      )}
    </section>
  );
}
type Period = { id: string; days: number };
export function Economy({ id, days }: Period) {
  // The projection belongs to the current viewer, independently of the ledger's loading state.
  return (
    <div className="min-w-0 space-y-4">
      <Ledger id={id} days={days} />
      <Projection key={id} />
    </div>
  );
}

function Ledger({ id, days }: Period) {
  const q = useQuery<Report>({
    queryKey: ['coin-economy', id, days],
    queryFn: async () => (await api.get('/external/economy', { params: { days } })).data,
    refetchInterval: 30000,
    retry: 1,
  });
  const d = q.data;
  if (!d) return <p role="status">{q.isError ? '無法取得問幣帳務，請重新整理。' : '正在核對帳務…'}</p>;
  const risks = Object.keys(labels) as (keyof typeof labels)[];
  const keys = Object.keys(flow) as (keyof typeof flow)[];
  const warn = risks.some((k) => d.risk[k] > 0);
  const total = (k: keyof typeof flow) => d.daily.reduce((v, x) => v + x[k], 0);
  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
        <span>最近核對 {stamp(d.checked)} · 開啟時每 30 秒更新</span>
        <button
          className="min-h-11 rounded-lg border px-3"
          disabled={q.isFetching}
          onClick={() => void q.refetch()}
        >
          重新核對
        </button>
      </div>
      {q.isError && <p role="alert">更新失敗，以下為上一次結果。</p>}
      <section className={box}>
        <h2 className="font-semibold">全站問幣與待履約餘額</h2>
        {display([
          ['流通總額', d.wallet.available + d.wallet.locked],
          ['可用', d.wallet.available],
          ['已鎖定', d.wallet.locked],
          ['其中抽獎池', d.pools.reserved],
          ['另計禮券應付', d.payable],
          ['低庫存品項', d.stock.low],
        ])}
        <p className="text-sm">
          核對 {d.pools.count} 個站內獎池、{d.coupons.issued} 張店家券（已核銷 {d.coupons.used} 張）、
          {d.stock.count} 項限量商品。
          {d.stock.since
            ? '最早庫存基準 ' + stamp(d.stock.since) + '，補貨或差額需人工確認。'
            : '尚無限量商品基準。'}
          剩餘 5 件以下列為低庫存。
        </p>
      </section>
      <section className={box}>
        <h2 className="font-semibold">營運風險與複核</h2>
        <p role={warn ? 'alert' : 'status'} className={warn ? 'text-rose-800' : 'text-teal-800'}>
          {warn ? '發現需人工核對的項目' : '本次已檢查項目未見異常'} · 另有 {d.waiting} 個外部活動待例行對帳
        </p>
        {display(risks.map((k) => [labels[k], d.risk[k]]))}
        <p className="text-sm">
          外部活動採最近一次對帳結果。限已核對或待複核的領碼，24
          小時內同裝置兩個以上帳號、近一小時同人至少十次列入觀察。共用裝置可能是正常使用，提醒不會自動扣款或停權。
        </p>
        <div className="flex flex-wrap gap-4 text-sm text-[#126b8a] underline">
          <Link href="/admin/reconciliation">查看問幣對帳</Link>
          <Link href="/dashboard/external">查看外部活動與申訴</Link>
        </div>
      </section>
      <section className={box}>
        <h2 className="font-semibold">每日收支 · 近 {days} 天（問幣）</h2>
        {display(keys.map((k) => [flow[k], total(k)]))}
        <p className="text-sm">
          期間手續費扣除推薦及超急補貼後為 {num(total('fees') - total('subsidy'))}{' '}
          問幣，尚未計入其他營運成本。發行含儲值與平台增發，回收含退儲與平台收回。發獎是帳戶間移轉，兌券轉為禮券應付。
        </p>
        <div className="max-h-96 overflow-auto" role="region" aria-label="每日問幣明細" tabIndex={0}>
          <table className="w-full text-right text-sm whitespace-nowrap tabular-nums">
            <thead className="sticky top-0 bg-white">
              <tr>
                <th className="p-2 text-left">日期</th>
                {keys.map((k) => (
                  <th key={k} className="p-2">
                    {flow[k]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.daily.map((row) => (
                <tr className="border-t" key={row.day}>
                  <th className="p-2 text-left">{row.day.slice(5)}</th>
                  {keys.map((k) => (
                    <td key={k} className="p-2">
                      {num(row[k])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
