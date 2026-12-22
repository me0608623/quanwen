import { z } from 'zod';
import { analyzeFactors, planPower } from '../analytics/research-math';
import { multipleLinearRegression, displayProbability } from '../analytics/stats-math';
import { meanEstimate, proportionInterval } from '../analytics/uncertainty';
import type { Cells, StudyReport } from './samples';
import type { StudyInput } from './study';

const routes = {
  explore: '先看各題分布、缺漏與信賴區間，再設定目標比例檢查樣本偏差。',
  compare: '以單選題分組。結果是評分時比較平均數，結果是單選時檢查比例與卡方檢定。',
  predict: '以結果量尺題為應變數，勾選其他評分作預測因子。需另留新樣本驗證。',
  scale: '選用同概念且同方向的量尺，先檢查缺漏與信度，再檢視探索性因素負荷。',
  segment: '依完整的量尺作答分群，用各群評分差異設計下一輪訪談。',
};
export const researchOptions = {
  purpose: z.enum(['explore', 'compare', 'predict', 'scale', 'segment']).optional(),
  effect: z.number().min(0.1).max(2).optional(),
  power: z.number().min(0.6).max(0.99).optional(),
  groups: z.union([z.literal(2), z.literal(3)]).optional(),
};
const f = (n: number) => Number(n.toFixed(3));
const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
type Q = StudyReport['questions'][number];
function diagnose(q: Q, total: number) {
  const notes: string[] = [],
    n = q.answered - q.unclassified;
  if (/當然|難道|一定會|顯然|大家都|應該都|也認為|不覺得|毫無疑問/.test(q.title))
    notes.push('可能暗示答案，建議改用中性問句');
  if (/以及|而且|同時|並且|又.{1,12}又|與.{1,12}(?:滿意|評價)/.test(q.title))
    notes.push('可能同時詢問兩件事，請檢查是否要拆題');
  if (total && q.missing / total >= 0.2) notes.push('未填達兩成，先核對跳題顯示條件');
  if (q.unclassified) notes.push('含未分類答案，請檢查選項映射');
  if (q.kind === 'scale' && n >= 5) {
    if (q.options.some((o) => o.count === n)) notes.push('無變異，無法估計相關');
    else if (q.options[0].count >= 0.8 * n || q.options[q.options.length - 1].count >= 0.8 * n)
      notes.push('至少八成集中於量尺端點，請檢查尺度');
  }
  const values =
    q.kind === 'scale' ? q.options.flatMap((o) => Array<number>(o.count).fill(Number(o.label))) : [];
  const ci = meanEstimate(values)?.ci95;
  if (ci && (ci[0] < Number(q.options[0].label) || ci[1] > Number(q.options[q.options.length - 1].label)))
    notes.push('平均數 t 區間超出量尺範圍，估計不穩定，請增加樣本。區間端點不代表可選分數');
  const lead = q.options.reduce<Q['options'][number] | undefined>(
    (a, b) => (!a || a.count < b.count ? b : a),
    undefined,
  );
  const index = lead ? q.options.indexOf(lead) + 1 : null;
  const bounds = lead && lead.count ? proportionInterval(lead.count, q.answered) : null;
  const interval =
    q.kind === 'scale'
      ? ci
        ? '平均 ' + q.average + ' 分，95% CI [' + ci.map(f).join(', ') + ']'
        : (q.average === null ? '' : '平均 ' + q.average + ' 分，') + '無法估計平均數區間'
      : bounds && lead
        ? '選項 ' +
          index +
          '（' +
          lead.percent +
          '%），Wilson 95% CI [' +
          bounds.map((v) => f(v * 100) + '%').join(', ') +
          ']'
        : '沒有可估計的選項比例';
  return {
    number: q.number,
    notes,
    interval,
    summary: 'Q' + q.number + ' · 已答 ' + q.answered + ' 份，未填 ' + q.missing + ' 份。' + interval,
  };
}

