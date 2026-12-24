import { qualityOverview } from './quality-overview';
import { expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { sql } from 'drizzle-orm';
import { Calibration, blindVersion } from './calibration';
import { CALIBRATION_METADATA_DDL as CALIBRATION_DDL } from '../db/preview-calibration';
import { auditHistory } from '../responses/audit-history';
import { reviewPolicy } from '../responses/review-risk';
import { readiness } from './calibration-readiness';
import { validation, validatePairs, meetsQuality } from './review-validation';
import { engines, metrics, type Label } from './calibration-cases';

const user = '11111111-1111-4111-8111-111111111111';
it('resumes an incomplete independent batch five rows at a time without publishing partial results', async () => {
  const pg = new PGlite();
  vi.stubEnv('USE_PG_MEM', 'true');
  try {
    await pg.exec(
      `CREATE TABLE users(id uuid PRIMARY KEY); INSERT INTO users VALUES('${user}');
    CREATE TABLE recovery_jobs(kind text,state text,due_at timestamptz);
    CREATE TABLE survey_responses(id int,quality_breakdown jsonb,submitted_at timestamptz DEFAULT now());
    CREATE TABLE response_appeals(response_id int,status text);` + CALIBRATION_DDL,
    );
    const db = drizzle(pg);
    const chat = vi
      .fn()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValue({
        results: Array.from({ length: 5 }, (_, i) => [i + 1, 'A', 96]),
      });
    const service = () => new Calibration(db as never, { jsonChat: chat } as never);
    await service().runNext(true);
    // Let only this model and batch proceed. Simulate an exhausted legacy lease.
    await pg.exec(`UPDATE calibration_batches SET attempts=3, retry_at=now();
      INSERT INTO calibration_batches(revision,model,batch,attempts,retry_at)
      SELECT revision,model,b,1,now()+interval '1 hour' FROM calibration_batches CROSS JOIN generate_series(1,4)b;
      INSERT INTO calibration_limits VALUES('glm-4.5-flash',now()+interval '1 hour',1)`);
    for (let step = 1; step <= 4; step++) {
      await service().runNext(true);
      const data = await service().report();
      expect(data.independent.completed).toEqual([step === 4 ? 20 : 0, 0]);
      expect(data.independent.common).toBe(0);
      expect(data.blind.progress[0].partial).toBe(step === 4 ? 0 : step * 5);
      expect(data.gate.eligibleForReview).toBe(false);
    }
    const parse = (s: string) =>
      s
        .split('\n')
        .slice(1)
        .map((line) => JSON.parse(line).slice(1));
    expect(chat.mock.calls.slice(1).flatMap((c) => parse(c[1]))).toEqual(parse(chat.mock.calls[0][1]));
    expect(JSON.stringify(chat.mock.calls)).not.toContain('reviewer');
    const input = { sample: 1, revision: blindVersion, deferred: false, label: 'uncertain' as const };
    const data = await service().blind(user, input);
    expect(data.blind).toMatchObject({ deferred: 1, completed: 0, next: { sample: 2 } });
    expect(data.labeled).toBe(0);
    expect(data.blind.next).not.toHaveProperty('label');
    expect(data.blind.next).not.toHaveProperty('category');
    expect(JSON.stringify(data)).not.toContain(user);
    await expect(service().blind(user, input)).rejects.toThrow(/其他人/);
    const saved = await service().blind(user, { ...input, deferred: true, label: 'valid' });
    expect(saved.blind.completed).toBe(1);
    await expect(service().blind(user, { ...input, deferred: true, label: 'invalid' })).rejects.toThrow(
      /其他人/,
    );
    await expect(service().blind(user, { ...input, sample: 101 })).rejects.toThrow();
    await expect(service().blind(user, { ...input, revision: 'fake' } as never)).rejects.toThrow();
    // Preserve only original attribution across multiple re-audits, never the old prose.
    await db.execute(sql`INSERT INTO survey_responses(id,quality_breakdown)
      VALUES (1,${JSON.stringify({ policy: reviewPolicy, originalVerdict: 'rejected', llmModel: 'first', promptVersion: 'one', llmEvidence: ['private'], manuallyApproved: true, reputationDebit: 1, secondReview: { outcome: 'confirmed' } })}::jsonb)`);
    for (const model of ['second', 'third']) {
      await db.execute(
        sql`UPDATE survey_responses SET quality_breakdown=${auditHistory({ originalVerdict: 'passed', llmModel: model })}`,
      );
    }
    const state = await service().report();
    expect(state.gate.stats).toMatchObject({ valid: 1, falseReject: 1 });
    expect(state.real[0]).toMatchObject({ model: 'first', prompt: 'one', falseReject: 1 });
    const stored = JSON.stringify((await pg.query('SELECT quality_breakdown FROM survey_responses')).rows);
    expect(stored).toContain('reputationDebit');
    expect(stored).not.toContain('private');
    await pg.exec("INSERT INTO response_appeals VALUES (1,'pending')");
    const pending = await service().report();
    expect(pending.gate.pending).toBe(1);
    expect(pending.gate.stats.valid).toBe(0);
    expect(pending.real).toEqual([]);
    const masked = await qualityOverview(db as never);
    expect(masked).toMatchObject({pending:1, resolved:0, reviewed:null, eligible:false});
    expect(JSON.stringify(masked)).not.toMatch(/private|first|reputationDebit/);
    await pg.exec("UPDATE response_appeals SET status='approved'");
    await db.execute(sql`INSERT INTO survey_responses(id,quality_breakdown)
      SELECT n,quality_breakdown FROM survey_responses CROSS JOIN generate_series(2,5) n WHERE id=1`);
    expect(await qualityOverview(db as never)).toMatchObject({
      pending:0, resolved:1, reviewed:{n:5,falsePositive:1,precision:0},eligible:false,
    });
  } finally {
    vi.unstubAllEnvs();
    await pg.close();
  }
}, 120000);

it('requires complete paired, blind and human results, keeps boundary errors and pending appeals closed', () => {
  const labels = new Map<number, Label>(validation.map((r, i) => [i + 1, r.label]));
  const groups = engines.flatMap((model) =>
    Array.from({ length: 5 }, (_, batch) => ({
      model,
      batch,
      results: validation
        .slice(batch * 20, batch * 20 + 20)
        .map((r, n) => ({
          n: n + 1,
          confidence: 99,
          verdict: r.label === 'valid' ? ('passed' as const) : ('rejected' as const),
        })),
    })),
  );
  const complete = validatePairs(groups, labels);
  const passed = {
    count: 50,
    policy: reviewPolicy,
    pending: false,
    verdict: 'passed' as const,
    label: 'valid' as const,
  };
  const rejected = { ...passed, verdict: 'rejected' as const, label: 'invalid' as const };
  const human = [passed, rejected];
  expect(readiness(complete, human).eligibleForReview).toBe(true);
  expect(readiness(validatePairs(groups), human).eligibleForReview).toBe(false);
  expect(readiness(validatePairs(groups.slice(1), labels), human).eligibleForReview).toBe(false);
  expect(readiness(complete, [passed, { ...rejected, policy: 'old' }]).eligibleForReview).toBe(false);
  expect(readiness(complete, [...human, { ...rejected, pending: true }]).eligibleForReview).toBe(false);
  expect(
    readiness(complete, [...human, { ...passed, verdict: 'suspicious', label: null }]).eligibleForReview,
  ).toBe(false);
  expect(readiness(complete, [...human, { ...passed, verdict: 'rejected' }]).eligibleForReview).toBe(false);
  expect(meetsQuality({ ...metrics(human), falseReject: 1 }, 100)).toBe(false);
  expect(meetsQuality({ ...metrics(human), falsePass: 3 }, 100)).toBe(false);
  expect(meetsQuality({ ...metrics(human), manual: 21 }, 100)).toBe(false);
  expect(validatePairs([...groups, { ...groups[0], batch: 99 }]).completed).toEqual([100, 100]);
});

import { CALIBRATION_DDL as fullCalibration } from '../db/preview-calibration';
import { nextSpot, recordSpot } from './calibration-spot';

it('samples both automatic outcomes, removes identifiers, excludes self, and never settles the response', async () => {
  const pg = new PGlite();
  vi.stubEnv('USE_PG_MEM', 'true');
  const db = drizzle(pg) as never;
  try {
    await pg.exec(
      `CREATE TABLE users(id uuid PRIMARY KEY); INSERT INTO users VALUES('${user}');
      CREATE TABLE surveys(id int PRIMARY KEY,surveyor_id uuid DEFAULT gen_random_uuid());
      INSERT INTO surveys(id) VALUES(1);
      CREATE TABLE survey_responses(id uuid PRIMARY KEY,survey_id int DEFAULT 1,respondent_id uuid DEFAULT gen_random_uuid(),status text DEFAULT 'submitted', quality_breakdown jsonb,submitted_at timestamptz DEFAULT now());
      CREATE TABLE response_appeals(response_id uuid,status text);` +
        fullCalibration +
        fullCalibration,
    );
    const initial = {
      policy: reviewPolicy,
      llmEvidence: ['Q1 兩題衝突 0912345678'],
      llmModel: 'first',
      llmReasoning: 'private answer',
      signalScores: { attentionCheck: 100 },
    };
    const ids = Array.from({ length: 5 }, (_, i) => '11111111-1111-4111-8111-11111111111' + (i + 2));
    for (const [i, id] of ids.entries()) {
      await pg.query('INSERT INTO survey_responses(id,quality_breakdown) VALUES ($1,$2::jsonb)', [
        id,
        JSON.stringify({ ...initial, originalVerdict: i === 2 ? 'rejected' : 'passed' }),
      ]);
    }
    await pg.query('UPDATE survey_responses SET respondent_id=$1 WHERE id=$2', [user, ids[0]]);
    await pg.query("INSERT INTO response_appeals VALUES ($1,'pending')", [ids[3]]);
    await pg.query(
      "UPDATE survey_responses SET quality_breakdown=quality_breakdown - 'llmEvidence' WHERE id=$1",
      [ids[4]],
    );
    const candidate = await nextSpot(db, user);
    expect(candidate?.id).toBe(ids[1]);
    expect(JSON.stringify(candidate)).not.toMatch(
      /0912345678|respondent|llmModel|private|passed|originalVerdict/,
    );
    const label = { policy: reviewPolicy, id: ids[1], label: 'valid' } as const;
    await expect(recordSpot(db, user, { ...label, id: ids[0] })).rejects.toThrow();
    const saved = await Promise.allSettled([recordSpot(db, user, label), recordSpot(db, user, label)]);
    expect(saved.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    await recordSpot(db, user, { ...label, id: ids[2], label: 'invalid' });
    await expect(recordSpot(db, user, { ...label, id: ids[4] })).rejects.toThrow();
    await recordSpot(db, user, { ...label, id: ids[4], label: 'uncertain' });
    expect(await nextSpot(db, user)).toBeNull();
    const report = await new Calibration(db, {} as never).report();
    expect(report.gate).toMatchObject({
      total: 5,
      sampled: 2,
      deferred: 1,
      pending: 1,
      stats: { valid: 1, invalid: 1 },
    });
    expect(report.real).toHaveLength(0);
    expect(
      (await pg.query("SELECT count(*)::int n FROM survey_responses WHERE status='submitted'")).rows,
    ).toEqual([{ n: 5 }]);
    await pg.query("INSERT INTO response_appeals VALUES ($1,'approved')", [ids[2]]);
    const corrected = await new Calibration(db, {} as never).report();
    expect(corrected.gate.stats).toMatchObject({ valid: 2, invalid: 0, falseReject: 1 });
    await pg.exec('DELETE FROM response_appeals; DELETE FROM survey_responses');
    expect((await pg.query('SELECT * FROM calibration_spot_checks')).rows).toHaveLength(0);
  } finally {
    vi.unstubAllEnvs();
    await pg.close();
  }
}, 90000);
