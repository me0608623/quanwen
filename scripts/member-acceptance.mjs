import assert from 'node:assert/strict';
const root = 'http://127.0.0.63:3461/api/v1/';
async function call(path, token, data, status, agent) {
  const res = await fetch(root + path, {
    signal: AbortSignal.timeout(30000),
    method: data ? 'POST' : 'GET',
    headers: {
      'content-type': 'application/json',
      ...(agent ? { 'user-agent': agent } : {}),
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    body: data && JSON.stringify(data),
  });
  const result = await res.json();
  if (!(status ? status.includes(res.status) : res.ok))
    throw Error(path + ' ' + res.status + ' ' + JSON.stringify(result.message));
  return result;
}
// Loopback PGlite only. No production credentials or persistent writes.
assert.ok(process.env.QW_MAIL_TEST_DIR);
const fs = await import('node:fs/promises');
const inbox = process.env.QW_MAIL_TEST_DIR + '/';
async function read(kind, email) {
  for (let i = 0; i < 120; i++) {
    const codes = await fs.readFile(inbox + email + '.' + kind, 'utf8').catch(() => '');
    if (codes) {
      assert.ok(/^[a-f0-9]{64}\n$/.test(codes), 'expected exactly one message');
      return codes.trim();
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  throw Error('No captured ' + kind);
}

async function confirmEmail(email, password) {
  const code = await read('verify-email', email);
  await call('members/verify', null, { code, password });
}
const stamp = crypto.randomUUID();
const account = { role: 'surveyor', email: stamp + '@example.com', password: crypto.randomUUID() };
const register = { ...account, consent: true };
const create = (data) => call('members/register', null, data);
await call('beta/access', null, { guest: 'respondent' }, [401, 403]);
await call('auth/register', null, register, [401, 403]);
await call('members/register', null, { ...register, role: 'admin' }, [400]);
await call('members/register', null, { ...register, credit: 10 }, [400]);
await call('members/register', null, { ...register, consent: false }, [400]);
await call('members/register', null, { ...register, password: '短密碼' }, [400]);
await call('members/register', null, { ...register, password: '密'.repeat(25) }, [400]);
await call('members/register', null, { ...register, email: 'user@closed.invalid' }, [400]);
const publisher = await create(register);
await call('members/register', null, { ...register, email: account.email.toUpperCase() }, [409]);
await call('members/login', null, { ...account, password: crypto.randomUUID() }, [401]);
const owner = await call('members/login', null, account, undefined, 'Example Android Chrome/99 private-marker');
assert.equal(owner.id, publisher.id);
assert.equal((await call('auth/me', owner.token)).id, owner.id);
assert.equal((await call('wallet', owner.token)).cashBalance, 0);
await call('beta/overview', owner.token, null, [403]);
await call('members/switch', owner.token, { role: 'admin' }, [400]);
await call('wallet/deposit', owner.token, { amount: 10 }, [403]);
console.log('PASS enrollment, sign-in, 0 balance, legacy and privileged routes blocked');
const data = {
  title: '會員流程調查',
  type: 'standard',
  rewardPoints: 0,
  targetCount: 10,
  aiReviewEnabled: false,
  questions: [{ type: 'text', title: '哪個操作最容易理解？', isRequired: true }],
};
await call('surveys', owner.token, { ...data, rewardPoints: 30 }, [403]);
const draft = await call('surveys', owner.token, data);
const path = 'surveys/' + draft.id;
await call(path + '/publish', owner.token, { editorRevision: draft.updatedAt }, [403]);
await confirmEmail(account.email, account.password);
await call(path + '/publish', owner.token, { editorRevision: draft.updatedAt });
const security = (user, action, payload = {}, status) =>
  call('members/security', user.token, { id: user.id, action, ...payload }, status);
await security(owner, 'deactivate', { password: account.password }, [409]);
const records = await call('members/account', owner.token);
assert.equal(records.sessions.filter((s) => s.active).length, 2);
assert.equal(records.sessions[0].device, 'Chrome · Android');
assert.equal(records.sessions[0].warning, true);
assert.ok(!JSON.stringify(records).includes('private-marker'));
await security(owner, 'ack', { target: records.sessions[0].id });
assert.equal((await call('members/account', owner.token)).sessions[0].warning, false);
const target = records.sessions.find((s) => !s.current).id;
await security(owner, 'revoke', { target });
await call('members/session', publisher.token, null, [401]);
await call('members/session', owner.token);
const task = 'tasks/' + draft.id;
const switchTo = (user, role) => call('members/switch', user.token, { role });
const switched = await switchTo(owner, 'respondent');
await call('members/session', owner.token, null, [401]);
await call(task, switched.token, null, [403, 404]);
await call(task + '/submit', switched.token, { answers: [] }, [400, 403, 404]);
const other = await create({ ...register, email: 'second-' + account.email });
assert.equal((await call('surveys', other.token)).length, 0);
await call(path, other.token, null, [403, 404]);
const reader = await switchTo(other, 'respondent');
assert.equal((await call('wallet', reader.token)).cashBalance, 0);
await call('tasks', reader.token);
const form = await call(task, reader.token);
const dto = {
  startToken: form.startToken,
  answers: [{ questionId: form.questions[0].id, textAnswer: '登入後可以清楚看見填答歷程，導覽相當明確。' }],
};
await call(task + '/submit', reader.token, dto, [403]);
await confirmEmail('second-' + account.email, account.password);
const scope = form.recoveryId,
  revision = crypto.randomUUID();
const snapshot = {
  startedAt: new Date().toISOString(),
  answers: { [form.questions[0].id]: dto.answers[0].textAnswer },
};
const save = { scope, revision, op: 'save', base: null, snapshot };
await call(task + '/draft', reader.token, save);
const device = await call('members/login', null, {
  ...account,
  email: 'second-' + account.email,
  role: 'respondent',
});
assert.equal((await call(task + '/draft', device.token, save)).revision, revision);
assert.deepEqual((await call(task + '/draft', device.token, { scope, op: 'read' })).snapshot, snapshot);
await call(task + '/draft', reader.token, { ...save, revision: crypto.randomUUID() }, [412]);
await call(task + '/submit', reader.token, dto, [412]);
dto.draft = { scope, revision };
const race = await Promise.all(
  [reader, device].map(
    async (user) =>
      (
        await fetch(root + task + '/submit', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + user.token },
          body: JSON.stringify(dto),
          signal: AbortSignal.timeout(30000),
        })
      ).status,
  ),
);
assert.equal(race.filter((x) => x >= 200 && x < 300).length, 1);
assert.ok(race.some((x) => [400, 403, 409, 412].includes(x)));
assert.equal((await call(task + '/draft', device.token, { scope, op: 'read' })).submitted, true);
await call(task + '/receipt', reader.token);
await call('members/logout', device.token, {});
await call('members/session', device.token, null, [401]);
await call(task + '/submit', reader.token, dto, [400, 409, 403]);
const back = await switchTo(switched, 'surveyor');
await call('members/session', owner.token, null, [401]);
assert.equal((await call(path + '/stats', back.token)).totalResponses, 1);
const samples = [];
for (let i = 0; i < 25; i++) {
  const t = performance.now();
  await call('members/session', reader.token);
  samples.push(performance.now() - t);
}
const p95 = samples.sort((a, b) => a - b)[23];
console.log('loopback warm session read p95 ms', Math.ceil(p95));
assert.ok(p95 < 800);
await call(path + '/close', back.token, {});
console.log(
  'PASS publish, role rotation, self-fill blocked, independent submission, duplicate rejected, statistics',
);

if (process.env.QW_MAIL_TEST_DIR) {
  const email = 'account-' + stamp + '@example.com';
  const credentials = { ...account, email };
  const { id, token } = await create({ ...credentials, consent: true });
  const self = () => call('members/account', token);
  const first = await self();
  assert.equal(first.verified, false);
  assert.equal(first.passwordless, false);
  assert.equal(first.email, email);
  assert.equal(first.mailReady, true);
  assert.deepEqual(Object.keys(first).sort(), [
    'ageRange',
    'displayName',
    'email',
    'gender',
    'id',
    'mailReady',
    'occupation',
    'passwordless',
    'region',
    'role',
    'sessions',
    'verified',
  ]);
  const code = await read('verify-email', email);
  await call('members/resend', token, { id }, [429]);
  await call('members/verify', null, { code, password: crypto.randomUUID() }, [401]);
  await call('members/reset', null, { code, password: crypto.randomUUID() }, [400]);
  const verify = () => call('members/verify', null, { code, password: account.password });
  assert.deepEqual(await verify(), { ok: true });
  await call('members/verify', null, { code, password: account.password }, [400]);
  assert.equal((await self()).verified, true);
  const details = {
    displayName: '手作紙',
    ageRange: '25_34',
    occupation: 'retired',
    region: '台北市',
    gender: null,
  };
  await call('members/account', null, { id, details }, [401]);
  await call('members/account', token, { id: publisher.id, details }, [400]);
  await call('members/account', token, { id, details: { ...details, role: 'admin' } }, [400]);
  assert.deepEqual(await call('members/account', token, { id, details }), { ok: true });
  assert.deepEqual(await self(), { ...first, verified: true, ...details });
  details.region = null;
  await call('members/account', token, { id, details });
  assert.equal((await self()).region, null);
  const forgot = (addr) => call('members/forgot', null, { email: addr }, [202]);
  const unknown = 'missing-' + email;
  assert.deepEqual(await forgot(unknown), await forgot(email));
  const reset = await read('reset-password', email);
  await forgot(email);
  await call('members/reset', null, { code: reset, password: account.password }, [409]);
  const password = crypto.randomUUID();
  const resetOnce = async () => {
    const result = await fetch(root + 'members/reset', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: reset, password }),
    });
    return result.status;
  };
  assert.deepEqual((await Promise.all([resetOnce(), resetOnce()])).sort(), [200, 400]);
  await call('members/session', token, null, [401]);
  await call('members/account', token, { id, details }, [401]);
  await call('members/login', null, credentials, [401]);
  const fresh = await call('members/login', null, { ...credentials, password });
  assert.equal(fresh.id, id);
  assert.equal((await call('members/account', fresh.token)).displayName, details.displayName);
  await read('reset-password', email);
  assert.equal(
    (await fs.readdir(inbox)).some((name) => name.startsWith(unknown)),
    false,
  );
  console.log(
    'PASS verification, account ownership, profile, mail cooldown, one-time reset race, session revocation',
  );
}

