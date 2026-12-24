// Isolated in-memory acceptance only. No real credentials, participants or files.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const apiRequire = createRequire(new URL('../apps/api/package.json', import.meta.url));
const sharp = apiRequire('sharp'),
  xlsx = apiRequire('xlsx');
const root = 'http://127.0.0.63:3461/api/v1/';
async function request(path, token, data, statuses = [200, 201]) {
  const res = await fetch(root + path, {
    method: data ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!statuses.includes(res.status))
    throw Error(path + ' ' + res.status + ' ' + (await res.text()).slice(0, 250));
  if (!res.ok) return;
  if (path.includes('.xlsx')) return xlsx.read(Buffer.from(await res.arrayBuffer()));
  if (path.endsWith('.csv')) return res.text();
  return res.json();
}
const enter = async (role) => (await request('beta/access', null, { code: 'local-test-only-' + role })).token;
const publisher = await enter('surveyor-05');
const respondent = await enter('respondent-05');
const another = await enter('surveyor-06');
const opts = (labels) => labels.map((label, sortOrder) => ({ label, sortOrder }));
const items = ['外觀', '價格'];
const fields = [
  ['single_choice', '地區', { variant: 'cascade' }, ['臺北市 > 大安區', '新北市 > 板橋區']],
  [
    'multiple_choice',
    '設計',
    { variant: 'image_multi', imageUrls: ['https://example.com/1.png', 'https://example.com/2.png'] },
    items,
  ],
  ['multiple_choice', '再選', { variant: 'carry', sourceIndex: 1 }, items],
  [
    'rating',
    '風格',
    { variant: 'semantic', scaleStart: 1, maxRating: 7, minLabel: '傳統', maxLabel: '創新' },
  ],
  [
    'text',
    '分配',
    {
      variant: 'allocation',
      items,
      total: 100,
      skipLogic: [{ metric: 1, ratingOperator: 'eq', threshold: 0, skipToQuestionIndex: 6 }],
    },
  ],
  ['text', '價格門檻', { variant: 'price' }],
  [
    'text',
    '設計圖片',
    { variant: 'attachment', omitFromDraft: true, skipLogic: [{ hasFile: true, skipToEnd: true }] },
  ],
  ['text', '沒有附件才填', {}],
];
const questions = fields.map(([type, title, config, labels], sortOrder) => ({
  type,
  title,
  sortOrder,
  isRequired: true,
  config,
  options: labels ? opts(labels) : undefined,
}));
const survey = await request('surveys', publisher, {
  title: '題型整合測試・市集調查',
  type: 'standard',
  targetCount: 10,
  rewardPoints: 20,
  aiReviewEnabled: false,
  questions,
});
const path = 'surveys/' + survey.id,
  task = 'tasks/' + survey.id;
await request(path + '/publish', publisher, { editorRevision: survey.updatedAt });
const image =
  'data:image/jpeg;base64,' +
  (
    await sharp({ create: { width: 64, height: 64, channels: 3, background: '#595' } })
      .jpeg()
      .toBuffer()
  ).toString('base64');
async function submit(token, skip) {
  const { questions: q, startToken } = await request(task, token);
  const answers = q
    .slice(0, 7)
    .map(({ id }, i) => ({
      questionId: id,
      ...[
        { selectedOptionIds: [q[0].options[0].id] },
        { selectedOptionIds: [q[1].options[0].id] },
        { selectedOptionIds: [q[2].options[0].id] },
        { ratingValue: 6 },
        { textAnswer: skip ? '[100,0]' : '[30,70]' },
        { textAnswer: '[10,20,30,40]' },
        { textAnswer: image },
      ][i],
    }));
  const send = (values, statuses) =>
    request(task + '/submit', token, { answers: values, startToken }, statuses);
  if (!skip) {
    for (const [index, patch] of [
      [2, { selectedOptionIds: [q[2].options[1].id] }],
      [4, { textAnswer: '[20,20]' }],
      [5, { textAnswer: '[90,10,20,30]' }],
      [6, { textAnswer: 'not an image' }],
    ]) {
      await send(
        answers.map((a, i) => (i === index ? { ...a, ...patch } : a)),
        [400],
      );
    }
  } else {
    await send(answers, [400]);
    answers.splice(5, 1);
  }
  await send(answers);
  await send(answers, [400, 409, 403]);
}
await submit(respondent, false);
await submit(await enter('respondent-06'), true);
const stats = await request(path + '/stats', publisher);
const q = stats.questionStats;
assert.equal(stats.totalResponses, 2);
assert.equal(q[0].optionCounts[0].count, 2);
assert.equal(q[2].optionCounts[1].count, 0);
assert.equal(q[3].averageRating, 6);
assert.equal(q[4].metrics[1].mean, 35);
assert.equal(q[5].metrics[2].median, 30);
assert.equal(q[5].skippedCount, 1);
assert.equal(q[6].totalAnswers, 2);
assert.equal(q[7].skippedCount, 2);
const files = path + '/attachments?questionId=' + q[6].questionId;
await request(files, another, null, [404, 403]);
await request(files, respondent, null, [403]);
const { images } = await request(files, publisher);
assert.equal(images.length, 2);
assert.ok(images.every((img) => img.startsWith('data:image/webp;base64,')));
const csv = await request(path + '/export.stream.csv', publisher);
assert.match(csv, /外觀：30；價格：70/);
assert.match(csv, /太貴，不會購買：40/);
assert.match(csv, /已上傳圖片/);
const json = JSON.stringify(await request(path + '/export.responses.json', publisher));
assert.doesNotMatch(csv + json + JSON.stringify(stats), /data:image|v1:[a-zA-Z0-9+/]{12,}/);
const book = await request(path + '/export.stats.xlsx', publisher);
const data = xlsx.utils.sheet_to_json(book.Sheets.Data, { header: 1 });
assert.equal(data.length, 3);
assert.ok(data.every((row) => row.length === data[0].length));
assert.ok(data.some((row) => row.includes(70) && row.includes(40)));
console.log(
  'PASS seven field types, conditional skips, attachment isolation, deduplication, known statistics and CSV/JSON/XLSX',
);
