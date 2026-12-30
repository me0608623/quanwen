import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { type AppDb } from '../db';
import { EDITOR_VERSIONS_DDL } from '../db/editor-versions';
import { connectPreview } from '../deployment/preview-postgres';
import { attachNewHistory, commitEditorVersion, EditorDraftsController } from './editor-drafts';

const one = { user: { id: '11111111-1111-1111-1111-111111111111' } };
const other = { user: { id: '22222222-2222-2222-2222-222222222222' } };
const scope = '33333333-3333-3333-3333-333333333333';
const common = {
  title: '', description: '', minutes: '', questions: [{ type: 'matrix', title: '', config: { multiple: true } }],
  reviewModel: 'glm-4.7-flash', audience: {}, welcomeImages: [], targetCount: 10, deadlineTier: 'standard',
  rewardPoints: 0, rewardMode: 'fixed', lotteryPrize: '', lotteryWinnerCount: 1, lotteryDrawAt: '', lotteryDrawMode: 'manual',
};
const fresh = { ...common, type: 'standard', category: '', aiReviewEnabled: true, externalUrl: '', isExternal: false, estimatedMinutes: 10 };
const existing = { ...common, minReputation: 0, scheduledPublishAt: '', autoCloseAt: '', autoCloseAfterN: '',
  theme: {}, thankYouMessage: '', thankYouImages: [], thankYouRedirectUrl: '' };
const pg = new PGlite();
const db = drizzle(pg) as unknown as AppDb;
const drafts = new EditorDraftsController(db);

beforeAll(async () => {
  await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY);
    CREATE TABLE surveys(id uuid PRIMARY KEY, surveyor_id uuid, status text, updated_at timestamptz DEFAULT now());
    INSERT INTO users VALUES ('${one.user.id}'),('${other.user.id}');
    INSERT INTO surveys(id,surveyor_id,status) VALUES ('${scope}','${one.user.id}','draft');
    ${EDITOR_VERSIONS_DDL}`);
});
afterAll(async () => { await pg.close(); });

it('serializes new autosaves, protects private history and rolls back failed manual saves', async () => {
  const withCard = { ...fresh, social: {roster:true,discussion:false,sticker:'bow'}, scratchCard: 'rose', rewardPoints: 5 };
  const submit = () => drafts.save(one, 'new', { content: withCard, expectedVersion: 0 });
  const result = await Promise.allSettled([submit(), submit()]);
  expect(result.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect((await drafts.list(other, 'new')).versions).toEqual([]);
  await expect(drafts.read(other, 'new', '1')).rejects.toThrow(NotFoundException);
  expect((await drafts.read(one, 'new', '1')).content).toEqual(withCard);
  const commit = () => db.transaction(tx => commitEditorVersion(tx, one.user.id, 'new', 1));
  await expect(db.transaction(async tx => {
    await commitEditorVersion(tx, one.user.id, 'new', 1);
    throw new Error('failed insert');
  })).rejects.toThrow('failed insert');
  await commit();
  await db.transaction(tx => attachNewHistory(tx, one.user.id, scope, 1));
  expect((await drafts.read(one, scope, '1')).content).toEqual({ ...existing, rewardPoints: 5, theme: { social: {roster:true,discussion:false,sticker:'bow'}, scratchCard: 'rose' } });
  await pg.exec("DELETE FROM editor_draft_versions WHERE survey_id IS NOT NULL");
  await expect(commit()).rejects.toThrow(ConflictException);
  expect((await drafts.list(one, 'new')).versions[0].committed).toBe(true);
  const reopen = (expectedCommitted: boolean) => drafts.save(one, 'new',
    { expectedVersion: 1, expectedCommitted, content: fresh });
  await expect(reopen(false)).rejects.toThrow(ConflictException);
  expect((await reopen(true)).version).toBe(2);
});

it('rejects consents and more than 50 questions', async () => {
  for (const invalid of [{social:{roster:1,discussion:false,sticker:'bow'}},{social:{roster:true,discussion:true,sticker:'https://example.com'}},{ scratchCard: 'random' }, { lotteryTermsAccepted: true }, { questions: Array(51).fill(common.questions[0]) }]) {
    await expect(drafts.save(other, 'new', { content: { ...fresh, ...invalid }, expectedVersion: 0 })).rejects.toThrow('格式');
  }
});

it('keeps 30 versions, checks ownership, survey revision, stale writes and locked status', async () => {
  const { revision } = await drafts.list(one, scope);
  await expect(drafts.list(other, scope)).rejects.toThrow(NotFoundException);
  const submit = (expectedVersion: number) => drafts.save(one, scope, { expectedVersion, revision, content: existing });
  for (let i = 0; i < 31; i++) await submit(i);
  const { versions } = await drafts.list(one, scope);
  expect(versions).toHaveLength(30);
  expect(versions[0].version).toBe(31);
  await expect(drafts.read(one, scope, '1')).rejects.toThrow(NotFoundException);
  await expect(submit(30)).rejects.toThrow(ConflictException);
  await pg.exec("UPDATE surveys SET updated_at = now() + interval '1 minute'");
  await expect(submit(31)).rejects.toThrow(ConflictException);
  await pg.exec("UPDATE surveys SET status='published'");
  await expect(drafts.read(one, scope, '31')).rejects.toThrow(NotFoundException);
});

it('rejects arbitrary poolers, non-preview services and external database settings', () => {
  const env = { RENDER_SERVICE_ID: 'srv-dcigej4ipgvc7391fb30', RENDER_GIT_BRANCH: 'codex/repair-local-surveys',
    QUANWEN_PREVIEW: '1', QW_TEST_PROJECT_REF: 'a'.repeat(20), QW_TEST_PASSWORD: 'x'.repeat(40),
    QW_TEST_DEMO_PASSWORD: 'd'.repeat(20), DATABASE_URL: 'postgres://127.0.0.1:1/disabled',
    QW_TEST_POOLER: 'aws-0-ap-southeast-1.pooler.supabase.com' };
  for (const bad of [{ RENDER_SERVICE_ID: 'foo' }, { RENDER_GIT_BRANCH: 'main' }, { DATABASE_URL: 'postgres://other' },
    { QW_TEST_POOLER: env.QW_TEST_POOLER + '.example.org' }]) {
    expect(() => connectPreview({ ...env, ...bad })).toThrow('Refusing');
  }
});
