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

it('attributes one actual exposure, verified start and accepted receipt, rejecting replay for a different member', async () => {
  vi.stubEnv('USE_PG_MEM','true');
  const { allocate, recordPick } = await import('../growth/allocation');
  const { recommendationReport } = await import('./recommendation-report');
  const [s] = await db.insert(schema.surveys).values({title:'本週新上架',status:'published',type:'standard',
    publishedAt:new Date(Date.now()-3600000),surveyorId:owner.id,targetCount:1,completedCount:1}).returning();
  const pick = allocate([{...s,completedCount:0}],member.id,new Set(),new Map()).get(s.id)!;
  const event = {id:s.id,ticket:pick.ticket,event:'placed' as const};
  await recordPick(db,member,{...event,ticket:pick.ticket+'x'});
  await recordPick(db,{...member,id:owner.id},event);
  const total = async () => ((await recommendationReport(db,7)).groups as {source:string}[]).find(g=>g.source==='total');
  expect(await total()).toMatchObject({placed:0,seen:0});
  await recordPick(db,member,event);
  expect(await total()).toMatchObject({placed:1,seen:0});
  await recordPick(db,member,{...event,event:'clicked'});
  await recordPick(db,member,{...event,event:'seen'});
  await recordPick(db,member,{...event,event:'clicked'});
  await service.record(member,s.id,0);
  expect(await total()).toMatchObject({clicked:1,started:0});
  await service.record(member,s.id,1);
  // A later open must not move a verified start out of its 24-hour window.
  await service.record(member,s.id,0,new Date(Date.now()+90000000));
  expect(await total()).toMatchObject({placed:1,seen:1,clicked:1,started:1,sent:0,low:1,fresh:1});
  await db.insert(schema.surveyResponses).values({surveyId:s.id,respondentId:member.id,status:'rewarded',submittedAt:new Date()});
  await db.execute(sql`INSERT INTO task_recommendations (member_id,survey_id,day,source,fresh,low,placed_at,seen_at,clicked_at)
    SELECT member_id,survey_id,day-1,source,fresh,low,placed_at-interval '4 hours',seen_at-interval '4 hours',
      clicked_at-interval '4 hours' FROM task_recommendations WHERE survey_id=${s.id}`);
  expect(await total()).toMatchObject({clicked:2,started:1,sent:1,valid:1});
  expect(await recommendationReport(db,7)).toMatchObject({hours:1,filled:1});
});
