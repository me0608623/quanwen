import { COMMERCE_DDL } from '../db/preview-commerce';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { AppDb } from '../db';
import * as schema from '../db/schema';
import { GROWTH_DDL } from '../db/preview-growth';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { TaskJourney, stageFor } from '../growth/task-journey';
import { journeyReport } from './journey';

const pg = new PGlite();
const db = drizzle(pg, { schema }) as unknown as AppDb;
const service = new TaskJourney(db);
const now = new Date('2026-10-09T16:05:00Z');
const start = new Date('2026-10-08T16:05:00Z');
let member: { id: string; role: string }, owner: { id: string; role: string };

beforeAll(async () => {
  vi.stubEnv('USE_PG_MEM', 'true');
  await pg.exec(FULL_SCHEMA_DDL + PREVIEW_WALLET_DDL + COMMERCE_DDL + GROWTH_DDL + GROWTH_DDL);
  [owner, member] = await db.insert(schema.users).values([
    { role: 'surveyor', email: 'owner@example.invalid', displayName: 'Owner' },
    { role: 'respondent', email: 'person@example.invalid', displayName: 'Member' },
  ]).returning();
});
afterAll(async () => { vi.unstubAllEnvs(); await pg.close(); });

it('counts one exact Taiwan day-seven return, only after its full observation day', async () => {
  const first = new Date('2026-10-02T15:58:00Z');
  await service.visit(owner, first);
  await service.visit(member, first);
  await service.visit(member, first);
  await service.visit(member, new Date('2026-10-08T15:59:00Z'));
  expect(await journeyReport(db, 7, now)).toMatchObject({ eligible: 1, returning: 0 });
  await service.visit(member, start);
  await service.visit(member, now);
  expect(await journeyReport(db, 7, start)).toMatchObject({ eligible: 0, returning: 0 });
  expect(await journeyReport(db, 1, now)).toMatchObject({ eligible: 1, returning: 1, d7To: '2026-10-09' });
});

it('deduplicates reloads, respects the 24-hour boundary and joins review outcomes including reversals', async () => {
  const forms = await db.insert(schema.surveys).values(Array.from({ length: 11 }, (_, i) => ({
    title: 'private-' + i, surveyorId: i === 8 ? member.id : owner.id, targetCount: 15,
    status: 'published' as const, publishedAt: start, type: i === 9 ? 'mutual' as const : 'standard' as const,
    externalUrl: i === 10 ? 'https://example.invalid' : null,
  }))).returning();
  for (const [i, form] of forms.entries()) {
    const at = i === 4 ? new Date(+start + 1) : start;
    await service.record(member, form.id, stageFor({ answered: [0,1,2,4][i % 4], total: 4 }), at);
    await service.record(member, form.id, 0, start);
  }
  const receipts = await db.insert(schema.surveyResponses).values(
    (['rewarded','pending_review','rejected'] as const).map((status, i) => ({
      surveyId: forms[5 + i].id, respondentId: member.id, submittedAt: new Date(+start + 1000), status,
    })),
  ).returning();
  const data = await journeyReport(db, 7, now);
  expect(data).toMatchObject({ opened: 8, submitted: 3, valid: 1, rejected: 1, ongoing: 1,
    untouched: 1, early: 1, halfway: 1, filled: 1 });
  expect(JSON.stringify(data)).not.toContain(member.id);
  expect(JSON.stringify(data)).not.toContain('private-');
  await db.execute(sql`UPDATE survey_responses SET status='rewarded' WHERE id=${receipts[2].id}`);
  expect(await journeyReport(db, 7, now)).toMatchObject({ submitted: 3, valid: 2, rejected: 0 });
  expect(await journeyReport(db, 1, now)).toMatchObject({ opened: 0 });
});

it('never queries a non-preview database', async () => {
  vi.stubEnv('USE_PG_MEM', 'false');
  vi.stubEnv('QUANWEN_PREVIEW', '0');
  const execute = vi.fn();
  const disabled = new TaskJourney({ execute } as unknown as AppDb);
  await disabled.visit(member);
  await disabled.record(member, owner.id, 0);
  await disabled.expire();
  await expect(journeyReport(db, 7)).rejects.toThrow();
  expect(execute).not.toHaveBeenCalled();
});
