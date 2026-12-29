import assert from 'node:assert/strict';

const opt = (a, b) => [
  { label: a, sortOrder: 0 },
  { label: b, sortOrder: 1 },
];
const matrix = (multiple) => ({
  matrix: { rows: ['環境', '服務'], columns: ['好', '普通'], ...(multiple && { multiple }) },
});

export const questions = [
  ['single_choice', '單選題', {}, opt('甲', '乙')],
  ['multiple_choice', '多選題', {}, opt('甲', '乙')],
  ['multiple_choice', '排行題', { variant: 'ranking' }, opt('甲', '乙')],
  [
    'single_choice',
    '圖片選擇題',
    { variant: 'image_choice', imageUrls: ['https://example.com/a.png', 'https://example.com/b.png'] },
    opt('甲', '乙'),
  ],
  ['single_choice', '下拉選單題', { renderAs: 'dropdown' }, opt('甲', '乙')],
  ['single_choice', '是非題', { variant: 'yes_no' }],
  ['text', '短答題', { inputType: 'short' }],
  ['text', '文字題', {}],
  ['text', '加密文字題', { encrypted: true }],
  ['text', '數字題', { inputType: 'numeric' }],
  ['text', '日期題', { inputType: 'date' }],
  ['text', '時間題', { inputType: 'time' }],
  ['rating', '評分題', { maxRating: 5 }],
  ['rating', '推薦題', { variant: 'nps', scaleStart: 0, maxRating: 10 }],
  ['rating', '滑桿題', { variant: 'slider', scaleStart: 0, maxRating: 60, step: 10 }],
  ['matrix', '矩陣題', matrix()],
  ['matrix', '多選矩陣題', matrix(true)],
].map(([type, title, config, options], i) => ({
  type,
  title,
  config,
  sortOrder: i,
  isRequired: true,
  ...(options && { options }),
}));

export const answerSet = (q) => {
  const pick = (i, ...n) => ({ questionId: q[i].id, selectedOptionIds: n.map((k) => q[i].options[k].id) });
  const text = (i, textAnswer) => ({ questionId: q[i].id, textAnswer });
  const rate = (i, ratingValue) => ({ questionId: q[i].id, ratingValue });
  return [
    pick(0, 0),
    pick(1, 0, 1),
    pick(2, 1, 0),
    pick(3, 0),
    pick(4, 0),
    { questionId: q[5].id, selectedOptionIds: ['yes'] },
    text(6, '我希望能自由選擇想要參加的問卷類別。'),
    text(7, '我在通勤時填問卷，最在意的是下車以後可以接續上次的進度。'),
    text(8, '合成加密標記：非真實資料'),
    text(9, '0'),
    text(10, '2026-01-01'),
    text(11, '00:00'),
    rate(12, 4),
    rate(13, 10),
    rate(14, 0),
    text(15, JSON.stringify({ 環境: '好', 服務: '普通' })),
    text(16, JSON.stringify({ 環境: { 好: true }, 服務: { 好: true, 普通: true } })),
  ];
};

export const assertKnown = (stats, q) => {
  assert.equal(stats.totalResponses, 1);
  const s = stats.questionStats.slice(0, 17);
  assert.ok(s.length === 17);
  s.forEach((x, i) => {
    assert.equal(x.questionId, q[i].id);
    assert.equal(x.totalAnswers, 1);
  });
  const count = (i, k) => (s[i].optionCounts.find((c) => c.optionId === q[i].options[k].id) ?? {}).count;
  assert.deepEqual([count(1, 0), count(1, 1)], [1, 1]);
  assert.deepEqual([count(2, 1), count(2, 0) ?? 0], [1, 0]);
  assert.equal(s[12].averageRating, 4);
  assert.equal(s[13].npsScore, 100);
  assert.equal(s[14].averageRating, 0);
};
