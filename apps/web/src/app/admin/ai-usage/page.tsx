'use client';

import { useState } from 'react';
import { CalibrationPanel } from '@/components/admin/calibration';
import { api } from '@/lib/api';
import { modelLabel } from '@/lib/survey-models';
import { useAiUsage, type AiUsageResponse } from '@/hooks/use-admin-audit';
import { extractApiError } from '@/lib/extract-error';

const DAY_OPTIONS = [1, 7, 30, 90];

function money(n: number) {
  return `NT$${n.toLocaleString()}`;
}

export default function AdminAiUsagePage() {
  const [tab, setTab] = useState('運行效能');
  const [days, setDays] = useState(30);
  const query = useAiUsage(days);
  const data = query.data;
  const maxDailyCost = Math.max(...(data?.daily.map((d) => d.estCostUsd) ?? [0]), 0);

  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-bold">AI 模型比較</h1>
          <p className="mt-1 text-sm text-muted-foreground">追蹤免費模型的回應速度、服務可用性與審核表現。</p>
        </div>
        {tab !== '審核準確度' && (
          <div className="flex w-fit rounded-md border border-border p-1">
            {DAY_OPTIONS.map((option) => (
              <button
                aria-pressed={days === option}
                key={option}
                onClick={() => setDays(option)}
                className={`rounded px-3 py-1.5 text-sm font-medium ${days === option ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}
              >
                {option === 1 ? '24 小時' : option + ' 天'}
              </button>
            ))}
          </div>
        )}
      </div>
      <nav aria-label="模型比較" className="mb-5 flex gap-4 border-b border-[#ded8cd] sm:gap-8">
        {['運行效能', '審核準確度', '用量與成本'].map((label) => (
          <button
            key={label}
            type="button"
            aria-pressed={label === tab}
            onClick={() => setTab(label)}
            className="min-h-11 border-b-2 border-transparent text-sm text-slate-600 aria-pressed:border-[#126b8a] aria-pressed:font-semibold aria-pressed:text-[#126b8a]"
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === '審核準確度' && <CalibrationPanel initiallyOpen />}
      {tab !== '審核準確度' && query.error && (
        <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {extractApiError(query.error, 'AI 使用量載入失敗')}
        </div>
      )}

      {tab !== '審核準確度' && query.isLoading && <p className="text-sm text-muted-foreground">載入中…</p>}

      {data && tab === '運行效能' && <Performance data={data} />}
      {tab === '用量與成本' && !query.isLoading && data && data.totals.calls === 0 && (
        <div className="mb-5 rounded-lg border-2 border-dashed border-border p-12 text-center">
          <p className="text-muted-foreground">目前區間沒有 AI 使用紀錄</p>
        </div>
      )}

      {data && tab === '用量與成本' && (
        <div className="space-y-6">
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
            <Metric label="呼叫數" value={data.totals.calls.toLocaleString()} />
            <Metric label="總 Tokens" value={data.totals.totalTokens.toLocaleString()} />
            <Metric label="錯誤數" value={data.totals.errors.toLocaleString()} />
            <Metric label="快取命中" value={data.totals.cacheHits.toLocaleString()} />
            <Metric label="成本 USD" value={`US$${data.totals.estCostUsd.toFixed(4)}`} />
            <Metric label="成本 NT$" value={money(Math.round(data.totals.estCostTwd))} />
          </section>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="min-w-0 overflow-x-auto rounded-lg border border-border bg-card p-5">
              <h2 className="mb-4 text-base font-semibold">依模型</h2>
              {data.byModel.length === 0 ? (
                <p className="text-sm text-muted-foreground">沒有模型資料</p>
              ) : (
                <table className="w-full min-w-[360px] text-left text-sm">
                  <thead className="border-b border-border text-xs text-muted-foreground">
                    <tr>
                      <th className="py-2 font-medium">模型</th>
                      <th className="py-2 font-medium">呼叫</th>
                      <th className="py-2 font-medium">Tokens</th>
                      <th className="py-2 font-medium">USD</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byModel.map((item) => (
                      <tr key={item.model} className="border-b border-border last:border-0">
                        <td className="py-2 font-medium">{modelLabel(item.model)}</td>
                        <td className="py-2 tabular-nums">{item.calls.toLocaleString()}</td>
                        <td className="py-2 tabular-nums">{item.totalTokens.toLocaleString()}</td>
                        <td className="py-2 tabular-nums">US${item.estCostUsd.toFixed(4)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section className="min-w-0 overflow-x-auto rounded-lg border border-border bg-card p-5">
              <h2 className="mb-4 text-base font-semibold">依 Prompt Key</h2>
              {data.byPromptKey.length === 0 ? (
                <p className="text-sm text-muted-foreground">沒有 prompt 資料</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[560px] text-left text-sm">
                    <thead className="border-b border-border text-xs text-muted-foreground">
                      <tr>
                        <th className="py-2 font-medium">Prompt Key</th>
                        <th className="py-2 font-medium">呼叫</th>
                        <th className="py-2 font-medium">Tokens</th>
                        <th className="py-2 font-medium">Latency</th>
                        <th className="py-2 font-medium">錯誤率</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byPromptKey.map((item) => {
                        const rate = item.errorRate * 100;
                        return (
                          <tr key={item.promptKey} className="border-b border-border last:border-0">
                            <td className="py-2 font-medium">{item.promptKey}</td>
                            <td className="py-2 tabular-nums">{item.calls.toLocaleString()}</td>
                            <td className="py-2 tabular-nums">{item.totalTokens.toLocaleString()}</td>
                            <td className="py-2 tabular-nums">
                              {Math.round(item.avgLatencyMs).toLocaleString()} ms
                            </td>
                            <td
                              className={`py-2 font-semibold tabular-nums ${rate > 10 ? 'text-red-600' : 'text-green-700'}`}
                            >
                              {rate.toFixed(1)}%
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <section className="min-w-0 overflow-x-auto rounded-lg border border-border bg-card p-5">
            <h2 className="mb-4 text-base font-semibold">每日成本</h2>
            {data.daily.length === 0 ? (
              <p className="text-sm text-muted-foreground">沒有每日資料</p>
            ) : (
              <div className="space-y-3">
                {data.daily.map((day) => {
                  const width = maxDailyCost > 0 ? Math.max(2, (day.estCostUsd / maxDailyCost) * 100) : 2;
                  return (
                    <div key={day.date} className="grid grid-cols-[92px_1fr_88px] items-center gap-3 text-sm">
                      <span className="text-xs text-muted-foreground">{day.date}</span>
                      <div className="h-5 rounded bg-muted">
                        <div className="h-5 rounded bg-[#126b8a]" style={{ width: `${width}%` }} />
                      </div>
                      <span className="text-right text-xs tabular-nums">US${day.estCostUsd.toFixed(4)}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-bold tabular-nums">{value}</p>
    </div>
  );
}

const modes = {
  preferred: '首選模型',
  free: '免費備援',
  evaluation: '僅內部評測',
  local: '檢核題',
  'paid-disabled': '付費擴充',
};
const duration = (ms: number | null | undefined) =>
  ms == null ? '—' : ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' 秒';

function ReportCheck() {
  const [busy, run] = useState(''),
    [results, update] = useState<Record<string, string>>({});
  async function test(key: string) {
    const automatic = key === 'auto',
      model = automatic ? 'glm-4.7-flash' : key;
    if (busy) return;
    run(key);
    update((r) => ({ ...r, [key]: '' }));
    let text: string;
    try {
      const { data } = await api.post<{
        model: string;
        ok: boolean;
        verified: number;
        ms: number;
        reason: string;
        attempts?: Array<{ model: string; result: string; ms: number }>;
      }>('/external/test/report-model', { model, automatic }, { timeout: 70000 });
      const path = automatic
        ? (data.attempts?.map(
            (entry) => modelLabel(entry.model) + ' · ' + entry.result + ' · ' + duration(entry.ms),
          ) ?? [modelLabel(data.model)])
        : [];
      const summary = data.ok
        ? '通過 · 核對 ' + data.verified + ' 項 · 使用 1 次額度'
        : (automatic && data.attempts?.length ? '' : data.reason + ' · ') + '未扣額度';
      text = [...path, summary + ' · 共 ' + duration(data.ms)].join('\n');
    } catch (err) {
      text = extractApiError(err, '未確認測試結果，請先查詢額度。');
    }
    update((r) => ({ ...r, [key]: text }));
    run('');
  }
  return (
    <section className="rounded-xl border border-[#ded8cd] bg-[#faf8f2] p-4">
      <h3 className="font-semibold">報告模型實測</h3>
      <p className="my-2 text-sm leading-relaxed">
        只傳送固定的 40 份合成統計，分別核對兩款免費模型選出的題號與行動。每個模型每 15
        分鐘限測一次，成功使用管理員 1 次分析額度。不使用快取。單測不切換模型，自動切換測試先嘗試
        4.7，遇暫時限流、逾時、冷卻或內容未通過核對時，會嘗試 4.5。各測試共用限制。
      </p>
      <div className="grid gap-3 md:grid-cols-3">
        {['glm-4.7-flash', 'glm-4.5-flash', 'auto'].map((m) => (
          <div key={m} className="min-w-0">
            <button
              type="button"
              className="min-h-11 rounded-lg border border-[#126b8a] px-3 text-sm font-semibold text-[#126b8a] disabled:opacity-50"
              disabled={!!busy}
              onClick={() => void test(m)}
            >
              {busy === m ? '核對中…' : m === 'auto' ? '測試自動切換' : '測試 ' + modelLabel(m)}
            </button>
            <p role="status" className="mt-1 whitespace-pre-line break-words text-sm leading-6">
              {results[m]}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

function Performance({ data }: { data: AiUsageResponse }) {
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-serif text-xl font-semibold">供應商與備援</h2>
        <span className="text-xs text-slate-600">近 {data.days === 1 ? '24 小時' : data.days + ' 天'} · 不含快取</span>
      </div>
      <p className="text-sm leading-6 text-slate-600">
        回應成功率衡量服務是否回傳結果。平均與第 95 百分位耗時僅計成功請求。審核是否正確請查看「審核準確度」。
      </p>
      <p className="text-sm text-slate-600">智慧調度依本機最近一分鐘同類任務的成功率、耗時與即時負載調整順序。冷卻中的模型暫停接收新任務。</p>
      <ReportCheck />
      <div className="grid gap-4 md:grid-cols-2">
        {data.providers?.map((p) => {
          const row = data.byModel.find((m) => m.model === p.model);
          const local = p.mode === 'local';
          const status =
            p.mode === 'paid-disabled'
              ? '已停用'
              : !p.ready
                ? '未啟用'
                : local
                  ? '可使用'
                  : p.coolingSeconds
                    ? '冷卻中'
                    : '已設定';
          return (
            <article key={p.model} className="min-w-0 rounded-xl border border-[#ded8cd] bg-card p-4 sm:p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs text-slate-600">
                    {p.provider} · {modes[p.mode]}
                  </p>
                  <h3 className="mt-1 text-base font-semibold">{modelLabel(p.model).split(' · ').at(-1)}</h3>
                </div>
                <span
                  className={
                    'shrink-0 rounded-full px-2.5 py-1 text-xs ' +
                    (p.coolingSeconds
                      ? 'bg-amber-50 text-amber-900'
                      : p.ready
                        ? 'bg-teal-50 text-teal-900'
                        : 'bg-stone-100 text-stone-600')
                  }
                >
                  {status}
                </span>
              </div>
              {p.ready && ['preferred','free'].includes(p.mode) && <p className="mt-2 text-xs text-slate-600">本機調度中 {p.active ?? 0} 件</p>}
              {p.ready && !!p.coolingSeconds && (
                <p className="mt-3 text-sm leading-6 text-amber-900">
                  暫停調度，約 {p.coolingSeconds} 秒後可再試。其他可用模型繼續服務。
                </p>
              )}
              {local ? (
                <p className="mt-4 text-sm">
                  已使用 {row?.live ?? 0} 次，題庫在伺服器產生檢核題，不呼叫外部 AI。
                </p>
              ) : row?.live ? (
                <dl className="mt-4 grid grid-cols-3 gap-x-2 gap-y-4 border-t pt-3 text-xs tabular-nums">
                  {Object.entries({
                    回應成功率: ((100 * row.ok) / row.live).toFixed(1) + '%',
                    成功與總數: row.ok + ' / ' + row.live,
                    限流次數: row.limited,
                    平均耗時: duration(row.avgMs),
                    'P95 耗時': duration(row.p95Ms),
                    逾時次數: row.timeouts,
                  }).map(([k, value]) => (
                    <div key={k}>
                      <dt className="text-slate-600">{k}</dt>
                      <dd className="mt-1 text-sm font-semibold">{value}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="mt-4 text-sm text-slate-600">
                  {p.mode === 'paid-disabled'
                    ? '不會自動切換到付費服務。'
                    : p.mode === 'evaluation'
                      ? '限合成案例評測，不接收實際問卷。'
                      : p.ready
                        ? '這段期間沒有請求紀錄。'
                        : '尚未完成設定，系統會自動略過。'}
                </p>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
