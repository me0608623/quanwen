'use client';

import { useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { Promotion } from './promotion-card';
import { action, type Account } from './enterprise';

export const labels = { list: '可填問卷清單', complete: '交卷完成頁', both: '兩處輪播' };
export type Placement = keyof typeof labels;
type Counts = { impressions: number; clicks: number; conversions: number; charged: number; cost: number; reach: number };
export type Campaign = Promotion & {
  active: boolean; placement: Placement; dailyLimit: number; deliveries: number;
  enterpriseId: string; spent: number; budget: number; unitPrice: number;
  metrics: Partial<Record<'list' | 'complete' | 'total', Counts>>;
};
export type Charge = { id: string; note: string; amount: number; createdAt: string };
const empty = { impressions: 0, clicks: 0, conversions: 0, charged: 0, cost: 0, reach: 0 };
const number = (v: number) => v.toLocaleString('zh-TW');
const rate = (n: number, d: number) => d ? (n / d).toLocaleString('zh-TW', { style: 'percent', maximumFractionDigits: 2 }) : '—';

function Metrics({ data, surveyClicks }: {
  data: Pick<Counts, 'impressions' | 'clicks' | 'conversions' | 'cost'>; surveyClicks: number | null;
}) {
  const { impressions, clicks, conversions, cost } = data;
  const values = [
    ['曝光', number(impressions)], ['點擊', number(clicks)], ['點擊率', rate(clicks, impressions)],
    ['問卷轉換', surveyClicks === null ? '—' : number(conversions)], ['轉換率', surveyClicks === null ? '—' : rate(conversions, surveyClicks)],
    ['花費（點）', number(cost)],
  ];
  return <dl className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-3 rounded-lg border border-[#e6d0ae] bg-[#f8f3e9] px-4 py-4 sm:grid-cols-3 sm:px-5 lg:grid-cols-6">
    {values.map(([label, value]) => <div key={label} className="min-w-0 border-b border-[#e8dabc] pb-3">
      <dt className="text-xs text-[#4d6a5e]">{label}</dt>
      <dd className="mt-1 break-words font-serif font-semibold tabular-nums text-[#21483d] sm:text-lg">{value}</dd>
    </div>)}
  </dl>;
}

export function Overview({ ads }: { ads: Campaign[] }) {
  const total = { impressions: 0, clicks: 0, surveyClicks: 0, conversions: 0, cost: 0 };
  for (const ad of ads) {
    const data = ad.metrics.total ?? empty;
    total.impressions += data.impressions;
    total.clicks += data.clicks;
    total.cost += data.cost;
    if (ad.surveyId) {
      total.surveyClicks += data.clicks;
      total.conversions += data.conversions;
    }
  }
  return <div className="space-y-3 rounded-xl border border-[#e6d0ae] bg-[#fffdf8] p-4 sm:p-5">
    <h3 className="border-b border-[#e6d0ae] pb-2 font-semibold text-[#21483d]">全部廣告累計成效</h3>
    <Metrics data={total} surveyClicks={ads.some(ad => ad.surveyId) ? total.surveyClicks : null} />
    <details className="rounded-lg border border-[#e6d0ae] bg-[#fffdf8]">
      <summary className="min-h-[44px] cursor-pointer px-4 py-3 text-sm font-medium text-[#21483d]">計算方式與扣點規則</summary>
      <div className="space-y-1 px-4 pb-4 text-xs leading-5 text-[#4d6a5e]">
        <p>廣告至少一半在前景連續顯示 1 秒，或直接點擊，即計一次曝光。點擊率 ＝ 點擊 ÷ 曝光。</p>
        <p>轉換率 ＝ 有效交卷 ÷ 問卷廣告點擊。交卷前 7 天內，歸給同一問卷最後點擊的廣告。待審、退件及品牌廣告不列入轉換。</p>
        <p>每次送達最多計一次曝光和一次點擊。同帳號同廣告在台灣時間同一天內重複點擊，只扣一次點數。「—」表示尚無分母或不適用。</p>
      </div>
    </details>
  </div>;
}

export function CampaignReport({ ad, account, busy, toggle }: {
  ad: Campaign; account: Account; busy: boolean; toggle: (ad: Campaign) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const { enterprise, balance } = account;
  const remaining = ad.budget - ad.spent;
  const blocked = enterprise?.status !== 'approved' || enterprise.id !== ad.enterpriseId ? '認證已失效'
    : remaining < ad.unitPrice ? '預算已用完' : balance < ad.unitPrice ? '點數不足' : '';
  const total = ad.metrics.total ?? empty;
  const render = (data: Counts) => <Metrics data={data} surveyClicks={ad.surveyId ? data.clicks : null} />;
  return (
    <article className="min-w-0 space-y-3 rounded-xl border bg-white p-4 text-sm sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-52 space-y-1">
          <p className="break-all text-xs font-semibold text-teal-800">{blocked || (ad.active ? '投放中' : '已暫停')} · {ad.surveyId ? '問卷推廣' : '品牌廣告'} · {ad.brand}</p>
          <h3 className="break-words text-base font-semibold">{ad.headline}</h3>
          <p className="text-xs leading-5 text-slate-600">{labels[ad.placement]} · 每人每日 {ad.dailyLimit} 次 · 送達 {number(ad.deliveries)} 次 · 觸及 {number(total.reach)} 人</p>
        </div>
        {ad.active ? <button className={action + ' border'} disabled={busy} onClick={() => toggle(ad)}><Pause size={15} />暫停投放</button>
          : !blocked && !confirm && <button className={action + ' border border-[#126b8a] text-[#126b8a]'} disabled={busy} onClick={() => setConfirm(true)}><Play size={15} />啟用投放</button>}
      </div>
      {confirm && !blocked && !ad.active && <div className="space-y-3 rounded-lg bg-teal-50 p-3">
        <p className="leading-6">每次有效點擊扣 {ad.unitPrice} 點。本次最多再扣 {number(remaining)} 點，與其他廣告共用帳戶餘額。啟用時不預扣。</p>
        <div className="flex gap-2">
          <button className={action + ' bg-[#126b8a] text-white'} disabled={busy} onClick={() => { setConfirm(false); toggle(ad); }}>確認投放</button>
          <button className={action + ' border bg-white'} onClick={() => setConfirm(false)}>取消</button>
        </div>
      </div>}
      {render(total)}
      <p className="text-xs leading-5 text-slate-600">預算 {number(ad.budget)} 點 · 已用 {number(ad.spent)} 點 · 剩餘 {number(remaining)} 點 · 已計費 {number(total.charged)} 次</p>
      {ad.placement === 'both' && <details className="border-t">
        <summary className="cursor-pointer pt-3 font-medium text-[#126b8a]">依投放位置查看</summary>
        {(['list','complete'] as const).map(slot => <div key={slot} className="mt-3 space-y-2">
          <h4>{labels[slot]}</h4>{render(ad.metrics[slot] ?? empty)}
        </div>)}
      </details>}
    </article>
  );
}

export function ChargeHistory({ rows }: { rows: Charge[] }) {
  return <section className="rounded-xl border bg-white p-4 sm:p-5">
    <h2 className="mb-3 font-semibold">扣點明細 <span className="text-sm font-normal text-slate-500">最近 30 筆 · 台灣時間</span></h2>
    {!rows.length && <p className="text-sm text-slate-500">還沒有扣點紀錄。</p>}
    {rows.map(row => <div key={row.id} className="flex items-center justify-between gap-3 border-t py-3 text-sm">
      <div className="min-w-0 break-words">{row.note}
        <time className="mt-1 block text-xs text-slate-500" dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}</time>
      </div>
      <strong className="shrink-0 tabular-nums">−{number(row.amount)} 點</strong>
    </div>)}
  </section>;
}
