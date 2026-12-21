import { describe, it, expect, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { Calibration } from './calibration';
import { deck, revision, metrics, decodeBatch, promptCases, batchSize } from './calibration-cases';
import { CALIBRATION_DDL } from '../db/preview-calibration';

describe('隔離校準', () => {
  const validBatch = {
    results: Array.from({ length: batchSize }, (_, i) => [i + 1, i % 2 ? 'A' : 'R', i < 5 ? 79 : 80]),
  };
  it('300 個不重複案例，不將標籤交給模型', () => {
    expect(deck).toHaveLength(300);
    const cases = Array.from({ length: 15 }, (_, i) => promptCases(i)).flat();
    expect(new Set(cases.map(({ n, ...c }) => JSON.stringify(c))).size).toBe(300);
    expect(JSON.stringify(cases)).not.toMatch(/label|valid|sample|reviewer/);
    expect(deck.filter((c) => c.label === 'valid')).toHaveLength(150);
  });
  it('低信心不判錯、重複編號與缺漏不能計分', () => {
    expect(decodeBatch(validBatch).filter((r) => r.verdict === 'suspicious')).toHaveLength(5);
    for (const bad of [
      [],
      validBatch.results.slice(1),
      validBatch.results.map(() => [1, 'A', 95]),
      validBatch.results.map(([n]) => [n, 'A', 101]),
    ])
      expect(() => decodeBatch({ results: bad })).toThrow();
    expect(
      metrics([
        { verdict: 'rejected', label: 'valid' },
        { verdict: 'passed', label: 'invalid', count: 2 },
        { verdict: 'suspicious', label: 'invalid' },
        { verdict: 'rejected', label: 'invalid' },
        { verdict: 'passed', label: 'uncertain' },
      ]),
    ).toEqual({ valid: 1, invalid: 4, falseReject: 1, falsePass: 2, caught: 1, manual: 1 });
  });
  it('實際與模擬分開，同批只處理一次，暫停與複核期間不當作判定', async () => {
    const pg = new PGlite();
    vi.stubEnv('USE_PG_MEM', 'true');
    try {
      const user = '11111111-1111-4111-8111-111111111111';
      await pg.exec(
        `CREATE TABLE users(id uuid primary key);INSERT INTO users VALUES('${user}');
        CREATE TABLE recovery_jobs(kind text,state text,due_at timestamptz default now());
        CREATE TABLE survey_responses(id int,quality_breakdown jsonb, submitted_at timestamptz DEFAULT now());
        CREATE TABLE response_appeals(response_id int,status text);
        INSERT INTO survey_responses(id,quality_breakdown) SELECT i,'{"llmModel":"sample","promptVersion":"1","originalVerdict":"rejected","manuallyApproved":false}' FROM generate_series(1,3) i;
        INSERT INTO response_appeals VALUES (1,'approved'),(2,'pending');` + CALIBRATION_DDL,
      );
      const jsonChat = vi.fn().mockResolvedValue(validBatch);
      const service = new Calibration(drizzle(pg) as never, { jsonChat } as never);
      await pg.exec("insert into recovery_jobs(kind,state) values('audit','running')");
      await service.runNext();
      expect(jsonChat).not.toHaveBeenCalled();
      await pg.exec('delete from recovery_jobs');
      await Promise.all([service.runNext(), service.runNext()]);
      const result = await service.report();
      expect(result.models.map((m) => m.reference.valid + m.reference.invalid)).toEqual([20, 20]);
      expect(result.real[0]).toMatchObject({ valid: 1, invalid: 1, falseReject: 1, caught: 1 });
      expect(JSON.stringify(result)).not.toContain(user);
      expect(result.next).not.toHaveProperty('label');
      const label = { revision, sample: result.next!.sample, label: 'valid' } as const;
      expect((await service.annotate(user, label)).labeled).toBe(1);
      await expect(service.annotate(user, label)).rejects.toThrow(/完成標註/);
      expect((await service.report()).models[0].human.valid).toBe(1);
    } finally {
      vi.unstubAllEnvs();
      await pg.close();
    }
  }, 120000);
});