// Fixed seeds selected by distance from the centroid and the nearest existing seed.
// These clusters are descriptive only. Do not return individual assignments.
export function segments(rows: number[][], ids: number[], k: number) {
  if (ids.length < 2 || rows.length < Math.max(30, k * 10)) return ['需至少 2 道量尺題及 30 份完整作答。'];
  const means = ids.map((_, i) => mean(rows.map((r) => r[i])));
  const sd = means.map((m, i) => Math.sqrt(mean(rows.map((r) => (r[i] - m) ** 2))));
  if (sd.some((s) => s < 1e-8)) return ['部分量尺沒有變異，請取消勾選後重試。'];
  const data = rows.map((r) => r.map((v, i) => (v - means[i]) / sd[i]));
  const distance = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + (v - b[i]) ** 2, 0);
  let centers: number[][] = [];
  const zero = ids.map(() => 0);
  for (let i = 0; i < k; i++) {
    let best = -1,
      idx = 0;
    data.forEach((a, j) => {
      const score = i ? Math.min(...centers.map((c) => distance(a, c))) : distance(a, zero);
      if (score > best) {
        best = score;
        idx = j;
      }
    });
    if (best < 1e-9) return ['作答組合不足，無法分成所選群數。'];
    centers.push(data[idx]);
  }
  for (let i = 0; i < 60; i++) {
    const batches = centers.map(() => [] as number[]);
    data.forEach((a, j) => {
      const d = centers.map((c) => distance(a, c));
      batches[d.indexOf(Math.min(...d))].push(j);
    });
    if (batches.some((b) => !b.length)) break;
    const next = batches.map((b) => ids.map((_, j) => mean(b.map((t) => data[t][j]))));
    if (next.every((c, j) => distance(c, centers[j]) < 1e-12)) {
      if (batches.some((b) => b.length < 5)) return ['有群組少於 5 份，已隱藏全部分群結果。'];
      return [
        '標準化 K-means · 完整樣本 ' + rows.length + ' 份。群組為探索結果，請用獨立資料驗證。',
        ...batches.map((b, g) => {
          const key = next[g].reduce((idx, x, j) => (Math.abs(x) > Math.abs(next[g][idx]) ? j : idx), 0);
          const direction = next[g][key] >= 0 ? '偏高' : '偏低';
          return (
            '第 ' +
            (g + 1) +
            ' 群 · ' +
            b.length +
            ' 份，Q' +
            ids[key] +
            ' 相對整體' +
            direction +
            '。各題平均 ' +
            ids.map((id, j) => 'Q' + id + ' = ' + f(mean(b.map((t) => rows[t][j])))).join('、') +
            '。建議訪談 Q' +
            ids[key] +
            ' 的評分原因。'
          );
        }),
      ];
    }
    centers = next;
  }
  return ['分群未穩定，請改選題目或群數。'];
}
export function evidence(stats: StudyReport, rows: Cells[], input: StudyInput) {
  const purpose = input.purpose ?? 'explore',
    effect = input.effect ?? 0.5,
    target = input.power ?? 0.8;
  const n = Math.floor(rows.length / 2),
    plan = planPower(Math.max(2, n), effect, target);
  const power =
    '兩獨立等大組、雙尾 0.05，預期 Cohen’s d = ' +
    effect +
    '、目標檢定力 ' +
    f(target * 100) +
    '%，每組至少 ' +
    plan.minimum +
    ' 份。' +
    (n >= 2 ? '若各組 ' + n + ' 份，預估檢定力 ' + f(plan.power * 100) + '%。' : '') +
    '僅供規劃，不代表本次檢定力。';
  const numeric = stats.questions.filter((q) => q.kind === 'scale');
  const chosen = input.scales?.length
    ? numeric.filter((q) => input.scales!.includes(q.number))
    : numeric.slice(0, 9);
  const ids = chosen.map((q) => q.number);
  const complete = (questions: Q[]) =>
    rows.flatMap((r) => {
      const indexes = questions.map((q) => r[q.number - 1]?.[0]);
      if (indexes.some((v) => v == null || v < 0)) return [];
      return [indexes.map((j, i) => Number(questions[i].options[j].label))];
    });
  const data = complete(chosen);
  const outcome = input.y ? numeric.find((q) => q.number === input.y) : chosen[chosen.length - 1];
  const predictors = chosen.filter((q) => q !== outcome);
  const model: string[] = [];
  if (!outcome || predictors.length < 2 || predictors.length > 8)
    model.push('請選一題量尺作結果，另選 2 至 8 道量尺作預測題。');
  else {
    const cases = complete([...predictors, outcome]);
    const min = Math.max(30, predictors.length * 10);
    if (cases.length < min) model.push('多元迴歸需 ' + min + ' 份完整作答，目前有 ' + cases.length + ' 份。');
    else {
      const result = multipleLinearRegression(
        cases.map((r) => r.slice(0, -1)),
        cases.map((r) => r[r.length - 1]),
      );
      if (!result) model.push('變數共線或結果無變異，無法估計多元迴歸。');
      else
        model.push(
          '多元線性迴歸 · Q' +
            outcome.number +
            '，N = ' +
            result.n +
            '，R² = ' +
            result.rSquared +
            '，調整後 R² = ' +
            result.adjustedRSquared +
            '。關聯不等於因果。',
          ...result.coefficients.map(
            (c) =>
              (c.index === null ? '截距' : 'Q' + predictors[c.index].number) +
              ' · B = ' +
              c.coefficient +
              (c.p === null ? '，無法估計 p 值' : '，' + displayProbability(c.p)),
          ),
        );
    }
  }
  const factors: string[] = [];
  if (ids.length < 3) factors.push('請選至少 3 道同一構念的量尺題。');
  else if (data.length < Math.max(50, 5 * ids.length))
    factors.push(
      '因素分析需至少 ' + Math.max(50, 5 * ids.length) + ' 份完整作答，目前有 ' + data.length + ' 份。',
    );
  else {
    const result = analyzeFactors(data, ids.length);
    if (result.warning) factors.push(result.warning);
    if (result.kmo != null)
      factors.push(
        'N = ' +
          data.length +
          '，KMO = ' +
          f(result.kmo) +
          (result.bartlett ? '，Bartlett ' + displayProbability(result.bartlett.p) : ''),
      );
    if (result.loadings)
      factors.push(
        '探索性因素負荷 · 依因素順序列示',
        ...result.loadings.map((r, i) => 'Q' + ids[i] + ' · ' + r.map(f).join(' / ')),
      );
  }
  const profiles = segments(data, ids, input.groups ?? 2);
  const quality = stats.questions.map((q) => diagnose(q, stats.total));
  const cautions = quality
    .filter((q) => q.notes.length)
    .map((q) => 'Q' + q.number + ' · ' + q.notes.join('。'));
  const groups = {
    predict: model,
    segment: profiles,
    scale: factors,
    compare: ['依下方兩題交叉結果，先確認各組分母和檢定適用條件。'],
    explore: ['先檢查 ' + cautions.length + ' 道待確認題目，未填可能包含條件跳題。'],
  };
  return {
    purpose,
    route: routes[purpose],
    power,
    ids,
    quality,
    cautions,
    model,
    profiles,
    factors,
    focus: groups[purpose],
  };
}
export function detailLines(e: ReturnType<typeof evidence>, academic: boolean) {
  return [
    e.route,
    e.power,
    '題目檢查與區間估計',
    ...e.cautions,
    '平均數採 t 區間，比例列最多人選的選項（並列取首項），分母為已答數。',
    ...e.quality.map((q) => q.summary),
    ...(academic ? ['多元迴歸', ...e.model, '探索性因素分析', ...e.factors] : []),
    '分群與後續行動',
    ...e.profiles,
    ...(!academic && ['predict', 'scale'].includes(e.purpose) ? e.focus : []),
  ];
}
