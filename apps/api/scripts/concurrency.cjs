// Invoke via bash scripts/isolated-postgres.sh stress. Only a private Unix
// socket in a fresh local cluster is accepted. No HTTP, mail or model calls.
const assert = require('node:assert/strict');
const { sharedReport } = require('../src/ai/report-lease');
const { EXTERNAL_DDL } = require('../src/db/preview-external');
const { CALIBRATION_DDL } = require('../src/db/preview-calibration');
const { Pool } = require('pg');
const { drizzle } = require('drizzle-orm/node-postgres');
const { randomBytes } = require('node:crypto');
const { setTimeout: pause } = require('node:timers/promises');
const schema = require('../src/db/schema');
const { FULL_SCHEMA_DDL } = require('../src/test-helpers/pglite-ddl');
const { PREVIEW_WALLET_DDL } = require('../src/db/preview-wallet');
const { COMMERCE_DDL } = require('../src/db/preview-commerce');
const { GROWTH_DDL } = require('../src/db/preview-growth');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { FILL_DRAFTS_DDL } = require('../src/db/fill-drafts');
const { PilotPasses } = require('../src/responses/pilot-passes');
const { FillDraftStore } = require('../src/responses/fill-draft.store');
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
assert(Number.isInteger(count) && count >= 10 && count <= 1000);
const mode = process.argv[3] ?? 'duplicate';
assert(['duplicate', 'unique', 'replicas', 'pilot', 'interruption'].includes(mode));
const makePool = () =>
  new Pool({
    host,
    user: 'qw_local',
    database: 'postgres',
    port: 5432,
    max: mode === 'replicas' || mode === 'pilot' ? 8 : 16,
    statement_timeout: 30000,
  });
