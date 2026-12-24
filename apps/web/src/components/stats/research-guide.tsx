'use client';
import { HypothesisLab } from './hypothesis-lab';
import { useState } from 'react';
type Question = {
  title: string;
  type: string;
  variant?: string;
  totalAnswers: number;
  excludeFromInsights?: boolean;
  npsScore?: number | null;
  estimate?: { n: number; mean: number; sd: number | null; ci95: [number, number] | null } | null;
  intervals?: ([number, number] | null)[];
  optionCounts?: { label: string; count: number }[];
};
export function samplePlan(points: number) {
  const margin = points / 100;
  return Math.ceil((1.959963984540054 ** 2 * 0.25) / (margin * margin));
}
export function recommendations(data: Question[]) {
  const questions = data.filter((q) => !q.excludeFromInsights && q.totalAnswers > 0);
  const single = questions.filter(
    (q) => q.type === 'single_choice' && (q.optionCounts?.filter((o) => o.count > 0).length ?? 0) >= 2,
  );
  const scale = questions.filter((q) => q.type === 'rating' && q.estimate?.sd);
  return [
    {
      name: '描述統計',
      target: 'questions',
      ok: questions.length > 0,
      why: '先查看各題分母、分布與缺漏。',
      need: '尚未收到可分析的有效回答。',
    },
    {
      name: '交叉分析',
      target: 'cross',
      ok: single.length >= 2,
      why: '比較兩題選項的組合，檢查交叉格人數與關聯強度。',
      need: '需要兩道各有兩種以上有效選項的單選題。',
    },
    {
      name: '組間差異',
      target: 'difference',
      ok: scale.length > 0 && single.some((q) => q.optionCounts!.filter((o) => o.count >= 2).length >= 2),
      why: '兩組用 Welch t 檢定，三組以上可用 ANOVA。請先確認各組的獨立性、分布與變異。',
      need: '需要有變異的評分題，以及至少兩組各有兩人以上的單選題。',
    },
    {
      name: '相關與量表信度',
      target: 'scale',
      ok: scale.length >= 2,
      why: '線性關係看 Pearson，序位資料看 Spearman。同尺度前後測可比較配對差值。同一構面的題目才適合一起算信度。',
      need: '需要至少兩道有變異的評分題。',
    },
    {
      name: '迴歸分析',
      target: 'regression',
      ok: scale.length >= 2 && scale.filter((q) => q.totalAnswers >= 3).length >= 2,
      why: '先確認完整樣本多於預測變數數量加一，再檢查共線性與殘差。',
      need: '至少需要兩道有變異的評分題，各有三筆以上作答。',
    },
    {
      name: 'NPS 推薦值',
      target: 'nps',
      ok: questions.some((q) => q.variant === 'nps'),
      why: '以推薦者比例減去批評者比例。',
      need: '需要已收到作答的 0 至 10 分推薦意願題。',
    },
  ];
}
const number = (v?: number | null) => (v == null ? '—' : v.toFixed(2));
export function ResearchGuide({
  surveyId,
  data,
  total,
  download,
}: {
  surveyId: string;
  data: Question[];
  total: number;
  download: (format: 'research.pdf' | 'briefing.pptx' | 'research.docx' | 'dataset.sav') => void;
}) {
  const [error, setError] = useState(5);
  const choices = recommendations(data);
  const target = samplePlan(error);
  const rows = data
    .map((q, i) => ({ ...q, number: i + 1 }))
    .filter((q) => !q.excludeFromInsights && q.totalAnswers > 0);
  const numeric = rows.filter((q) => q.estimate);
  return (
    <section className="rounded-2xl border border-[#d9d6c8] bg-[#fcfaf4] p-4 text-[#223e43] sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold tracking-[0.16em] text-[#346960]">進階量化分析</p>
          <h2 className="mt-1 font-serif text-xl font-semibold">這份問卷適合哪些分析？</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          {(['research.pdf', 'research.docx', 'briefing.pptx', 'dataset.sav'] as const).map((f) => (
            <button
              key={f}
              type="button"
              disabled={!rows.length}
              className="min-h-11 rounded-lg border border-[#346960] bg-white px-3 text-sm font-medium hover:bg-[#e7efe7] disabled:opacity-50"
              onClick={() => download(f)}
            >
              {
                {
                  'research.pdf': '研究報告 PDF',
                  'research.docx': '研究報告 Word',
                  'briefing.pptx': '企業簡報 PPTX',
                  'dataset.sav': 'SPSS 資料檔',
                }[f]
              }
            </button>
          ))}
        </div>
      </div>
      <div className="mt-4 grid gap-5 md:grid-cols-[1.6fr_1fr]">
        <div className="min-w-0">
          {choices
            .filter((c) => c.ok)
            .map((c) => (
              <div key={c.target} className="border-t border-[#ded9ca] py-2.5">
                <a
                  className="inline-flex min-h-9 items-center font-semibold underline decoration-[#8baba1] underline-offset-4"
                  href={'#' + c.target}
                >
                  {c.name} ↗
                </a>
                <p className="text-sm leading-6">{c.why}</p>
              </div>
            ))}
          <p className="text-xs leading-5 text-slate-600">
            依題型和各題有效數初篩。完整配對樣本及變異量須在分析時另行確認。
          </p>
          {choices.some((c) => !c.ok) && (
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer py-2">查看未符合的條件</summary>
              {choices
                .filter((c) => !c.ok)
                .map((c) => (
                  <p key={c.target} className="py-1">
                    <b>{c.name}</b>　{c.need}
                  </p>
                ))}
            </details>
          )}
        </div>
        <div className="min-w-0 rounded-xl bg-[#e9efea] p-4 text-sm leading-6">
          <h3 className="font-semibold">樣本規劃 · 比例估計</h3>
          <label className="mt-2 flex flex-wrap items-center gap-2">
            容許誤差
            <select
              className="min-h-11 rounded-md border bg-white px-3"
              value={error}
              onChange={(e) => setError(Number(e.target.value))}
            >
              {[3, 5, 7, 10].map((v) => (
                <option key={v} value={v}>
                  ±{v} 個百分點
                </option>
              ))}
            </select>
          </label>
          <p className="my-3 text-sm">
            估計需要 <strong className="font-serif text-3xl tabular-nums">{target}</strong> 份
          </p>
          <p>
            目前共 {total} 份有效答卷，
            {total < target ? '還差 ' + (target - total) + ' 份。' : '已達規劃份數。'}
          </p>
          <p className="mt-2 text-xs leading-5 text-slate-600">
            假設簡單隨機抽樣、大母體、95% 信心水準及比例
            50%。各題要看實際有效數。自願填答仍可能有偏差，此估算不保證代表性或檢定力。
          </p>
        </div>
      </div>
      <p className="mt-4 text-xs leading-5 text-slate-600">
        SPSS 保留原題號，僅含數值與類別編碼。複選與矩陣依選項拆欄，缺答留空。逐筆資料仍請妥善保管。
      </p>
      <HypothesisLab surveyId={surveyId} choices={choices} />
      {!!rows.length && (
        <details className="mt-4 border-t border-[#ded9ca] pt-2">
          <summary className="cursor-pointer py-3 font-semibold">APA 格式統計表與 95% 信賴區間</summary>
          {numeric.length > 0 && (
            <>
              <b>表 1</b>
              <p className="mb-2 italic">數值題的描述統計</p>
              <div className="overflow-x-auto">
                <table className="w-full border-y border-current text-right text-sm tabular-nums">
                  <thead className="border-b border-current">
                    <tr>
                      <th className="py-2 text-left">題目</th>
                      {['n', 'M', 'SD', '95% CI'].map((v) => (
                        <th key={v} className="whitespace-nowrap pl-3 italic">
                          {v}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {numeric.map((q) => (
                      <tr key={q.number}>
                        <th className="min-w-28 break-all py-2 text-left font-normal">
                          Q{q.number} {q.title}
                        </th>
                        {[
                          q.totalAnswers,
                          number(q.estimate?.mean),
                          number(q.estimate?.sd),
                          q.estimate?.ci95 ? '[' + q.estimate.ci95.map(number).join(', ') + ']' : '—',
                        ].map((v, i) => (
                          <td key={i} className="whitespace-nowrap py-2 pl-3">
                            {v}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="my-2 text-xs leading-5">
                註。SD 採樣本標準差，與逐題分布的母體標準差不同。平均數採 t 區間，少於兩筆或無變異時略過。
              </p>
            </>
          )}
          {rows
            .filter((q) => q.optionCounts?.length && q.intervals)
            .map((q) => (
              <div key={q.number} className="mt-3 text-sm">
                <h4 className="break-words font-semibold">
                  Q{q.number} {q.title}
                  {q.variant === 'ranking' ? '（第一名）' : ''}
                </h4>
                {q.optionCounts!.map((o, i) => (
                  <div key={i} className="flex flex-wrap justify-between gap-x-3 border-b py-2">
                    <span className="break-all">{o.label}</span>
                    <span className="tabular-nums">
                      {o.count}/{q.totalAnswers} · {((100 * o.count) / q.totalAnswers).toFixed(1)}%　
                      {q.intervals?.[i]?.map((v) => (v * 100).toFixed(1) + '%').join(' – ')}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          <p className="mt-3 text-xs leading-5">
            選項比例採 Wilson 區間。各區間假設樣本獨立，僅供探索。未列入個資題、檢核題及開放文字原文。
          </p>
        </details>
      )}
    </section>
  );
}
