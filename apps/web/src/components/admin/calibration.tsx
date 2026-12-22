'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { modelLabel } from '@/lib/survey-models';
import { api } from '@/lib/api';

type Stats = {
  valid: number;
  invalid: number;
  falseReject: number;
  falsePass: number;
  manual: number;
  caught: number;
};
type Report = {
  gate?: {
    policy: string;
    total: number;
    automatic: number;
    stats: Stats;
    pending: number;
    sampled: number;
    deferred: number;
    automaticLabels: Stats;
    issues: string[];
    eligibleForReview: boolean;
  };
  blind?: {
    revision: string;
    completed: number;
    deferred: number;
    next: (NonNullable<Report['next']> & { deferred: boolean }) | null;
    progress: { model: string; partial: number; stopped: number; retry: string | null }[];
  };
  revision: string;
  version: string;
  total: number;
  labeled: number;
  uncertain: number;
  models: { model: string; reference: Stats; human: Stats; strict?: Stats; exhausted: number }[];
  outcome?: { before: Stats; after: Stats; diverted: number; appeals: Stats };
  independent?: {
    total: number;
    completed: number[];
    common: number;
    primary: Stats;
    paired: Stats;
    met: boolean;
    reviewed?: Stats;
    humanMet?: boolean;
    categories: (Stats & { name: string })[];
  };
  comparison?: {
    size: number;
    preferred: string | null;
    models: (Stats & {
      model: string;
      errors: {
        id: number;
        title: string;
        answer: string;
        check: string;
        count: string;
        seconds: number;
        label: string;
        verdict: string;
      }[];
    })[];
  };
  real: (Stats & { model: string; prompt: string })[];
  next: {
    sample: number;
    title: string;
    seconds: number;
    count: string;
    answer: string;
    check: string;
  } | null;
};
const key = ['admin', 'calibration'];
export function ratio(n: number, total: number) {
  return total ? ((100 * n) / total).toFixed(1) + '%（' + n + '/' + total + '）' : '樣本不足';
}
export function decisionAccuracy(s: Stats) {
  const decided = s.valid + s.invalid - s.manual;
  return ratio(decided - s.falseReject - s.falsePass, decided);
}
function Summary({ s }: { s: Stats }) {
  return s.valid + s.invalid === 0 ? (
    <p className="mt-2 text-muted-foreground">尚無可比較的判定</p>
  ) : (
    <dl className="mt-2 grid grid-cols-2 gap-3 text-xs tabular-nums">
      {Object.entries({
        自動判定準確率: decisionAccuracy(s),
        自動判定占比: ratio(s.valid + s.invalid - s.manual, s.valid + s.invalid),
        正常誤退: ratio(s.falseReject, s.valid),
        異常漏判: ratio(s.falsePass, s.invalid),
        異常攔截: ratio(s.caught, s.invalid),
        交人工複核: ratio(s.manual, s.valid + s.invalid),
      }).map(([k, v]) => (
        <div key={k}>
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="mt-1 break-words text-sm font-medium">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
export function CalibrationPanel({ initiallyOpen = false }: { initiallyOpen?: boolean } = {}) {
  const [filter, setFilter] = useState('all');
  const [maxCases, setMaxCases] = useState(6);
  const [expanded, expand] = useState(initiallyOpen);
  const [source, select] = useState<'human' | 'reference'>('reference');
  const client = useQueryClient();
  const query = useQuery<Report>({
    queryKey: key,
    enabled: expanded,
    queryFn: async () => (await api.get('/admin/calibration')).data,
    retry: false,
    refetchInterval: expanded ? 30000 : false,
  });
  const data = query.data;
  const label = useMutation({
    mutationFn: async (input: { sample: number; label: string; revision: string }) =>
      (await api.post<Report>('/admin/calibration', input)).data,
    onSuccess: async (result) => {
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, result);
    },
    onError: () => query.refetch(),
  });
  const independentLabel = useMutation({
    mutationFn: async (input: { sample: number; label: string; revision: string; deferred: boolean }) =>
      (await api.post<Report>('/admin/calibration/blind', input)).data,
    onSuccess: async (result) => {
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, result);
    },
    onError: () => query.refetch(),
  });
  const blind = data?.blind;
  const example = blind?.next;
  const gate = data?.gate;
  const current = data?.next;
  return (
    <section className="mb-6 rounded-xl border border-border bg-card p-4 text-sm">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => expand((v) => !v)}
        className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 text-left"
      >
        <span className="font-serif text-lg font-semibold">AI 審核校準</span>
        <span className="text-primary underline underline-offset-4">
          {expanded ? '收起' : '比較模型與盲評'}
        </span>
      </button>
      {expanded && (
        <>
          {query.isLoading && <p role="status">正在讀取校準結果…</p>}
          {query.isError && (
            <p role="alert">
              無法讀取校準結果。
              <button className="underline" onClick={() => query.refetch()}>
                重新載入
              </button>
            </p>
          )}
          {data && (
            <div className="space-y-4">
              <p className="text-muted-foreground">
                相同的 {data.total} 個合成案例，各模型獨立評分。低於 80
                分的證據信心交給人工，缺漏或逾時的批次不計分。準確率只計有明確標籤且自動判定的案例。請一併比較樣本數及自動判定占比，批次結果無法推算平台整體誤判率。
              </p>
              {gate && (
                <section
                  aria-label="自動審核調整條件"
                  className="rounded-xl border border-[#c7baa4] bg-[#fdfaf4] p-4 text-[#463a29]"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-serif text-lg font-semibold">自動審核維持現況</h3>
                    <span className="text-sm">
                      {gate.eligibleForReview ? '可交管理員評估調整' : '尚未達到調整條件'}
                    </span>
                  </div>
                  <ul className="my-3 list-disc space-y-1 pl-5 text-sm leading-6">
                    {gate.issues.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                  <details className="border-t border-[#ddd1bc] pt-2">
                    <summary className="cursor-pointer py-2">
                      近 30 天本版實際複核 · {gate.stats.valid + gate.stats.invalid} 筆
                    </summary>
                    <p className="my-2">
                      本版共 {gate.total} 筆 AI 初判，自動判定 {ratio(gate.automatic, gate.total)}。待結案申訴{' '}
                      {gate.pending} 筆。
                    </p>
                    <p className="my-2">
                      抽查已確認 {gate.sampled} 筆，證據不足 {gate.deferred} 筆。自動判定中，人工確認正常{' '}
                      {gate.automaticLabels.valid} 筆、異常 {gate.automaticLabels.invalid} 筆。
                    </p>
                    <Summary s={gate.automaticLabels} />
                    <p className="mt-3 text-xs leading-5">
                      以上比率只取已經人工核對的自動判定，以第一次 AI
                      判定比對，待結案不計分。複核與申訴有選樣偏差，不能推算整體準確率。達標後仍需人工確認才調整。規則版本{' '}
                      {gate.policy}。
                    </p>
                    <SpotCheck />
                    <a
                      href="/admin/responses"
                      className="mt-2 inline-flex min-h-11 items-center underline underline-offset-4"
                    >
                      查看待複核答卷
                    </a>
                  </details>
                </section>
              )}
              {blind && data.independent && (
                <details className="rounded-xl border p-4">
                  <summary className="cursor-pointer py-2 font-semibold">
                    獨立案例盲評 · 已確認 {blind.completed} / {data.independent.total} 筆
                  </summary>
                  <p className="my-2 text-sm leading-6">
                    請獨立判斷合成案例。單次檢核失誤、簡短或快速作答都不足以判定異常。證據不足可先略過，剩餘{' '}
                    {blind.deferred} 筆待重看。確認後不能改寫，不影響填答或獎勵。
                  </p>
                  {example ? (
                    <div key={example.sample} className="space-y-3 rounded-lg bg-muted/60 p-3">
                      <p className="break-words font-medium">{example.title}</p>
                      <p className="break-words rounded-lg bg-background p-3">
                        {example.count} · {example.answer}
                      </p>
                      <p>
                        檢核填寫「{example.check}」 · {example.seconds} 秒
                        {example.deferred ? ' · 再次確認' : ''}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {Object.entries({
                          valid: '判為正常',
                          invalid: '判為異常',
                          uncertain: '稍後重看',
                        }).map(([label, title]) => (
                          <button
                            key={label}
                            type="button"
                            disabled={independentLabel.isPending}
                            className="min-h-11 rounded-lg border bg-background px-4 hover:border-primary disabled:opacity-60"
                            onClick={() =>
                              independentLabel.mutate({
                                label,
                                revision: blind.revision,
                                sample: example.sample,
                                deferred: example.deferred,
                              })
                            }
                          >
                            {title}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p role="status">所有獨立案例已完成人工標註。</p>
                  )}
                  {independentLabel.isError && (
                    <p role="alert">未能送出，可能已有其他人完成。請核對目前顯示的案例。</p>
                  )}
                  {independentLabel.isSuccess && (
                    <p className="mt-2 text-xs" role="status">
                      已儲存本次盲評。
                    </p>
                  )}
                </details>
              )}
              {data.independent && (
                <details className="rounded-xl border border-[#b9ccc5] bg-[#f6faf7] p-4 text-[#213f36]">
                  <summary className="cursor-pointer py-2 font-semibold">
                    獨立驗證與雙模型複核 · {data.independent.common} / {data.independent.total} 筆
                  </summary>
                  <p className="mt-3 text-sm">
                    4.7 已完成 {data.independent.completed[0]} 筆，4.5 已完成 {data.independent.completed[1]}{' '}
                    筆。這批合成題不參與模型推薦。只比較兩款模型都已完成的案例。
                  </p>
                  {blind?.progress.map((m) => (
                    <p key={m.model} className="mt-1 text-xs leading-5">
                      {modelLabel(m.model)} · 暫存 {m.partial} 筆，未計分
                      {m.retry &&
                        ' · 限流，最快於 ' +
                          new Date(m.retry).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }) +
                          '（台北）再試'}
                      {m.stopped > 0 && ' · ' + m.stopped + ' 批已達重試上限'}
                    </p>
                  ))}
                  <div className="my-3 grid gap-3 md:grid-cols-2">
                    <div className="rounded-xl bg-white p-3">
                      <strong>4.5 單獨判定</strong>
                      <Summary s={data.independent.primary} />
                    </div>
                    <div className="rounded-xl bg-white p-3">
                      <strong>加入第二意見與文字檢查</strong>
                      <Summary s={data.independent.paired} />
                    </div>
                  </div>
                  {data.independent.reviewed && (
                    <details className="mb-3 rounded-xl bg-white p-3">
                      <summary className="cursor-pointer py-2 font-semibold">
                        與人工盲評比對 · {data.independent.reviewed.valid + data.independent.reviewed.invalid}{' '}
                        筆
                      </summary>
                      <Summary s={data.independent.reviewed} />
                      <p className="mt-2 text-xs">只比較兩模型均完成且人工已確認的獨立合成案例。</p>
                    </details>
                  )}
                  <p className="text-xs leading-5">
                    模擬以 4.5 初判，退件未獲 4.7
                    同意、通過卻有重覆輸入或改判指令，均轉人工。實際填答另查行為與引證。評估目標為自動判定至少
                    80%、準確率至少 97%、誤退低於 2%、漏判低於 5%。
                  </p>
                  <p className="my-2 font-medium">
                    {data.independent.common !== data.independent.total
                      ? '尚未完成所有案例'
                      : data.independent.met
                        ? '本輪達標'
                        : '本輪未達標'}
                  </p>
                  {data.independent.categories.map((c) => (
                    <p key={c.name} className="border-t py-2 text-sm">
                      {c.name}　{c.valid + c.invalid} 筆 · 誤判 {c.falseReject + c.falsePass} · 複核{' '}
                      {c.manual}
                    </p>
                  ))}
                  {data.outcome && (
                    <div className="mt-4 border-t pt-3 leading-6">
                      <h4 className="font-semibold">最近 30 天的人工結論</h4>
                      <p>
                        雙模型處理且已有人工結論的 {data.outcome.before.valid + data.outcome.before.invalid}{' '}
                        筆中，有 {data.outcome.diverted} 筆由原擬退件轉交人工。經人工認定有效者的誤退從{' '}
                        {data.outcome.before.falseReject} 筆變為 {data.outcome.after.falseReject} 筆。
                      </p>
                      <p>
                        已結案的 AI 審核申訴共 {data.outcome.appeals.valid + data.outcome.appeals.invalid}{' '}
                        筆，其中申訴成立 {data.outcome.appeals.valid}{' '}
                        筆。只計可追溯原始判定的案件，無法代表全體填答。
                      </p>
                    </div>
                  )}
                </details>
              )}
              {data.comparison && (
                <details className="rounded-xl border bg-background p-4">
                  <summary className="cursor-pointer font-semibold">
                    同批比較與誤判案例庫 · {data.comparison.size} 筆
                  </summary>
                  <p className="my-3 text-sm leading-6">
                    只比較兩款 GLM 都完成的批次。
                    {data.comparison.preferred
                      ? '新問卷預選 ' + modelLabel(data.comparison.preferred) + '。'
                      : '同批樣本或自動判定比例不足，維持預設。'}
                    目標為正常誤退低於 2%、異常漏判低於 5%。
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {data.comparison.models.map((model) => (
                      <div key={model.model} className="min-w-0 rounded-lg bg-muted p-3">
                        <h4 className="font-semibold">{modelLabel(model.model)}</h4>
                        <Summary s={model} />
                      </div>
                    ))}
                  </div>
                  <p className="my-3 text-xs leading-5">
                    僅列出合成案例，與實際填答及人工盲評分開。正常及異常各至少 50 筆、自動判定占比至少 80%
                    才參與推薦。每筆正常誤退計 2 分，漏判 1 分，人工複核 0.25 分，分數較低者優先。
                  </p>
                  <select
                    aria-label="篩選誤判類型"
                    className="mb-2 min-h-11 rounded-lg border bg-background px-3"
                    value={filter}
                    onChange={(e) => {
                      setFilter(e.target.value);
                      setMaxCases(6);
                    }}
                  >
                    <option value="all">所有誤判</option>
                    <option value="valid">正常誤退</option>
                    <option value="invalid">異常漏判</option>
                  </select>
                  {data.comparison.models.map((m) => {
                    const errors = m.errors.filter((err) => filter === 'all' || err.label === filter);
                    return (
                      <div key={m.model} className="my-3">
                        <h4 className="font-medium">
                          {modelLabel(m.model)} · {errors.length} 筆
                        </h4>
                        {errors.slice(0, maxCases).map((err) => (
                          <p className="mt-2 break-words rounded-lg bg-muted/50 p-3 leading-6" key={err.id}>
                            <strong>
                              #{err.id} · {err.label === 'valid' ? '正常誤退' : '異常漏判'}
                            </strong>
                            　{err.title}
                            <br />
                            {err.count} · {err.answer} · 檢核「{err.check}」 · {err.seconds} 秒
                          </p>
                        ))}
                      </div>
                    );
                  })}
                  {data.comparison.models.some(
                    (m) => m.errors.filter((e) => filter === 'all' || filter === e.label).length > maxCases,
                  ) && (
                    <button
                      type="button"
                      className="min-h-11 underline"
                      onClick={() => setMaxCases((n) => n + 10)}
                    >
                      再看十筆
                    </button>
                  )}
                </details>
              )}
              <div className="flex flex-wrap gap-2">
                {(['reference', 'human'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={source === v}
                    onClick={() => select(v)}
                    className="min-h-11 rounded-lg border border-border px-4 aria-pressed:bg-foreground aria-pressed:text-background"
                  >
                    {v === 'reference' ? '合成預設標籤' : '人工盲評標籤'}
                  </button>
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {data.models.map((m) => (
                  <article key={m.model} className="min-w-0 rounded-lg bg-muted/60 p-3">
                    <h3 className="font-semibold">{modelLabel(m.model)}</h3>
                    <p className="mt-1 text-xs">
                      可比較 {m[source].valid + m[source].invalid} / {data.total} 筆
                      {m.exhausted > 0 ? ' · ' + m.exhausted + ' 批未取得完整結果' : ''}
                    </p>
                    <Summary s={m[source]} />
                    {source === 'reference' && m.strict && m.reference.valid + m.reference.invalid > 0 && (
                      <details className="mt-3 border-t pt-2">
                        <summary className="cursor-pointer py-2 text-sm font-medium">
                          比較信心門檻提高到 90 分
                        </summary>
                        <p className="mt-1 text-xs leading-5 text-muted-foreground">
                          將同一批 80 至 89 分的自動判定改列人工複核，增加{' '}
                          {m.strict.manual - m.reference.manual} 筆。此試算不改動實際審核或獎勵。
                        </p>
                        <Summary s={m.strict} />
                      </details>
                    )}
                  </article>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                版本 {data.version}。正常誤退以正常樣本為分母，漏判與攔截以異常樣本為分母。人工複核獨立計數。
              </p>
              <div className="rounded-lg border border-border p-3">
                <h3 className="font-semibold" aria-live="polite">
                  人工盲評 · 已標註 {data.labeled} / {data.total}
                </h3>
                <p className="my-2 text-xs text-muted-foreground">
                  不顯示模型與預設答案。不確定的 {data.uncertain} 筆不計入比較。標註不會改動真實填答或獎勵。
                </p>
                {current ? (
                  <>
                    <p>{current.title}</p>
                    <p className="my-2 break-words rounded-md bg-background p-3">
                      {current.count} · {current.answer}
                      <br />
                      檢核填寫「{current.check}」 · 耗時 {current.seconds} 秒
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {Object.entries({ valid: '正常', invalid: '異常', uncertain: '不確定' }).map(
                        ([value, title]) => (
                          <button
                            type="button"
                            key={value}
                            className="min-h-11 rounded-lg border border-border px-4 hover:bg-muted disabled:opacity-60"
                            disabled={label.isPending}
                            onClick={() =>
                              label.mutate({ sample: current.sample, label: value, revision: data.revision })
                            }
                          >
                            {title}
                          </button>
                        ),
                      )}
                    </div>
                    {label.isError && <p role="alert">未能儲存，請確認最新案例後再試。</p>}
                  </>
                ) : (
                  <p>本版案例皆已標註</p>
                )}
              </div>
              <h3 className="font-semibold">近 30 天 · 已人工複核的實際填答</h3>
              <p className="text-xs text-muted-foreground">
                依原始裁決與人工結果比對，以已結案的申訴為準。待決申訴不列入，樣本有選擇偏差。
              </p>
              {!data.real.length && <p>尚無附原始判定的結案樣本</p>}
              {data.real.map((row) => (
                <article key={row.model + row.prompt} className="rounded-lg bg-muted p-3">
                  <h4>
                    {row.model} · {row.prompt}
                  </h4>
                  <Summary s={row} />
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

type Spot = {
  id: string;
  policy: string;
  check: number | null;
  pattern: number | null;
  consistency: number | null;
  evidence: string[];
};
function SpotCheck() {
  const client = useQueryClient();
  const [item, setItem] = useState<Spot | null | undefined>(undefined);
  const [saved, setSaved] = useState(false);
  const open = useMutation({
    mutationFn: async () => (await api.get<Spot | null>('/admin/calibration/spot')).data,
    onSuccess: (result) => {
      setSaved(false);
      setItem(result || null);
      record.reset();
    },
  });
  const record = useMutation({
    mutationFn: async (body: { id: string; policy: string; label: string }) =>
      api.post('/admin/calibration/spot', body),
    onSuccess: async () => {
      setItem(undefined);
      setSaved(true);
      await client.invalidateQueries({ queryKey: key });
    },
    onError: () => setItem(undefined),
  });
  return (
    <div className="my-3 space-y-2 rounded-lg border border-[#ddd1bc] bg-white p-3">
      <h4 className="font-semibold">實際答卷抽查</h4>
      <p className="text-xs leading-5">
        抽查自動通過與退件的答卷，不顯示原判。只提供遮蔽過的 AI
        引證及行為訊號，無法確認時請選證據不足。標記不影響填答者、問幣或申訴。
      </p>
      {item ? (
        <div className="space-y-2">
          <p>
            檢核 {item.check ?? '無'} · 一致性 {item.consistency ?? '無'} · 選項模式 {item.pattern ?? '無'}
          </p>
          {item.evidence.length ? (
            item.evidence.map((v, i) => (
              <p key={i} className="break-words text-sm">
                {v}
              </p>
            ))
          ) : (
            <p>沒有可核對的引證。</p>
          )}
          <div className="flex flex-wrap gap-2">
            {Object.entries({ valid: '確認正常', invalid: '確認異常', uncertain: '證據不足' }).map(
              ([label, title]) => (
                <button
                  type="button"
                  key={label}
                  disabled={record.isPending || (!item.evidence.length && label !== 'uncertain')}
                  className="min-h-11 rounded-lg border px-3 disabled:opacity-50"
                  onClick={() => record.mutate({ id: item.id, policy: item.policy, label })}
                >
                  {title}
                </button>
              ),
            )}
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="min-h-11 rounded-lg border px-4"
          disabled={open.isPending || record.isPending}
          onClick={() => open.mutate()}
        >
          取得一筆抽查
        </button>
      )}
      {item === null && <p role="status">目前沒有符合抽查條件的答卷。</p>}
      {saved && <p role="status">已儲存抽查結果。</p>}
      {(open.isError || record.isError) && <p role="alert">無法完成抽查，資料可能已變更。請重新取得。</p>}
    </div>
  );
}