const pool = makePool();
const peerPool = makePool();
const peer = drizzle(peerPool, { schema });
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
  const child = mode === 'interruption';
  const pilot = child || mode === 'pilot';
  if (child) {
    assert(process.send && !id.fresh);
    assert((await rows("SELECT current_user='qw_local' AND inet_server_addr() IS NULL AS safe"))[0].safe);
  } else {
    assert(id.fresh);
    await pool.query(
      FULL_SCHEMA_DDL +
        PREVIEW_WALLET_DDL +
        COMMERCE_DDL +
        GROWTH_DDL +
        WORK_QUEUE_DDL +
        FILL_DRAFTS_DDL +
        CALIBRATION_DDL + EXTERNAL_DDL,
    );
  }
  const notices = { create: async () => {}, sendRespondentThankYou: async () => {} };
  const wallet = new WalletService(db, notices, {}, {}, {}, { getPlatformFeeRate: () => 0.1 });
  const jobs = new WorkQueue(db);
  const peerWallet = new WalletService(peer, notices, {}, {}, {}, { getPlatformFeeRate: () => 0.1 });
  const makeService = (db, wallet, jobs) =>
    new ResponsesService(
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
      pilot ? new FillDraftStore(db, new CryptoService()) : undefined,
    );
  const service = makeService(db, wallet, jobs);
  const other = mode === 'replicas' || pilot ? makeService(peer, peerWallet, new WorkQueue(peer)) : service;
  if (child) {
    const [form] = await rows('SELECT id FROM surveys');
    const [q] = await rows('SELECT id FROM survey_questions');
    const members = await rows("SELECT id FROM users WHERE role='respondent' ORDER BY email LIMIT 2");
    // A committed submission loses its acknowledgement. An unrelated draft
    // has a committed version followed by an uncommitted write on disconnect.
    service.drainAudits = async () => {};
    for (const [i, u] of members.entries()) {
      const { recoveryId: scope } = await service.getPublicSurvey(form.id, u.id);
      const revision = require('node:crypto').randomUUID();
      const save = {
        op: 'save',
        scope,
        revision,
        base: null,
        snapshot: { answers: { [q.id]: 4 }, startedAt: new Date().toISOString() },
      };
      await service.fillDraft(form.id, save, u.id);
      assert.equal((await service.fillDraft(form.id, save, u.id)).revision, revision);
      if (!i)
        await service.submitResponse(form.id, u.id, {
          draft: { scope, revision },
          fingerprintId: randomBytes(14).toString('hex'),
          answers: [{ questionId: q.id, ratingValue: 4 }],
        });
    }
    assert(await jobs.claim('audit'));
    const conn = await pool.connect();
    await conn.query('BEGIN');
    assert.equal((await conn.query('DELETE FROM fill_drafts')).rowCount, 1);
    // Deliberate unclean exit, only in this disposable child process.
    process.exit(0);
  }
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
      couponExpiresAt: new Date(Date.now() + 86400000),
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
  let acknowledged;
  let resumed;
  if (pilot) {
    const {
      rows: [link],
    } = await pool.query(
      "INSERT INTO merchant_pilots(enterprise_id,state,survey_id,accepted_at) VALUES ($1,'accepted',$2,now()) RETURNING id",
      [company.id, form.id],
    );
    const passes = new PilotPasses(db);
    assert.equal(
      await metric(
        'bind and race invitations',
        people.flatMap((u) => {
          let ready;
          return Array.from({ length: 2 }, () => async () => {
            ready ??= passes
              .identity({ user: u })
              .then((alias) => passes.issue({ user: owner }, link.id, alias));
            const { code } = await ready;
            await passes.claim({ user: u }, { code });
          });
        }),
        true,
      ),
      count,
    );
    const worker = fork(__filename, [String(count), 'interruption']);
    assert.deepEqual(await once(worker, 'exit'), [0, null]);
    const [first, second] = await rows("SELECT id FROM users WHERE role='respondent' ORDER BY email LIMIT 2");
    assert((await other.getPublicSurvey(form.id, first.id)).alreadySubmitted);
    const { recoveryId: scope } = await other.getPublicSurvey(form.id, second.id);
    const saved = await other.fillDraft(form.id, { op: 'read', scope }, second.id);
    assert.equal(saved.snapshot.answers[q.id], 4);
    // A client missing the saved version cannot silently discard a live draft.
    await assert.rejects(
      other.submitResponse(form.id, second.id, {
        fingerprintId: randomBytes(14).toString('hex'),
        answers: [{ questionId: q.id, ratingValue: 1 }],
      }),
      { status: 412 },
    );
    const current = await other.fillDraft(form.id, { op: 'read', scope }, second.id);
    assert.equal(current.revision, saved.revision);
    resumed = {
      userId: second.id,
      draft: { scope, revision: current.revision },
      value: current.snapshot.answers[q.id],
    };
    await assert.rejects(
      other.fillDraft(
        form.id,
        { op: 'save', scope, base: null, revision: require('node:crypto').randomUUID(), snapshot: null },
        second.id,
      ),
      { status: 412 },
    );
    assert.equal(
      (
        await pool.query(
          "UPDATE recovery_jobs SET due_at=now()-interval '1 minute' WHERE kind='audit' AND state='running'",
        )
      ).rowCount,
      1,
    );
    acknowledged = first.id;
    console.log(
      JSON.stringify({
        restart: true,
        lostAckRecovered: true,
        draftRecovered: true,
        staleUpdateBlocked: true,
      }),
    );
  }
  if (mode === 'replicas' || pilot) {
    let calls = 0;
    const generate = async () => {
      calls++;
      await pause(60);
      return {
        reportType: 'simple',
        summary: 'test',
        keyFindings: [],
        concerns: [],
        recommendations: [],
        sampleSize: 5,
        generatedAt: new Date().toISOString(),
      };
    };
    const copies = await Promise.all(
      [db, peer, db, peer].map((conn) =>
        sharedReport(conn, 'same', owner.id, form.id, 'glm-4.5-flash', 120, generate),
      ),
    );
    assert.equal(calls, 1);
    assert.equal(new Set(copies.map((c) => c.generatedAt)).size, 1);
    assert.deepEqual(
      await rows('SELECT analyze_responses_count AS n,daily_tokens_used AS tokens FROM daily_usage'),
      [{ n: 1, tokens: 120 }],
    );
    console.log(JSON.stringify({ requests: 4, aiGenerated: calls, aiCharges: 1 }));
  }
  const requests = people.map((u, i) => {
    const fingerprintId = randomBytes(14).toString('hex');
    return (instance) =>
      instance.submitResponse(form.id, u.id, {
        fingerprintId,
        ...(resumed?.userId === u.id && { draft: resumed.draft }),
        answers: [{ questionId: q.id, ratingValue: resumed?.userId === u.id ? resumed.value : (i % 5) + 1 }],
      });
  });
  const start = performance.now();
  const first = requests.map((send) => () => send(service));
  const retries = mode === 'unique' ? [] : requests.map((send) => () => send(other));
  assert.equal(
    await metric('submit', [...first, ...retries], true),
    retries.length + Number(Boolean(acknowledged)),
  );
  assert.equal((await rows('SELECT count(*)::int AS n FROM fill_drafts'))[0].n, 0);
  if (resumed) {
    const savedAnswers = await pool.query(
      'SELECT rating_value FROM response_answers a JOIN survey_responses r ON a.response_id=r.id WHERE r.respondent_id=$1',
      [resumed.userId],
    );
    assert.deepEqual(savedAnswers.rows, [{ rating_value: resumed.value }]);
    console.log(JSON.stringify({ restoredDraftSubmittedOnce: true }));
  }
  assert.equal(+(await rows('SELECT count(*) n FROM response_answers'))[0].n, count);
  if (mode === 'unique' && process.argv[4] === 'receipts-only') {
    assert.equal(count, 1000);
    const [state] = await rows(`SELECT
      (SELECT count(DISTINCT respondent_id)::int FROM survey_responses) AS people,
      (SELECT completed_count FROM surveys) AS reserved,
      (SELECT count(DISTINCT a.response_id)::int FROM response_answers a
        JOIN recovery_jobs j ON j.ref=a.response_id::text AND j.kind='audit') AS queued`);
    assert.deepEqual(state, {people: count, reserved: count, queued: count});
    return;
  }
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
  const rewards = (wallet) =>
    responses.map(
      (r) => () =>
        wallet.issueReward({
          surveyId: form.id,
          responseId: r.id,
          respondentId: r.respondent_id,
          surveyorId: owner.id,
          rewardAmount: 10,
        }),
    );
  await metric('reward retry', [...rewards(wallet), ...rewards(peerWallet)]);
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
  // Lose the connection after an UPDATE and before COMMIT. Only this disposable
  // pool connection is discarded. The next worker must see the original lease.
  const broken = await pool.connect();
  try {
    await broken.query('BEGIN');
    assert.equal(
      (
        await broken.query(
          "UPDATE recovery_jobs SET state='done', reason='uncommitted' WHERE kind='reward' AND ref=$1 AND lease=$2",
          [interrupted.ref, interrupted.lease],
        )
      ).rowCount,
      1,
    );
  } finally {
    broken.release(true);
  }
  const reverted = await pool.query(
    "SELECT state, lease FROM recovery_jobs WHERE kind='reward' AND ref=$1 FOR UPDATE",
    [interrupted.ref],
  );
  assert.deepEqual(reverted.rows, [{ state: 'running', lease: interrupted.lease }]);
  console.log(JSON.stringify({ connectionDropped: true, uncommittedJobRolledBack: true }));
  await expireRewards();
  await settlement.tick();
  const settlementDeadline = Date.now() + Math.max(90000, count * 400);
  while (Date.now() < settlementDeadline) {
    const [paid] = await rows(
      "SELECT count(*)::int AS n FROM recovery_jobs WHERE kind='reward' AND state='done'",
    );
    if (paid.n === count) break;
    await pause(200);
  }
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
  const redeem = (merchant) =>
    codes.map((c) => () => merchant.redeem({ user: owner }, { store: 'test', visit: 'new', code: c.code }));
  assert.equal(
    await metric(
      'redeem',
      [...redeem(new MerchantController(db)), ...redeem(new MerchantController(peer))],
      true,
    ),
    count,
  );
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
  .finally(() => Promise.all([pool.end(), peerPool.end()]));
