import { BadRequestException } from '@nestjs/common';
import { calculateCronbachAlpha, calculatePearsonCorrelation } from '../analytics/analytics.service';
import type { Cells, StudyReport } from './samples';
import type { StudyInput } from './study';

type Q = StudyReport['questions'][number];
const round = (x: number) => +x.toFixed(3);
const sum = (v: number[]) => v.reduce((s, x) => s + x, 0);
const mean = (v: number[]) => sum(v) / v.length;
const variance = (v: number[]) => {
  const m = mean(v);
  return sum(v.map((x) => (x - m) ** 2)) / (v.length - 1);
};

// Direct post-stratification on the complete cases of one specific outcome.
// Keep survey counts, confidence intervals, tests and reward eligibility unchanged.
export function postStratify(stats: StudyReport, rows: Cells[], target: StudyInput['benchmark']) {
  if (!target?.outcome) return null;
  const group = stats.questions[target.question - 1],
    outcome = stats.questions[target.outcome - 1];
  if (
    group?.kind !== 'single' ||
    !outcome?.options.length ||
    outcome === group ||
    outcome.kind === 'presence' ||
    group.options.length !== target.shares.length
  )
    throw new BadRequestException('請選擇不同的分層單選題與結果題。');
  const scale = outcome.kind === 'scale';
  const labels = scale ? ['平均分數'] : outcome.options.map((o) => o.label);
  const strata = target.shares.map((share) => ({
    n: 0,
    share: share / sum(target.shares),
    values: labels.map(() => 0),
  }));
  for (const row of rows) {
    const stratum = strata[row[group.number - 1]?.[0]],
      v = row[outcome.number - 1];
    if (!stratum || !v?.length || v[0] < 0) continue;
    stratum.n++;
    if (scale) stratum.values[0] += Number(outcome.options[v[0]].label);
    else for (const option of v) stratum.values[option] += 100;
  }
  const n = sum(strata.map((s) => s.n));
  const header = {
    group: group.number,
    outcome: outcome.number,
    n,
    excluded: rows.length - n,
    unit: scale ? '分' : '%',
  };
  const required = strata.filter((s) => s.share > 0);
  const missing = required.filter((s) => !s.n).length;
  if (missing)
    return {
      ...header,
      effective: null,
      range: null,
      values: [],
      notes: ['有 ' + missing + ' 個目標比例大於零的分組缺少有效作答，請補樣後再加權。'],
    };
  const effective = 1 / sum(required.map((s) => s.share ** 2 / s.n));
  const weights = strata.filter((s) => s.n).map((s) => (n * s.share) / s.n);
  const range = [round(Math.min(...weights)), round(Math.max(...weights))];
  const notes = ['只調整本題的描述統計，兩欄使用相同的完整樣本。信賴區間、檢定及原始資料維持未加權。'];
  if (required.some((s) => s.n < 5)) notes.push('有分組不足 5 份，估計容易受單筆答案影響。');
  if (effective < n * 0.7 || Math.max(...weights) > 4)
    notes.push('權重差異較大，建議優先補足代表不足的組別。');
  if (outcome.kind === 'multi') notes.push('同一人可以勾選多項，比例加總可能超過 100%。');
  return {
    ...header,
    effective: round(effective),
    range,
    notes,
    values: labels.map((label, i) => ({
      label,
      raw: round(sum(strata.map((s) => s.values[i])) / n),
      weighted: round(sum(required.map((s) => (s.share * s.values[i]) / s.n))),
    })),
  };
}

export function weightReadout(w: ReturnType<typeof postStratify>) {
  if (!w) return [];
  const lines = [
    '依 Q' + w.group + ' 目標比例加權 · Q' + w.outcome + ' 有效 ' + w.n + ' 份，排除 ' + w.excluded + ' 份。',
  ];
  if (w.range) lines.push('Kish 有效樣本數 ' + w.effective + '，權重範圍 ' + w.range.join(' 至 ') + '。');
  return [
    ...lines,
    ...w.values.map((o) => o.label + ' · 原始 ' + o.raw + w.unit + '，加權 ' + o.weighted + w.unit),
    ...w.notes,
  ];
}

export function reliabilityDetails(ids: number[], data: number[][], reverse: number[]) {
  const total = data.map(sum);
  return {
    ids,
    n: data.length,
    alpha: calculateCronbachAlpha(data),
    reverse,
    items:
      ids.length < 2
        ? []
        : ids.map((number, i) => {
            const column = data.map((r) => r[i]);
            const remaining = data.map((r) => r.filter((_, j) => j !== i));
            return {
              number,
              corrected: calculatePearsonCorrelation(
                column,
                total.map((v, j) => v - column[j]),
              ),
              without: calculateCronbachAlpha(remaining),
            };
          }),
  };
}

// Data checks do not certify independence, sampling design or residual normality.
export function diagnostics(x: Q, y: Q, groups: number[][], points: number[][]) {
  const checks: string[] = [];
  if (x.kind === 'single' && y.kind === 'scale') {
    const nonempty = groups.filter((g) => g.length);
    if (nonempty.length < 2 || nonempty.some((g) => g.length < 2))
      return ['至少需要兩組，且每組至少兩份有效評分。'];
    const vars = nonempty.map(variance);
    checks.push(
      '組別有效份數介於 ' +
        Math.min(...nonempty.map((g) => g.length)) +
        ' 至 ' +
        Math.max(...nonempty.map((g) => g.length)) +
        '。',
    );
    if (Math.min(...vars) === 0) checks.push('至少一組的分數完全相同，請確認量尺與樣本分布。');
    else {
      const ratio = Math.max(...vars) / Math.min(...vars);
      checks.push(
        '最大與最小組內變異數比為 ' +
          round(ratio) +
          '。' +
          (nonempty.length === 2
            ? '兩組比較採 Welch 方法，允許變異數不同。'
            : ratio > 4
              ? '變異差距超過四倍，解讀傳統 ANOVA 時須謹慎。'
              : '此比值僅供檢查，無法證明變異數相等。'),
      );
    }
  } else if (x.kind === 'scale' && y.kind === 'scale') {
    if (points.length < 3) return ['配對樣本不足，無法估計線性關聯。'];
    const xs = points.map((r) => r[0]),
      ys = points.map((r) => r[1]);
    const mx = mean(xs),
      my = mean(ys),
      xx = sum(xs.map((v) => (v - mx) ** 2));
    if (!xx || !variance(ys)) return ['其中一題無變異，無法估計相關。'];
    const slope = sum(points.map(([a, b]) => (a - mx) * (b - my))) / xx;
    const residuals = points.map(([a, b]) => b - my - slope * (a - mx));
    const rmse = Math.sqrt(sum(residuals.map((r) => r * r)) / (points.length - 2));
    if (rmse < 1e-10) checks.push('兩題完全線性相關，請檢查題目是否重複或有換算關係。');
    else {
      const unusual = residuals.filter((v) => Math.abs(v) > 3 * rmse).length;
      checks.push(
        '簡單迴歸殘差標準誤 ' +
          round(rmse) +
          '，有 ' +
          unusual +
          ' 份絕對殘差超過其三倍。保留所有有效樣本，請另檢查線性與等變異假設。',
      );
    }
  } else if (x.kind === 'multi' || y.kind === 'multi') checks.push('同一人可能落入多格，僅報告複選次數。');
  return checks;
}
