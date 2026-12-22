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
  revision: string;
  version: string;
  total: number;
  labeled: number;
  uncertain: number;
  models: { model: string; reference: Stats; human: Stats; strict?: Stats; exhausted: number }[];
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
                        <summary className="cursor-pointer py-2 text-sm font-medium">比較信心門檻提高到 90 分</summary>
                        <p className="mt-1 text-xs leading-5 text-muted-foreground">
                          將同一批 80 至 89 分的自動判定改列人工複核，增加 {m.strict.manual - m.reference.manual} 筆。此試算不改動實際審核或獎勵。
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
