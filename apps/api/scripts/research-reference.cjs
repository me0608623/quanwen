// Generate deterministic synthetic observations only. No database or network.
const fs = require('node:fs');
const { planPower, analyzeFactors } = require('../src/analytics/research-math');
const { spssData } = require('../src/responses/spss');
const dir = process.argv[2];
const data = Array.from({ length: 120 }, (_, i) =>
  Array.from(
    { length: 6 },
    (_, j) => (j < 3 ? Math.sin(i * 0.27) : Math.cos(i * 0.67)) + 0.7 * Math.sin(i * (j + 1) * 1.31 + j),
  ),
);
const f = analyzeFactors(data, 6);
if (!f.loadings) throw Error(f.warning);
const { multipleLinearRegression } = require('../src/analytics/stats-math');
const { meanEstimate, proportionInterval } = require('../src/analytics/uncertainty');
const fit = multipleLinearRegression(
  data.map((r) => r.slice(0, 2)),
  data.map((r) => r[2]),
);
const intervals = [...meanEstimate(data.map((r) => r[0])).ci95, ...proportionInterval(20, 40)];
const power = [
  [30, 0.5, 0.8],
  [64, 0.5, 0.9],
  [5, 1, 0.95],
  [500, 0.1, 0.8],
].map(([n, d, g]) => {
  const r = planPower(n, d, g);
  return [n, d, g, r.power, r.minimum];
});
for (const [name, rows] of Object.entries({
  data,
  regression: [
    [
      fit.intercept,
      ...fit.coefficients.filter((x) => x.index !== null).map((x) => x.coefficient),
      fit.rSquared,
      fit.adjustedRSquared,
    ],
  ],
  diagnostics: fit.coefficients.map(c => [c.standardError, ...c.ci95, c.vif ?? 0]),
  intervals: [intervals],
  power,
  loadings: f.loadings,
  metrics: [[f.kmo, f.bartlett.chi2, f.bartlett.p, ...f.eigenvalues]],
})) {
  fs.writeFileSync(dir + '/' + name + '.csv', rows.map((r) => r.join(',')).join('\n') + '\n');
}
const labels = [
  { id: 'a', label: '北部' },
  { id: 'b', label: '南部' },
];
fs.writeFileSync(
  dir + '/test.sav',
  spssData(
    [
      { type: 'single_choice', title: '地區', statOptions: labels },
      { type: 'rating', title: '評價', config: { variant: 'nps' } },
      {
        type: 'matrix',
        title: '矩陣',
        config: { matrix: { rows: ['環境'], columns: ['好', '普通'], multiple: true } },
      },
      { type: 'text', title: '聯絡電話', config: { inputType: 'numeric' } },
    ],
    [1, 2, 3],
    (i) =>
      i === 3
        ? undefined
        : {
            selectedOptionIds: [i === 1 ? 'a' : 'b'],
            ratingValue: (i - 1) * 10,
            textAnswer: JSON.stringify({ 環境: { 好: true, 普通: i === 2 } }),
          },
  ),
);

// A skewed sample with missing outcomes in both strata. No random draws.
const { postStratify, reliabilityDetails } = require('../src/external/research-seven');
const codes = Array.from({ length: 120 }, (_, i) => [
  i < 90 ? 0 : 1,
  i % 17 === 0 ? -1 : (i % 6) + (i < 90 ? 0 : 4),
]);
const weighted = postStratify(
  {
    questions: [
      { kind: 'single', number: 1, options: [{}, {}] },
      { kind: 'scale', number: 2, options: Array.from({ length: 11 }, (_, i) => ({ label: String(i) })) },
    ],
  },
  codes.map((r) => r.map((v) => [v])),
  { question: 1, shares: [40, 60], outcome: 2 },
);
const scale = reliabilityDetails(
  [1, 2, 3],
  data.map((r) => r.slice(0, 3)),
  [],
);
for (const [name, rows] of Object.entries({
  strata: codes,
  adjusted: [[weighted.n, weighted.values[0].raw, weighted.values[0].weighted, weighted.effective]],
  reliability: [[scale.alpha, ...scale.items.map((x) => x.corrected), ...scale.items.map((x) => x.without)]],
})) {
  fs.writeFileSync(dir + '/' + name + '.csv', rows.map((r) => r.join(',')).join('\n') + '\n');
}
