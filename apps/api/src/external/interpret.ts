import type { Study } from './study';
import { displayProbability } from '../analytics/stats-math';
export type VerifiedAdvice = {
  model: string;
  reason?: string;
  items: { number: number; title: string; evidence: string; action: string }[];
};
export function interpret(data: Study['data']) {
  const { cross: c, total, balance: b, questions } = data;
  const x = c ? questions[c.x - 1] : null,
    y = c ? questions[c.y - 1] : null;
  const test = c?.chi ?? c?.welch ?? c?.anova;
  const p = test?.p ?? c?.p ?? null;
  const method = !c
    ? '逐題描述'
    : c.multi
      ? '複選交叉次數'
      : x?.kind === 'single' && y?.kind === 'single'
        ? '卡方獨立性檢定'
        : x?.kind === 'scale' && y?.kind === 'scale'
          ? 'Pearson 相關與簡單線性迴歸'
          : x?.kind === 'scale'
            ? '交換兩軸，以類別分組、量尺為結果'
            : c.totals.filter(Boolean).length > 2
              ? '單因子變異數分析'
              : 'Welch 兩樣本 t 檢定';
  const effect = c?.chi
    ? 'Cramér’s V = ' + c.chi.v
    : c?.welch
      ? 'Cohen’s d = ' + c.welch.cohensD
      : c?.anova
        ? 'eta-squared = ' + c.anova.etaSquared
        : c?.r != null
          ? 'Pearson r = ' + c.r
          : '';
  const decision =
    p === null
      ? '只做描述，不判定顯著性。'
      : `${displayProbability(p)}，在 0.05 水準${p < 0.05 ? '達統計顯著' : '未達統計顯著'}。${effect}。`;
  const academic = c
    ? `以 Q${c.x} 和 Q${c.y} 皆有可用答案的 ${c.n} 份回覆進行分析，排除 ${total - c.n} 份。建議方法為「${method}」。${decision}`
    : `本次有 ${total} 份回覆，尚無兩題可進行聯合分析。`;
  let business = '先收集更多可比較資料，現階段請參考各題分布。';
  if (c && p !== null) {
    if (c.n < 30) business = '交叉樣本少於 30 份，先補足各組樣本，再安排小規模測試。';
    else if (p >= 0.05)
      business = '目前資料不足以支持差異或關聯。先確認可接受的最小效果與樣本量，暫不調整預算。';
    else if (c.welch || c.anova) {
      const scores = c.means
        .flatMap((v, i) => (v === null ? [] : [{ v, label: x!.options[i].label }]))
        .sort((a, b) => b.v - a.v);
      business = `「${scores[0].label}」組平均 ${scores[0].v} 分，可先訪談了解原因。${c.anova ? '整體檢定未指出哪兩組有差異，請先做事後比較。' : '建議以小規模對照測試驗證。'}`;
    } else if (c.chi)
      business = '可按分組偏好設計小規模測試。先比較各組選擇比例與實務差距，再決定是否調整方案。';
    else business = '兩項評分呈現線性關聯。請用另一批資料檢驗預測準確度，避免直接當作因果關係。';
  }
  const warnings = ['檢定假設作答獨立，未校正多重比較。結果限本批回覆，無法單憑顯著性推論因果。'];
  if (c) warnings.push(...c.checks);
  if (data.weighting) warnings.push('樣本加權僅用於指定結果題。下列檢定與 AI 逐題洞察均依原始樣本計算。');
  if (data.scope === 'all') warnings.push('來源編號可能對應同一填答者，請先檢查重複樣本。');
  if (data.changed) warnings.push('題目結構已變更，報告只涵蓋先前可對應的題目。');
  if (c?.chi?.sparse) warnings.push('至少一格預期次數小於 5，不採用卡方近似 p 值。');
  if (c && total && c.n / total < 0.8)
    warnings.push('兩題可用樣本低於八成，請檢查跳題及缺漏造成的選擇偏差。');
  const bias = !b
    ? '沒有可比較的單選題。'
    : b.largest === null
      ? '缺少可比較的有效答案。'
      : b.baseline === '全部來源' && data.scope === 'all'
        ? '請設定目標比例或改選媒合與有效樣本來比較組成。'
        : `Q${b.question} 可分類 ${b.n} 份，與${b.baseline}的最大差距為 ${b.largest} 個百分點。`;
  return { method, academic, business, decision, effect, bias, warnings };
}
