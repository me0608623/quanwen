'use client';
import { useState } from 'react';
import type { ScaleReliabilityResult } from '@/hooks/use-analytics';
import { api } from '@/lib/api';

const designs = [
  [
    'difference',
    '不同群體的平均數有差異嗎？',
    '各組母體平均數相等',
    '至少有一組平均數不同',
    '兩組使用 Welch t 與 Cohen’s d，三組以上使用 ANOVA 與 η²。各人只屬一組，檢查離群值、組內分布及 ANOVA 等變異假設。',
  ],
  [
    'cross',
    '兩個類別變項有關聯嗎？',
    '兩變項獨立',
    '兩變項有關聯',
    '交叉表搭配 Cramér’s V 評估強度。先檢查預期格數與觀測獨立性，小格數請採精確檢定。',
  ],
  [
    'correlation',
    '兩個分數有線性關聯嗎？',
    '母體相關係數為零',
    '母體相關係數不為零',
    '用 Pearson r 表達方向和強度。需成對連續資料，先確認線性、離群值與雙變量常態性。',
  ],
  [
    'regression',
    '一組分數能預測結果嗎？',
    '所有預測斜率均為零',
    '至少一個預測斜率不為零',
    '複迴歸搭配 R²。先檢查共線性、殘差獨立性、常態性與等變異。',
  ],
];
type Choice = { target: string; need: string; ok: boolean };
const control = 'min-h-11 max-w-full rounded-lg border border-[#c9d4cc] bg-white px-2';
export function HypothesisLab({ choices, surveyId }: { choices: Choice[]; surveyId: string }) {
  const [design, setDesign] = useState(0);
  const [target, , h0, h1, method] = designs[design];
  const match = choices.find((c) => c.target === (target === 'correlation' ? 'scale' : target));
  const [d, setD] = useState('0.5'),
    [n, setN] = useState('30'),
    [goal, setGoal] = useState('0.8');
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState('');
  async function calculate() {
    setPending(true);
    try {
      const { data } = await api.get<{ power: number; minimum: number | null }>(
        `/surveys/${surveyId}/analytics/power`,
        { params: { d, n, goal } },
      );
      setResult(
        '每組 ' +
          n +
          ' 人的檢定力約為 ' +
          (100 * data.power).toFixed(1) +
          '%。' +
          (data.minimum
            ? '達標每組至少 ' + data.minimum + ' 人，共 ' + 2 * data.minimum + ' 人。'
            : '超過每組 100000 人的試算範圍。'),
      );
    } catch {
      setResult('試算失敗，請確認數值及連線後再試。');
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="mt-5 grid gap-4 border-t border-[#ded9ca] pt-5 text-sm leading-6 lg:grid-cols-2">
      <section className="min-w-0 space-y-2">
        <h3 className="font-semibold">研究假設助手</h3>
        <select
          aria-label="研究問題"
          className={control}
          value={design}
          onChange={(e) => setDesign(Number(e.target.value))}
        >
          {designs.map((item, i) => (
            <option key={item[0]} value={i}>
              {item[1]}
            </option>
          ))}
        </select>
        <p>
          <b>H₀</b>　{h0}。<br />
          <b>H₁</b>　{h1}。
        </p>
        <p>{method}</p>
        {match?.ok ? (
          <a className="inline-flex min-h-11 items-center font-medium underline" href={'#' + target}>
            選擇分析題目 ↗
          </a>
        ) : (
          <p className="text-[#82522c]">{match?.need}</p>
        )}
        <p className="text-xs text-slate-600">
          請先訂定研究假設再做檢定。多次比較須調整顯著水準，相關不代表因果。
        </p>
      </section>
      <form
        className="min-w-0 rounded-xl bg-[#e9efea] p-4"
        onChange={() => setResult('')}
        onSubmit={(e) => {
          e.preventDefault();
          void calculate();
        }}
      >
        <h3 className="font-semibold">檢定力與樣本數試算</h3>
        <p className="mt-1 text-xs leading-5">
          兩獨立樣本 t 檢定，等組、等變異、雙尾 α = .05。請依研究需要預先設定有意義的差異。
        </p>
        <fieldset disabled={pending} className="mt-3 grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3">
          <label>
            預期效果量 d
            <input
              className={control + ' w-full'}
              type="number"
              min=".05"
              max="3"
              step="any"
              required
              value={d}
              onChange={(e) => setD(e.target.value)}
            />
          </label>
          <label>
            每組人數
            <input
              className={control + ' w-full'}
              type="number"
              min="2"
              max="100000"
              required
              value={n}
              onChange={(e) => setN(e.target.value)}
            />
          </label>
          <label>
            目標檢定力
            <select className={control + ' w-full'} value={goal} onChange={(e) => setGoal(e.target.value)}>
              {[80, 90, 95].map((v) => (
                <option key={v} value={v / 100}>
                  {v}%
                </option>
              ))}
            </select>
          </label>
          <button
            className="min-h-11 self-end rounded-lg bg-[#285751] px-2 text-white disabled:opacity-60 sm:col-span-3"
            type="submit"
          >
            {pending ? '計算中…' : '試算檢定力'}
          </button>
        </fieldset>
        <p aria-live="polite" className="mt-2 font-medium tabular-nums">
          {result}
        </p>
      </form>
    </div>
  );
}
export function FactorPanel({ data }: { data: ScaleReliabilityResult }) {
  const f = data.factor;
  if (!f) return null;
  return (
    <details className="min-w-0 rounded-xl border border-[#dbdfd2] bg-[#fcfaf4] p-3 text-sm leading-6">
      <summary className="cursor-pointer py-2 font-medium">探索性因素分析 · KMO 與 Bartlett 檢定</summary>
      <p>依目前題組及反向設定，共 {data.completeResponseCount} 份完整樣本。</p>
      {f.bartlett && (
        <p>
          KMO = {f.kmo?.toFixed(3)}，Bartlett χ²({f.bartlett.df}) = {f.bartlett.chi2.toFixed(2)}，
          {f.bartlett.p < 0.001 ? 'p < .001' : 'p = ' + f.bartlett.p.toFixed(3)}
        </p>
      )}
      {f.warning && <p className="text-[#82522c]">{f.warning}</p>}
      {f.loadings && (
        <>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-right tabular-nums">
              <thead>
                <tr>
                  <th className="text-left">題目</th>
                  {f.explained?.map((v, i) => (
                    <th key={i} className="whitespace-nowrap px-2">
                      因素 {i + 1}
                      <br />
                      {(100 * v).toFixed(1)}%
                    </th>
                  ))}
                  <th>共同性</th>
                </tr>
              </thead>
              <tbody>
                {f.loadings.map((row, i) => (
                  <tr className="border-t" key={i}>
                    <td className="min-w-28 text-left">{data.items[i].title}</td>
                    {row.map((x, j) => (
                      <td key={j} className="px-2">
                        {x.toFixed(3)}
                      </td>
                    ))}
                    <td>{f.communalities?.[i].toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs leading-5">
            以特徵值大於 1 初估因素數，採主軸法、正交 Varimax
            旋轉。百分比為各因素解釋的總變異比例。題目視為連續量尺，結果需以獨立樣本再確認。
          </p>
        </>
      )}
    </details>
  );
}