await fullSurvey(back, reader);
await security(back, 'revoke', { target: (await call('members/account', reader.token)).sessions[0].id }, [409]);
await call('members/session', reader.token);
await security(back, 'logout-all');
await call('members/session', back.token, null, [401]);
const nextPassword = crypto.randomUUID();
await security(reader, 'password', { password: crypto.randomUUID(), nextPassword }, [403]);
await security(reader, 'password', { password: account.password, nextPassword });
await call('members/session', reader.token, null, [401]);
const updated = { ...account, role: 'respondent', email: 'second-' + account.email, password: nextPassword };
await call('members/login', null, { ...updated, password: account.password }, [401]);
const member = await call('members/login', null, updated);
await security(member, 'deactivate', { password: nextPassword });
await call('members/session', member.token, null, [401]);
await call('members/login', null, updated, [423]);
for (let i = 0; i < 2; i++) await call('members/appeal', null, updated, [202]);
console.log('PASS multi-device restore, races, revoke, password rotation, suspension and appeals');

async function fullSurvey(owner, respondent) {
  const { fieldsWithFollowup, image } = await import('./advanced-fields.mjs');
  const { questions, answerSet, assertKnown } = await import('./member-fixture.mjs');
  const extra = structuredClone(fieldsWithFollowup.slice(0, 7));
  extra.forEach((q) => {
    q.sortOrder += 17;
  });
  extra[2].config.sourceIndex += 17;
  extra[4].config.skipLogic[0].skipToQuestionIndex += 17;
  delete extra[6].config.skipLogic;
  const draft = await call('surveys', owner.token, {
    ...data,
    title: '會員已知答案驗收',
    questions: [...questions, ...extra],
  });
  const path = 'surveys/' + draft.id,
    task = 'tasks/' + draft.id;
  await call(path + '/publish', owner.token, { editorRevision: draft.updatedAt });
  const form = await call(task, respondent.token);
  const q = form.questions.slice(17);
  assert.equal(form.questions.length, 24);
  const answers = [
    ...answerSet(form.questions.slice(0, 17)),
    ...[
      { selectedOptionIds: [q[0].options[0].id] },
      { selectedOptionIds: [q[1].options[0].id, q[1].options[1].id] },
      { selectedOptionIds: [q[2].options[1].id] },
      { ratingValue: 6 },
      { textAnswer: '[30,70]' },
      { textAnswer: '[10,20,30,40]' },
      { textAnswer: image },
    ].map((a, i) => ({ questionId: q[i].id, ...a })),
  ];
  const send = (answers, status) =>
    call(task + '/submit', respondent.token, { answers, startToken: form.startToken }, status);
  await send(answers.slice(1), [400]);
  await send(
    answers.map((a, i) => (i === 21 ? { ...a, textAnswer: '[100,0]' } : a)),
    [400],
  );
  await send(answers);
  await send(answers, [400, 403, 409]);
  // Wait for the actual background verdict. A provisional receipt is not the statistical population.
  async function verdict(token) {
    for (let i = 0; i < 60; i++) {
      const row = (await call('tasks/history', token)).find((r) => r.surveyId === draft.id);
      if (row && Number.isFinite(row.qualityScore)) return row.status;
      await new Promise((done) => setTimeout(done, 250));
    }
    throw Error('Missing audit result');
  }
  assert.equal(await verdict(respondent.token), 'submitted');
  const email = 'hold-' + account.email;
  const held = await create({ ...register, email, role: 'respondent' });
  await confirmEmail(email, account.password);
  const second = await call(task, held.token);
  const short = structuredClone(answers);
  short[6].textAnswer = '簡短回答';
  short[7].textAnswer = '待複核合成範例';
  await call(task + '/submit', held.token, { answers: short, startToken: second.startToken });
  assert.equal(await verdict(held.token), 'pending_review');
  const stats = await call(path + '/stats', owner.token);
  assert.deepEqual([stats.totalResponses, stats.pendingReview, stats.excluded], [1, 1, 0]);
  assertKnown(stats, form.questions);
  assert.equal(stats.questionStats.length, 24);
  assert.ok(stats.questionStats.every((row) => row.totalAnswers === 1));
  assert.equal(stats.questionStats[16].multiple, true);
  assert.equal(stats.questionStats[21].metrics[1].mean, 70);
  assert.equal(stats.questionStats[22].metrics[2].median, 30);
  const privateText = answers[8].textAnswer;
  const json = await call(path + '/export.responses.json', owner.token);
  const csv = await fetch(root + path + '/export.stream.csv', {
    headers: { authorization: 'Bearer ' + owner.token },
  });
  assert.equal(csv.status, 200);
  const rows = await csv.text();
  assert.match(rows, /外觀：30；價格：70/);
  assert.match(rows, /已上傳圖片/);
  assert.ok(!(JSON.stringify({ stats, json }) + rows).includes(privateText));
  assert.ok(!(JSON.stringify({ stats, json }) + rows).includes(short[7].textAnswer));
  assert.deepEqual(
    stats.questionStats[16].matrixRows.map((r) => r.cells.map((c) => c.count)),
    [
      [1, 0],
      [1, 1],
    ],
  );
  assert.doesNotMatch(JSON.stringify({ stats, json }) + rows, /data:image|v1:[a-zA-Z0-9+/]{12,}/);
  await call(path + '/export.responses.json', respondent.token, null, [403]);
  await call(path + '/close', owner.token, {});
  console.log(
    'PASS member 24 types, known statistics, private text and images, required/conditional flow, exports',
  );
}

const {launchChecks}=await import('./member-launch.mjs');
await launchChecks(call,register,confirmEmail,{...data,title:'隔離營運驗收'});
