// Invoke via bash scripts/isolated-postgres.sh stress. Only a private Unix
// socket in a fresh local cluster is accepted. No HTTP, mail or model calls.
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { drizzle } = require('drizzle-orm/node-postgres');
const { randomBytes } = require('node:crypto');
const { setTimeout: pause } = require('node:timers/promises');
const schema = require('../src/db/schema');
const { FULL_SCHEMA_DDL } = require('../src/test-helpers/pglite-ddl');
const { PREVIEW_WALLET_DDL } = require('../src/db/preview-wallet');
const { COMMERCE_DDL } = require('../src/db/preview-commerce');
const { GROWTH_DDL } = require('../src/db/preview-growth');
const { WorkQueue, WORK_QUEUE_DDL } = require('../src/db/work-queue');
const { MerchantController } = require('../src/responses/merchant');
const { ResponsesService } = require('../src/responses/responses.service');
const { AntiCheatService } = require('../src/responses/anti-cheat.service');
const { WalletService } = require('../src/wallet/wallet.service');
const { CouponsService } = require('../src/wallet/coupons.service');
const { SettlementService } = require('../src/wallet/settlement.service');
const { ReconciliationService } = require('../src/wallet/reconciliation.service');
const { CryptoService } = require('../src/common/crypto.service');
require('@nestjs/common').Logger.overrideLogger(false);
const { PGHOST: host } = process.env;
assert.match(host, /^\/tmp\/qw-local\.[a-zA-Z0-9]{8}$/);
assert.equal(process.env.NODE_ENV, 'test');
const count = Number(process.argv[2] ?? 50);
assert(Number.isInteger(count) && count >= 10 && count <= 500);
const mode = process.argv[3] ?? 'duplicate';
assert(['duplicate', 'unique', 'replicas'].includes(mode));
const pool = new Pool({
  host,
  user: 'qw_local',
  database: 'postgres',
  port: 5432,
  max: 16,
  statement_timeout: 30000,
});
const db = drizzle(pool, { schema });
const rows = async (q) => (await pool.query(q)).rows;
const metric = async (name, actions, allowConflict = false) => {
  const times = [],
    start = performance.now();
  let conflicts = 0;
  await Promise.all(
    actions.map(async (task) => {
      const begin = performance.now();
      try {
        await task();
      } catch (err) {
        if (allowConflict && err.status === 409) conflicts++;
        else throw err;
      }
      times.push(performance.now() - begin);
    }),
  );
  times.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      name,
      requests: actions.length,
      conflicts,
      ms: Math.round(performance.now() - start),
      p95: Math.round(times[Math.ceil(times.length * 0.95) - 1]),
    }),
  );
  return conflicts;
};
async function run() {
  const [id] = await rows(
    "SELECT current_user='qw_local' AND inet_server_addr() IS NULL AND to_regclass('users') IS NULL AS fresh",
  );
  assert(id.fresh);
  await pool.query(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL + COMMERCE_DDL + GROWTH_DDL + WORK_QUEUE_DDL);
  const notices = { create: async () => {}, sendRespondentThankYou: async () => {} };
  const wallet = new WalletService(db, notices, {}, {}, {}, { getPlatformFeeRate: () => 0.1 });
  const jobs = new WorkQueue(db);
  const makeService = () => new ResponsesService(
    db,
    new AntiCheatService(),
    wallet,
    new CouponsService(db),
    notices,
    {
      audit: async () => ({
        behaviorScore: 95,
        llmScore: null,
        signalScores: {},
        flags: [],
        finalScore: 95,
        status: 'passed',
      }),
    },
    { adjust: async () => {} },
    { grantChance: async () => {} },
    new CryptoService(),
    undefined,
    jobs,
  );
  const service = makeService();
  const other = mode === 'replicas' ? makeService() : service;
  const [owner, ...people] = await db
    .insert(schema.users)
    .values(
      Array.from({ length: count + 1 }, (_, i) => ({
        displayName: 'load',
        role: i ? 'respondent' : 'surveyor',
        email: i + '@example.invalid',
        emailVerified: true,
      })),
    )
    .returning();
  await db
    .insert(schema.respondentProfiles)
    .values(people.map((u) => ({ userId: u.id, reputationScore: 90 })));
  const [company] = await db
    .insert(schema.enterprises)
    .values({
      ownerId: owner.id,
      status: 'approved',
      registrationKey: 'qa',
      name: 'load',
      contact: 'x',
      registration: 'x',
      website: 'x',
    })
    .returning();
  const [form] = await db
    .insert(schema.surveys)
    .values({
      surveyorId: owner.id,
      title: 'load',
      status: 'published',
      publishedAt: new Date(),
      targetCount: count + 1,
      aiReviewEnabled: false,
      rewardPoints: 10,
      isBrandSurvey: true,
      couponTitle: 'test',
      couponBrand: 'load',
    })
    .returning();
  await pool.query('INSERT INTO merchant_campaigns(survey_id,enterprise_id) VALUES ($1,$2)', [
    form.id,
    company.id,
  ]);
  const [q] = await db
    .insert(schema.surveyQuestions)
    .values({ surveyId: form.id, type: 'rating', title: 'rate', sortOrder: 0, isRequired: true })
    .returning();
  await wallet.mockDeposit(owner.id, 11 * count);
  const requests = people.map((u, i) => {
    const fingerprintId = randomBytes(14).toString('hex');
    return (instance) =>
      instance.submitResponse(form.id, u.id, {
        fingerprintId,
        answers: [{ questionId: q.id, ratingValue: (i % 5) + 1 }],
      });
  });
  const start = performance.now();
  const first = requests.map(send => () => send(service));
  const retries = mode === 'unique' ? [] : requests.map(send => () => send(other));
  assert.equal(await metric('submit', [...first, ...retries], true), retries.length);
  assert.equal(+(await rows('SELECT count(*) n FROM response_answers'))[0].n, count);
  const until = Date.now() + Math.max(90000, count * 400);
  while (Date.now() < until) {
    await service.drainAudits();
    const [r] = await rows("SELECT count(*) cnt FROM recovery_jobs WHERE kind='audit' AND state='done'");
    if (+r.cnt === count) break;
    const error = await rows(
      "SELECT kind,state,reason FROM recovery_jobs WHERE kind='audit' AND reason='retry' LIMIT 1",
    );
    assert.deepEqual(error, []);
    await pause(60);
  }
  const responses = await rows('SELECT id, respondent_id FROM survey_responses');
  assert.equal(responses.length, count);
  assert.equal(+(await rows('SELECT completed_count FROM surveys'))[0].completed_count, count);
  assert.equal(
    +(await rows("SELECT count(*) cnt FROM recovery_jobs WHERE kind='audit' AND state='done'"))[0].cnt,
    count,
  );
  console.log(
    JSON.stringify({
      name: 'submitThroughAudit',
      completed: count,
      ms: Math.round(performance.now() - start),
    }),
  );
  const rewards = responses.map(
    (r) => () =>
      wallet.issueReward({
        surveyId: form.id,
        responseId: r.id,
        respondentId: r.respondent_id,
        surveyorId: owner.id,
        rewardAmount: 10,
      }),
  );
  await metric('reward retry', [...rewards, ...rewards]);
  // Reclaim an interrupted payment job and process the real delayed reward queue.
  const reconciliation = new ReconciliationService(db, {});
  const settlement = new SettlementService(db, jobs, wallet, reconciliation);
  const expireRewards = () =>
    pool.query(
      "UPDATE recovery_jobs SET due_at=now()-interval '1 minute' WHERE kind='reward' AND state<>'done'",
    );
  await expireRewards();
  const interrupted = await jobs.claim('reward');
  assert(interrupted);
  await expireRewards();
  for (let i = 0; i < Math.ceil(count / 20); i++) await settlement.tick();
  await jobs.finish(interrupted, 'stale', 0);
  assert.equal(
    +(
      await rows(
        "SELECT count(*) n FROM recovery_jobs WHERE kind='reward' AND state='done' AND reason='credited'",
      )
    )[0].n,
    count,
  );
  const codes = await rows('SELECT code FROM user_coupons');
  assert.equal(codes.length, count);
  const merchant = new MerchantController(db);
  const redeem = codes.map(
    (c) => () => merchant.redeem({ user: owner }, { store: 'test', visit: 'new', code: c.code }),
  );
  assert.equal(await metric('redeem', [...redeem, ...redeem], true), count);
  assert.equal(+(await rows('SELECT count(*) n FROM coupon_redemptions'))[0].n, count);
  const [credits] = await rows(
    "SELECT count(*) n, sum(amount) paid, count(DISTINCT user_id) recipients FROM transactions WHERE type='reward_in' AND status='success'",
  );
  assert.deepEqual([+credits.n, +credits.paid, +credits.recipients], [count, count * 10, count]);
  await Promise.all(people.map((u) => jobs.enqueue(db, 'reconcile', u.id)));
  const lost = await jobs.claim('reconcile');
  await pool.query(
    "UPDATE recovery_jobs SET due_at=now()-interval '1 minute' WHERE kind='reconcile' AND state='running'",
  );
  const recovered = new Set();
  await metric(
    'queue',
    Array.from({ length: 12 }, () => async () => {
      for (;;) {
        const job = await jobs.claim('reconcile');
        if (!job) return;
        assert(!recovered.has(job.ref));
        recovered.add(job.ref);
        await jobs.finish(job, 'completed');
      }
    }),
  );
  await jobs.finish(lost, 'stale', 0);
  assert.equal(recovered.size, count);
  assert.equal(
    +(
      await rows(
        "SELECT count(*) n FROM recovery_jobs WHERE kind='reconcile' AND state='done' AND reason='completed'",
      )
    )[0].n,
    count,
  );
  const report = await new ReconciliationService(db, {}).runDaily(false);
  assert.deepEqual(
    report.invariants.filter((i) => !i.pass),
    [],
  );
  console.log(JSON.stringify({ credits, recovered: recovered.size, balanced: true }));
}
run()
  .catch((e) => {
    console.error(
      e.cause?.message ?? e.message,
      e.stack
        ?.split('\n')
        .filter((l) => l.includes('concurrency.cjs'))
        .slice(-2),
    );
    process.exitCode = 1;
  })
  .finally(() => pool.end());
