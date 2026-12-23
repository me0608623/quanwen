'use client';
import { Economy } from './economy';
import { Recommendations } from './recommendations';
import { Health } from './health';
import { useHydrated } from '@/hooks/use-hydrated';
import { Journey } from './journey';
import { Retention } from './retention';
import { Pricing } from '@/components/promotions/pricing';
import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, RefreshCw, DatabaseBackup, TriangleAlert } from 'lucide-react';
import { api } from '@/lib/api';
import { useMe } from '@/hooks/use-auth';

type Day = {
  day: string;
  joined: number;
  published: number;
  submitted: number;
  valid: number;
  pending: number;
};
import { FinanceReport, type Finance } from './finance';
type Signals = {
  flagged: number;
  bursts: number;
  overdue: number;
  difference: number;
  unbalanced: number;
  point_gaps?: number;
  spikes: number;
  inconsistent: number;
  outstanding: number;
  manual: number;
  late: number;
};
type Monitoring = {
  signals?: Signals;
  observedAt?: string;
  checkedAt: string | null;
  dr?: { verified:string|null; restored:string|null; tables:number|null; observed:string|null };
  tables: number | null;
  issues: string[];
};
type Report = {
  monitor?: Monitoring;
  finance: Finance;
  daily: Day[];
  since: string;
  until: string;
  cash: number;
  locked: number;
  rewards: number;
  spent: number;
  invites: number;
  activated: number;
  views: number;
  clicks: number;
  surveyClicks: number;
  conversions: number;
  brands: { name: string; issued: number; redeemed: number }[];
  slow: { id: string; title: string; valid: number; target: number; elapsed: number; deadline: string }[];
};
const fmt = (v: number) => v.toLocaleString('zh-TW');
const date = (v: string) => new Date(v).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' });
const pct = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(1) + '%' : '—');
const shell = 'rounded-xl border border-slate-200 bg-white p-4 sm:p-5';
function Metric({ name, value, caption }: { name: string; value: string; caption: string }) {
  return (
    <div className={shell}>
      <p className="text-sm font-semibold text-slate-600">{name}</p>
      <p className="my-1 break-words text-2xl font-bold tabular-nums text-[#105e79] sm:text-3xl">{value}</p>
      <p className="text-xs leading-5 text-slate-600">{caption}</p>
    </div>
  );
}
function Amount({ name, value }: { name: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 border-b border-slate-100 py-2.5 text-sm last:border-0">
      <dt>{name}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
function PreviewMonitor({ status }: { status: Monitoring }) {
  const warning = status.issues.length > 0;
  const x = status.signals;
  const panels = x
    ? [
        {
          name: '交卷品質',
          href: '/admin/responses',
          value: '高風險或退件 ' + fmt(x.flagged) + ' 份',
          detail: '近 1 小時 · 集中異常 ' + fmt(x.bursts) + ' 卷 · 逾時待審 ' + fmt(x.overdue) + ' 份',
          warn: x.bursts + x.overdue > 0,
        },
        {
          name: '問幣對帳',
          href: '/admin/reconciliation',
          value: '逐戶差額 ' + fmt(x.difference) + ' 問幣',
          detail: '缺少或不平衡分錄 ' + fmt(x.unbalanced) + ' 筆',
          warn: x.difference + x.unbalanced > 0,
        },
        {
          name: '門市核銷',
          href: '/admin/enterprises',
          value: '紀錄異常 ' + fmt(x.inconsistent) + ' 張',
          detail: '近 5 分鐘大量核銷 ' + fmt(x.spikes) + ' 間門市',
          warn: x.inconsistent + x.spikes > 0,
        },
        {
          name: '背景任務',
          href: '/admin/reconciliation',
          value: '處理中或排程中 ' + fmt(x.outstanding) + ' 件',
          detail: '逾期 ' + fmt(x.late) + ' 件 · 待人工 ' + fmt(x.manual) + ' 件',
          warn: x.manual + x.late > 0,
        },
      ]
    : [];
  const verified =
    status.checkedAt &&
    new Date(status.checkedAt).toLocaleString('zh-TW', {
      timeZone: 'Asia/Taipei',
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  return (
    <section aria-label="預覽站監控" className={shell}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          {warning ? (
            <TriangleAlert aria-hidden className="text-amber-700" size={18} />
          ) : (
            <DatabaseBackup aria-hidden className="text-teal-700" size={18} />
          )}
          預覽站監控
        </h2>
        <p className="text-sm text-slate-600">
          {verified ? `最近還原驗證 ${verified} · ${status.tables} 張資料表` : '尚未完成首次還原驗證'}
        </p>
      </div>
      {status.dr && <div className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-sm leading-6 text-slate-700">
        <h3 className="font-semibold">異地備份與災難復原</h3>
        <div className="grid gap-1 md:grid-cols-2">
          <p>雲端核對 · {status.dr.verified?new Date(status.dr.verified).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}):'等待核對'}</p>
          <p>下載還原 · {status.dr.restored?new Date(status.dr.restored).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'})+' · '+status.dr.tables+' 張資料表':'等待演練'}</p>
        </div>
        <p className="text-xs text-slate-600">顯示通過驗證的快照時間（台北），每日備份後更新。超過 50 小時未核對或 8 天未還原時提醒。</p>
      </div>}
      {x && (
        <div className="mt-3 space-y-3">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {panels.map((panel) => (
              <Link
                key={panel.name}
                href={panel.href}
                className={
                  'rounded-xl border p-3 hover:underline ' +
                  (panel.warn
                    ? 'border-amber-300 bg-amber-50 text-amber-950'
                    : 'border-slate-200 bg-slate-50')
                }
              >
                <h3 className="text-xs font-semibold">
                  {panel.name}
                  {panel.warn ? ' · 請核對' : ''} ↗
                </h3>
                <p className="my-1 text-sm font-semibold tabular-nums">{panel.value}</p>
                <p className="text-xs leading-5">{panel.detail}</p>
              </Link>
            ))}
          </div>
          <details className="text-xs leading-5 text-slate-600">
            <summary className="cursor-pointer py-1">查看監控門檻與統計範圍</summary>
            <p>
              同卷 1 小時內至少 5 份高風險（防弊分數達 80）或退件、待審超過 30 分鐘，或同門市 5 分鐘核銷至少
              10 張時提醒人工確認，不會自動拒絕填答。
            </p>
            <p>
              另檢查核銷店家、時間和券狀態、每筆交易分錄與逐戶可用及鎖定餘額。背景任務逾期 15
              分鐘、備份失敗或超過 26 小時未驗證時提醒。
            </p>
            <p>監控與帳務涵蓋整個測試站。一般問卷發布、交卷、進度與店家排名排除封閉試填。</p>
          </details>
          {status.observedAt && (
            <p className="text-xs text-slate-600">
              監控更新於{' '}
              {new Date(status.observedAt).toLocaleTimeString('zh-TW', {
                timeZone: 'Asia/Taipei',
                hour12: false,
              })}{' '}
              · 本頁開啟時每分鐘更新
            </p>
          )}
        </div>
      )}
      {!!x?.point_gaps && <p className="mt-3 text-sm text-amber-900">積分分錄異常 {fmt(x.point_gaps)} 筆</p>}
      {warning && (
        <ul
          role="alert"
          className="mt-3 space-y-1 rounded-lg bg-amber-50 p-3 text-sm leading-6 text-amber-950"
        >
          {status.issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
function Overview({ data: d }: { data: Report }) {
  const totals = d.daily.reduce(
    (a, b) => ({
      joined: a.joined + b.joined,
      published: a.published + b.published,
      valid: a.valid + b.valid,
      submitted: a.submitted + b.submitted,
      pending: a.pending + b.pending,
    }),
    { joined: 0, published: 0, valid: 0, submitted: 0, pending: 0 },
  );
  const peak = Math.max(1, ...d.daily.map((day) => day.submitted));
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric name="新增會員" value={fmt(totals.joined)} caption="排除訪客與管理員" />
        <Metric name="新發布問卷" value={fmt(totals.published)} caption="依發布日期計算" />
        <Metric
          name="有效填答率"
          value={pct(totals.valid, totals.submitted)}
          caption={fmt(totals.valid) + ' 份有效，共 ' + fmt(totals.submitted) + ' 份交卷'}
        />
        <Metric name="仍待審核" value={fmt(totals.pending)} caption="依目前審核結果更新" />
      </div>
      {d.monitor && <PreviewMonitor status={d.monitor} />}
      <section className={shell}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold">每日成長</h2>
          <p className="flex items-center gap-2 text-xs">
            <span className="size-3 rounded-sm bg-teal-700" />
            有效填答
            <span className="size-3 rounded-sm bg-slate-200" />
            其餘交卷
          </p>
        </div>
        <div tabIndex={0} className="mt-3 max-h-80 overflow-y-auto">
          <table className="w-full text-right text-xs tabular-nums sm:text-sm">
            <thead className="sticky top-0 bg-white">
              <tr className="text-slate-600">
                <th className="py-2 text-left">日期</th>
                <th>新會員</th>
                <th>發布</th>
                <th className="w-1/3">有效 / 交卷</th>
                <th>待審</th>
              </tr>
            </thead>
            <tbody>
              {[...d.daily].reverse().map((row) => (
                <tr className="border-t border-slate-100" key={row.day}>
                  <th className="py-3 text-left font-normal">
                    <time dateTime={row.day}>{row.day.slice(5).replace('-', '/')}</time>
                  </th>
                  <td>{fmt(row.joined)}</td>
                  <td>{fmt(row.published)}</td>
                  <td className="pl-2">
                    {fmt(row.valid)} / {fmt(row.submitted)}
                    <div
                      aria-hidden
                      className="ml-auto mt-1 h-1.5 overflow-hidden rounded-full bg-slate-200"
                      style={{ width: (100 * row.submitted) / peak + '%' }}
                    >
                      <div
                        className="h-full bg-teal-700"
                        style={{ width: (100 * row.valid) / (row.submitted || 1) + '%' }}
                      />
                    </div>
                  </td>
                  <td>{fmt(row.pending)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <div className="grid gap-4 md:grid-cols-2">
        <section className={shell}>
          <h2 className="mb-2 font-bold">問幣與好友邀請</h2>
          <dl>
            <Amount name="目前可用問幣" value={fmt(d.cash)} />
            <Amount name="目前鎖定問幣" value={fmt(d.locked)} />
            <Amount name="期間發放獎勵" value={fmt(d.rewards) + ' 問幣'} />
            <Amount name="商店兌換支出" value={fmt(d.spent) + ' 問幣'} />
            <Amount name="邀請首答成功率" value={pct(d.activated, d.invites)} />
          </dl>
          <p className="text-xs leading-5 text-slate-600">
            期間綁定邀請 {d.invites} 人，其中 {d.activated} 人已完成有效首答並入帳。
          </p>
        </section>
        <section className={shell}>
          <h2 className="mb-2 font-bold">廣告成效</h2>
          <dl>
            <Amount name="實際曝光" value={fmt(d.views)} />
            <Amount name="點擊" value={fmt(d.clicks)} />
            <Amount name="點擊率" value={pct(d.clicks, d.views)} />
            <Amount name="問卷廣告轉換" value={fmt(d.conversions) + ' / ' + fmt(d.surveyClicks)} />
            <Amount name="問卷轉換率" value={pct(d.conversions, d.surveyClicks)} />
          </dl>
          <p className="text-xs leading-5 text-slate-600">
            依期間曝光追蹤。交卷歸給前 7 天內最後一次問卷廣告點擊，排除已拒絕或待複核的答卷與純品牌廣告。
          </p>
        </section>
        <section className={shell}>
          <h2 className="font-bold">回收落後的問卷</h2>
          <p className="my-2 text-xs leading-5 text-slate-600">
            目前有效回收進度低於已過時間比例，依到期日列出前 10 份。
          </p>
          {!d.slow.length && <p className="py-3 text-sm">目前沒有回收落後的問卷。</p>}
          {d.slow.map((s) => (
            <div key={s.id} className="border-t py-3 text-sm">
              <p className="break-words font-medium">{s.title}</p>
              <p className="my-1 text-xs leading-5">
                有效 {s.valid} / {s.target} 份 · 已過 {s.elapsed}% · {date(s.deadline)} 到期
              </p>
              <progress
                aria-label={s.title + ' 有效份數'}
                value={s.valid}
                max={s.target}
                className="block h-2 w-full accent-amber-600"
              />
            </div>
          ))}
        </section>
        <section className={shell}>
          <h2 className="font-bold">企業優惠券核銷率</h2>
          <p className="my-2 text-xs leading-5 text-slate-600">
            依期間發券追蹤至今，列出核銷率最高的 10 家企業。
          </p>
          {!d.brands.length && <p className="py-3 text-sm">期間內尚未發券。</p>}
          {d.brands.map((b, i) => (
            <div className="flex items-center gap-4 border-t py-3 text-sm" key={i}>
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">{b.name}</p>
                <p className="mt-1 text-xs">
                  核銷 {fmt(b.redeemed)} / 發出 {fmt(b.issued)} 張
                </p>
              </div>
              <strong>{pct(b.redeemed, b.issued)}</strong>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}
export default function OperationsPage() {
  if (!useHydrated()) return <p className="p-6">確認權限中…</p>;
  return <OperationsContent />;
}

function OperationsContent() {
  const { data: me, isError } = useMe();
  const [tab, setTab] = useState(0);
  const [days, setDays] = useState(7);
  const q = useQuery<Report>({
    queryKey: ['management', me?.id, days],
    queryFn: async () => (await api.get('/admin/operations', { params: { days } })).data,
    enabled: me?.role === 'admin' && tab < 2,
    retry: 1,
    refetchInterval: 60000,
  });
  if (!me || me.role !== 'admin')
    return <p className="p-6">{isError || me ? '限管理員查看。' : '確認權限中…'}</p>;
  return (
    <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 text-slate-900">
      <Link href="/admin" className="inline-flex min-h-11 items-center gap-2 text-sm text-[#126b8a]">
        <ArrowLeft size={16} />
        管理後台
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">營運管理中心</h1>
          <p className="mt-1 text-xs text-slate-600">
            {tab < 2 && q.data && date(q.data.since) + ' 至 ' + date(q.data.until) + ' · '}台灣時間 · 無分母以「—」表示
          </p>
        </div>
        {tab !== 2 && tab !== 4 && <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="統計期間"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="min-h-11 rounded-lg border px-3"
          >
            {[1, 7, 30, 90].map((n) => (
              <option key={n} value={n}>
                {n === 1 ? '今天' : '近 ' + n + ' 天'}
              </option>
            ))}
          </select>
          {tab < 2 && <button
            type="button"
            onClick={() => q.refetch()}
            disabled={q.isFetching}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#126b8a] px-4 text-sm font-semibold text-white"
          >
            <RefreshCw size={16} />
            {q.isFetching ? '更新中' : '更新'}
          </button>}
        </div>}
      </div>
      <div role="group" aria-label="報表類型" className="flex flex-wrap gap-2">
        {['營運概況', '營收與成本', '填答者留存', '行為分析', '系統健康', '推薦成效', '問幣與風險'].map((name, i) => (
          <button
            type="button"
            key={name}
            className="min-h-11 rounded-lg border px-4 text-sm font-semibold aria-pressed:bg-slate-900 aria-pressed:text-white"
            aria-pressed={tab === i}
            onClick={() => setTab(i)}
          >
            {name}
          </button>
        ))}
      </div>
      {tab === 6 ? <Economy id={me.id} days={days} /> : tab === 5 ? <Recommendations id={me.id} days={days} /> : tab === 4 ? <Health id={me.id} /> : tab === 3 ? <Journey id={me.id} days={days} /> : tab === 2 ? <Retention id={me.id} /> : q.isError ? (
        <p role="alert">無法更新報表，請稍後再試。</p>
      ) : q.data ? (
        tab === 1 ? (
          <><Pricing admin /><FinanceReport data={q.data.finance} /></>
        ) : (
          <Overview data={q.data} />
        )
      ) : (
        <p role="status">正在彙整資料…</p>
      )}
    </main>
  );
}
