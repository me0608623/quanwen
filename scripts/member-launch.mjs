// Only called from member-acceptance against the isolated localhost runner.
import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function launchChecks(call, register, verify, data) {
  const { email, password, seed } = JSON.parse(
    await readFile(process.env.QW_MAIL_TEST_DIR + '/isolated-staff.json', 'utf8'),
  );
  const staff = await call('members/login', null, {
    email,
    password,
    role: 'surveyor',
  });
  let confirmations = {};
  const office = (action, body = {}, status) =>
    call('members/office', staff.token, { action, confirm: confirmations[action], ...body }, status);
  const hub = (token, body, status) => call('members/hub', token, body, status);
  const member = async (role) => {
    const email = crypto.randomUUID() + '@example.com';
    const user = await call('members/register', null, {
      ...register,
      email,
      role,
    });
    await hub(user.token, null, [403]);
    await verify(email, register.password);
    return user;
  };
  const author = await member('surveyor'),
    reader = await member('respondent');
  await call('members/office', author.token, { action: 'unlock', otp: '000000', scope: 'owner' }, [403]);
  await office('overview', {}, [403]);
  await office('unlock', { otp: 'invalid' }, [403]);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const mac = createHmac('sha1', Buffer.from(seed, 'hex')).update(counter).digest();
  const otp = ((mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff) % 1000000).toString().padStart(6, '0');
  await office('unlock', { otp });
  await office('unlock', { otp }, [403]);
  const overview = () => office('overview');
  assert.equal((await overview()).role, 'owner');
  const desk = await overview();
  confirmations = desk.confirmations;
  assert.equal(desk.report.length, 7);
  assert.equal(typeof desk.latency.requests, 'number');
  await call('members/office', reader.token, { action: 'lookup', term: author.id }, [403]);
  assert.equal((await office('lookup', { term: staff.id })).member, null);
  await office('lookup', { term: '%' }, [400]);
  assert.ok(desk.counts.weekly <= desk.counts.members);
  assert.ok(desk.queue.overdue <= desk.queue.open);
  await office('feature', { id: 'rewards', enabled: false, note: '確認防護', confirm: '無效' }, [400]);
  await office('suspend', { id: staff.id, note: '自我停權' }, [400]);
  await office('feature', { id: 'deposit', enabled: true, note: '禁止儲值' }, [400]);
  await call('wallet/deposit', author.token, { amount: 1 }, [403]);
  await hub(reader.token, { action: 'ticket', kind: 'grant', note: '申請' }, [403]);
  const request = { action: 'ticket', kind: 'grant', note: '校園飲食研究' };
  await hub(author.token, request);
  await hub(author.token, request, [409]);
  const grant = {
    id: (await overview()).tickets.find((t) => t.kind === 'grant').id,
    note: '核准研究',
    amount: 100,
  };
  await office('grantCoins', { ...grant, amount: 101 }, [409]);
  const issue = () => office('grantCoins', grant, [200, 409]);
  const both = await Promise.all([issue(), issue()]);
  assert.equal(both.filter((r) => r.ok).length, 1);
  assert.equal((await hub(author.token)).balance, 100);
  assert.equal(Number((await overview()).funds.anomalies), 0);
  await hub(author.token, request);
  const ticket = (await overview()).tickets.find((t) => t.kind === 'grant');
  await office('grantCoins', { ...grant, id: ticket.id, amount: 1 }, [409]);
  await office('reply', { id: ticket.id, note: '本週已達上限' });
  assert.equal((await hub(author.token)).balance, 100);
  console.log('PASS staff isolation, MFA and replay, grant race, cap and journal');
  const create = (token, extra, status) => call('surveys', token, { ...data, ...extra }, status);
  const publish = (token, draft, status) =>
    call('surveys/' + draft.id + '/publish', token, { editorRevision: draft.updatedAt }, status);
  await publish(author.token, await create(author.token, { rewardPoints: 100 }), [400]);
  assert.equal((await hub(author.token)).locked, 0);
  const enterprise = await call('promotions/enterprise', author.token, {
    name: '合成食品',
    registration: '12345678',
    website: 'https://example.com',
    contact: register.email,
  });
  const audience = {
    action: 'reach',
    criteria: { region: ['臺北市'], gender: ['other'] },
    amount: 0,
  };
  assert.equal((await hub(author.token, audience)).range, '樣本不足，暫不顯示');
  await hub(reader.token, audience, [400]);
  await office(
    'enterprise',
    {
      id: enterprise.id,
      status: 'approved',
      registration: '11112222',
      note: '合成驗證',
    },
    [409],
  );
  await office('enterprise', {
    id: enterprise.id,
    status: 'approved',
    registration: '12345678',
    note: '合成驗證',
  });
  const draft = await create(author.token, {
    rewardPoints: 5,
    theme: {
      cards: [4, 0, 0, 0, 0, 0],
      scratchCard: 'jade',
      social: { discussion: true, roster: true, sticker: 'bow' },
    },
    targetCount: 4,
    isBrandSurvey: true,
    couponTitle: '合成優惠券',
    couponExpiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
  });
  await publish(
    author.token,
    await create(author.token, { rewardPoints: 0, targetCount: 4, theme: { cards: [0, 0, 0, 0, 0, 1] } }),
    [400],
  );
  assert.equal((await hub(author.token)).balance, 100);
  const toggle = (enabled) => office('feature', { id: 'rewards', enabled, note: '驗證發布保護' });
  await toggle(false);
  await publish(author.token, draft, [403]);
  await toggle(true);
  await publish(author.token, draft);
  const unit = (await hub(author.token, { action: 'quote', amount: 5 })).unit;
  assert.equal((await hub(author.token)).locked, 4 * unit);
  assert.equal((await hub(author.token)).balance, 80 - 4 * unit);
  const id = draft.id;
  const listing = (await overview()).listings.find((x) => x.id === id);
  assert.ok(listing.questions.length > 0);
  await office('screen', { id, revision: 'stale', note: '驗證異動保護' }, [409]);
  await office('screen', { id, revision: listing.revision, note: '確認上架內容' });
  assert.ok(!(await overview()).listings.some((x) => x.id === id));
  await hub(reader.token, { action: 'mark', id, mark: 'saved' });
  assert.equal((await hub(reader.token, { action: 'marks' }))[id], 'saved');
  assert.deepEqual(await hub(author.token, { action: 'marks' }), {});
  await hub(reader.token, {
    action: 'ticket',
    kind: 'report',
    id,
    note: '驗證檢舉流程',
  });
  const task = 'tasks/' + id;
  const form = await call(task, reader.token);
  assert.equal(form.theme?.scratchCard, 'jade');
  const submit = {
    answers: [
      {
        questionId: form.questions[0].id,
        textAnswer: '合成測試，最容易理解的是分頁與下一步的設計。',
      },
    ],
    startToken: form.startToken,
    fingerprintId: crypto.randomUUID(),
  };
  assert.equal(form.theme.social.sticker, 'bow');
  const lounge = { action: 'lounge', id };
  const wear = { action: 'wear', skin: 'fox', cost: 5, confirm: '兌換頭貼' };
  await hub(reader.token, lounge, [403]);
  await hub(reader.token, wear, [409]);
  await call(task + '/submit', reader.token, submit);
  await call(task + '/submit', reader.token, submit, [400, 403, 409]);
  for (let i = 0; i < 35; i++) {
    const review = (await overview()).reviews.find((r) => r.title === draft.title && r.score !== null);
    if (review)
      await office('approveResponse', {
        id: review.id,
        note: '人工確認測試資料',
      });
    if ((await hub(reader.token)).balance > 5) break;
    await new Promise((r) => setTimeout(r, 400));
  }
  const result = await hub(reader.token);
  assert.equal(result.progress.approved, 1);
  assert.equal(result.progress.saved, 0);
  assert.deepEqual(result.progress.projects, []);
  const bonus = result.ledger.find((t) => t.type === 'card_win')?.amount;
  assert.ok(bonus >= 4 && bonus <= 6);
  assert.equal(result.balance, 5 + bonus);
  await call('tasks/history', author.token, null, [403]);
  for (let view = 0; view < 2; view++) {
    const items = (await call('tasks/history', reader.token)).filter((r) => r.surveyId === id);
    assert.equal(items.length, 1);
    assert.equal(items[0].scratchCard, 'jade');
    assert.equal(items[0].rewardStatus, 'paid');
    assert.equal(items[0].creditedPoints, 5);
    assert.deepEqual(items[0].cardPrize, { tier: 0, amount: bonus });
    assert.equal(items[0].couponTitle, '合成優惠券');
  }
  assert.equal((await hub(reader.token)).balance, 5 + bonus);
  assert.equal(result.coupons.length, 1);
  const { code } = result.coupons[0];
  const redeem = (token, status) =>
    call('promotions/merchant/redeem', token, { code, store: '合成店', visit: 'new' }, status);
  await redeem(staff.token, [404]);
  await redeem(author.token);
  await redeem(author.token, [409]);
  assert.equal((await hub(reader.token)).coupons[0].code, null);
  assert.equal((await hub(reader.token, lounge)).listed, false);
  await hub(staff.token, lounge, [403]);
  await hub(reader.token, { action: 'roster', id, listed: true });
  const post = { action: 'comment', id, content: '這份問卷很有意思！' };
  await hub(reader.token, { ...post, content: 'name@example.com' }, [400]);
  await hub(reader.token, post);
  await hub(reader.token, post);
  const view = await hub(author.token, lounge);
  assert.equal(view.people.length, 1);
  assert.equal(view.posts.length, 1);
  assert.equal(view.posts[0].name, view.people[0].name);
  assert.equal(view.posts[0].content, post.content);
  assert.ok(!JSON.stringify(view).includes(reader.id));
  await hub(author.token, { action: 'hidePost', id, post: view.posts[0].id });
  await hub(reader.token, { action: 'roster', id, listed: false });
  assert.equal((await hub(reader.token, lounge)).posts.length, 0);
  assert.equal((await hub(author.token, lounge)).people.length, 0);
  const info = await hub(author.token, { action: 'insight', id });
  assert.equal(info.sample, 1);
  assert.deepEqual(info.evidence.range, [20.7, 100]);
  assert.equal(info.evidence.accepted, 1);
  assert.equal(info.groups, null);
  await office('pauseSurvey', { id, note: '受理檢舉' });
  await call('surveys/' + id + '/publish', author.token, {}, [409]);
  await office('pauseSurvey', { id, note: '解除暫停', release: true });
  await call('surveys/' + id + '/publish', author.token, {});
  await call('surveys/' + id + '/close', author.token, {});
  const closet = () => hub(reader.token, { action: 'closet' });
  assert.equal((await closet()).completed, 1);
  await hub(reader.token, { ...wear, cost: 0 }, [409]);
  await hub(reader.token, { ...wear, confirm: '' }, [409]);
  const sales = await Promise.all([1, 2].map(() => hub(reader.token, wear, [200, 409])));
  assert.equal(sales.filter((x) => x.ok).length, 1);
  assert.equal((await closet()).balance, bonus);
  await hub(reader.token, { action: 'wear', skin: 'bear', cost: 0 });
  await hub(reader.token, { action: 'wear', skin: 'fox', cost: 0 });
  assert.equal((await closet()).skin, 'fox');
  assert.equal((await hub(reader.token)).ledger.filter((t) => t.type === 'avatar').length, 1);
  console.log('PASS consent, pseudonyms, moderation, history, achievements and single avatar redemption');
  const settled = await hub(author.token);
  const project = settled.progress.projects.find((p) => p.id === id);
  assert.equal(project.issued, 1);
  assert.equal(project.used, 1);
  const previousCheck = Date.parse(desk.funds.checked ?? '1970-01-01');
  await office('runCheck', { id: 'daily', note: '核對問幣' });
  const reconciled = await overview();
  assert.ok(
    Date.parse(reconciled.funds.checked) > previousCheck,
    'Manual check must refresh even after scheduled run',
  );
  assert.equal(Number(reconciled.funds.held), 0);
  assert.equal(Number(reconciled.funds.total), 100);
  assert.equal(Number(reconciled.funds.paid), 5);
  assert.equal(settled.locked, 0);
  assert.equal(settled.balance, 100 - unit - bonus);
  console.log(
    'PASS insufficient budget rollback, feature gate, marks, one payout, single-use merchant coupon, moderation',
  );
  const match = (await office('lookup', { term: author.id })).member;
  assert.equal(match.id, author.id);
  assert.ok(!JSON.stringify(match).includes('@'));
  await office('recall', { id: match.grants[0].id, amount: 100, note: '已有支出' }, [409]);
  const peer = await member('surveyor');
  await hub(peer.token, request);
  const fresh = (await overview()).tickets.find((t) => t.kind === 'grant');
  await office('grantCoins', { id: fresh.id, amount: 15, note: '合成測試' });
  const source = (await office('lookup', { term: peer.id })).member.grants[0];
  const undo = { id: source.id, amount: 15, note: '核發更正' };
  await office('recall', { ...undo, confirm: 'no' }, [400]);
  await office('recall', { ...undo, amount: 16 }, [409]);
  const collide = await Promise.all([1, 2].map(() => office('recall', undo, [200, 409])));
  assert.equal(collide.filter((x) => x.ok).length, 1);
  const fixed = await hub(peer.token);
  assert.equal(fixed.balance, 0);
  assert.equal(fixed.ledger.filter((t) => t.type === 'recall').length, 1);
  assert.equal(Number((await overview()).funds.recalled), 15);
  const totals = await overview();
  assert.equal(Number(totals.funds.netweek), 100);
  assert.equal(Number(totals.funds.flowweek), 5);
  assert.ok(totals.calibration.reviewed >= 0);
  console.log('PASS weekly report, scoped lookup, moderated listings, single reversal and spent protection');
  const previewPath = 'surveys/import/preview?rights=template-v1';
  await call('surveys/import/preview', author.token, data, [400]);
  await call(previewPath, reader.token, data, [403]);
  const preview = (await call(previewPath, author.token, data, [200])).data;
  assert.equal(preview.status, 'preview');
  assert.equal(preview.id, '');
  await call('surveys/import?rights=template-v1&action=preview', author.token, preview.template, [400]);
  const saved = await call('surveys/import?rights=template-v1&action=draft', author.token, preview.template, [201]);
  assert.equal(saved.data.status, 'draft');
  const pool = await call('mutual/pool?paged=1', author.token);
  assert.ok(Array.isArray(pool.items));
  assert.ok(Array.isArray(await call('mutual/pool', author.token)));
  console.log('PASS member import preview, explicit save, role isolation and pool pagination');
  for (const who of [author, peer]) await publish(who.token, await create(who.token, { type: 'mutual' }));
  const pairs = await call('mutual', peer.token);
  assert.ok(pairs.length);
  await call('mutual', reader.token, null, [403]);
  const pair = 'mutual/' + pairs[0].id;
  assert.equal(pairs[0].other.userId, 'peer');
  for (const who of [author, peer]) {
    const view = await call(pair, who.token);
    assert.ok(!view.unlocked);
    const answers = [
      {
        questionId: view.survey.questions[0].id,
        textAnswer: '互惠交換的畫面能清楚指引填答者找到需要完成的問卷，進度也容易理解。',
      },
    ];
    await call(pair + '/submit', who.token, { answers });
    await call(pair + '/submit', who.token, { answers }, [400, 403, 409]);
    const check = (await overview()).reviews.find((r) => r.title === data.title);
    if (check) await office('approveResponse', { id: check.id, note: '互惠複核通過' });
  }
  assert.equal((await call(pair, author.token)).pair.status, 'both_done');
  assert.equal((await hub(author.token)).balance, 100 - unit - bonus);
  await office('lock');
  await office('overview', {}, [403]);
  await call('members/switch', staff.token, { role: 'respondent' });
  await office('overview', {}, [401]);
  console.log('PASS mutual enrollment, respondent isolation and elevated session revocation');
}
