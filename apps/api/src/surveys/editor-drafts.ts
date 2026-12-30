import { CardsSchema } from '../deployment/scratch-deck';
import {
  BadRequestException, Body, ConflictException, Controller, Get, Inject,
  NotFoundException, Param, Post, Req, UseGuards,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { DB, type AppDb, type DbExecutor } from '../db';
import { MAX_SURVEY_QUESTIONS, SocialSchema, ScratchStyleSchema } from './dto/create-survey.dto';

const text = z.string();
const number = z.number().finite();
const record = z.record(z.string(), z.unknown());
const common = {
  brand: z.object({ enabled: z.boolean(), title: text.max(200), until: text.max(32) }).strict().optional(),
  title: text, description: text, minutes: text, reviewModel: text,
  poolCoins: number.optional(),
  rewardPoints: number, rewardMode: text, lotteryPrize: text, lotteryWinnerCount: number,
  lotteryDrawMode: text, lotteryDrawAt: text, targetCount: number, deadlineTier: text,
  audience: record, coverImageUrl: text.nullish(), welcomeImages: z.array(text),
  questions: z.array(z.object({
    title: text, type: z.enum(['single_choice', 'multiple_choice', 'rating', 'text', 'matrix']),
    options: z.array(z.object({ label: text }).passthrough()).max(50).nullish(),
    config: record.nullish(),
  }).passthrough()).max(MAX_SURVEY_QUESTIONS),
};
// An incomplete editor may have empty questions or options. Full survey validation
// still runs on manual save. Never persist agreement flags or respondent data.
const fresh = z.object({
  ...common, cards:CardsSchema.optional(), social: SocialSchema.optional(), scratchCard: ScratchStyleSchema.optional(), type: z.enum(['standard', 'mutual']), category: text, aiReviewEnabled: z.boolean(),
  externalUrl: text, isExternal: z.boolean(), estimatedMinutes: number,
}).strict();
const existing = z.object({
  ...common, minReputation: number, scheduledPublishAt: text, autoCloseAt: text,
  autoCloseAfterN: z.union([number, z.literal('')]), theme: record,
  thankYouMessage: text, thankYouImages: z.array(text), thankYouRedirectUrl: text,
}).strict();
const write = z.object({
  expectedVersion: number.int().min(0), expectedCommitted: z.boolean().optional(),
  revision: text.datetime().optional(), content: record,
}).strict();
type UserRequest = { user: { id: string } };
type Head = { version: number; committed: boolean; savedAt: Date; title: string };
const stale = () => new ConflictException('草稿已有更新，請先比對版本再儲存');

async function guard(tx: DbExecutor, owner: string, scope: string, writing = false) {
  if (scope !== 'new') {
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(scope)) throw new NotFoundException();
    const row = (await tx.execute<{ updated_at: Date }>(sql`
      SELECT updated_at FROM surveys WHERE id=${scope} AND surveyor_id=${owner}
        AND status IN ('draft','rejected') ${writing ? sql`FOR UPDATE` : sql``}`)).rows[0];
    if (!row) throw new NotFoundException('找不到可編輯的草稿');
    return new Date(row.updated_at).toISOString();
  }
  if (writing) await tx.execute(sql`SELECT id FROM users WHERE id=${owner} FOR UPDATE`);
  return undefined;
}

const where = (owner: string, scope: string) => sql`owner_id=${owner} AND scope=${scope}`;

async function checkHead(tx: DbExecutor, owner: string, scope: string, expected: number, revision?: string) {
  const current = await guard(tx, owner, scope, true);
  const head = (await tx.execute<Head>(sql`SELECT version, committed FROM editor_draft_versions
    WHERE ${where(owner, scope)} ORDER BY version DESC LIMIT 1`)).rows[0];
  if (current !== revision || (head?.version ?? 0) !== expected) throw stale();
  return head;
}

// Same transaction as the actual survey insert/update. An old tab cannot
// commit a newer device's draft or turn the same new draft into two surveys.
export async function commitEditorVersion(tx: DbExecutor, owner: string, scope: string, version: number, revision?: string) {
  const head = await checkHead(tx, owner, scope, version, revision);
  if (!head || head.committed) throw stale();
  await tx.execute(sql`UPDATE editor_draft_versions SET committed=true
    WHERE ${where(owner, scope)} AND version=${version}`);
}

// Carry compatible snapshots from this creation session into the new
// survey's history. Type and external-link settings are fixed after creation.
export async function attachNewHistory(tx: DbExecutor, owner: string, surveyId: string, version: number) {
  await tx.execute(sql`
    INSERT INTO editor_draft_versions(owner_id,scope,survey_id,version,content,committed,saved_at)
    SELECT owner_id, ${surveyId}, ${surveyId}, version,
      (content - ARRAY['type','category','aiReviewEnabled','externalUrl','isExternal','estimatedMinutes','scratchCard','social','cards'])
      || '{"minReputation":0,"scheduledPublishAt":"","autoCloseAt":"","autoCloseAfterN":"",
            "thankYouMessage":"","thankYouImages":[],"thankYouRedirectUrl":""}'::jsonb
      || jsonb_build_object('theme', (CASE WHEN content->>'scratchCard' IN ('jade','rose')
        THEN jsonb_build_object('scratchCard',content->>'scratchCard') ELSE '{}'::jsonb END) || CASE WHEN content ? 'social' THEN jsonb_build_object('social',content->'social') ELSE '{}'::jsonb END || CASE WHEN content ? 'cards' THEN jsonb_build_object('cards',content->'cards') ELSE '{}'::jsonb END),
      committed, saved_at
    FROM editor_draft_versions WHERE ${where(owner, 'new')}
      AND version > (SELECT COALESCE(max(version),0) FROM editor_draft_versions
        WHERE ${where(owner, 'new')} AND committed AND version < ${version})
      AND (content->>'type', content->>'isExternal', content->>'externalUrl') =
        (SELECT content->>'type', content->>'isExternal', content->>'externalUrl'
          FROM editor_draft_versions WHERE ${where(owner, 'new')} AND version=${version})`);
}

@Controller('editor-drafts')
@UseGuards(JwtAuthGuard)
export class EditorDraftsController {
  constructor(@Inject(DB) private readonly db: AppDb) {}

  @Get(':scope')
  async list(@Req() req: UserRequest, @Param('scope') scope: string) {
    const owner = req.user.id;
    const revision = await guard(this.db, owner, scope);
    const { rows } = await this.db.execute<Head>(sql`
      SELECT version, committed, saved_at AS "savedAt", left(content->>'title',60) AS title
      FROM editor_draft_versions WHERE ${where(owner, scope)} ORDER BY version DESC LIMIT 30`);
    return { revision, versions: rows, temporary: process.env.USE_PG_MEM === 'true' };
  }

  @Get(':scope/:version')
  async read(@Req() req: UserRequest, @Param('scope') scope: string, @Param('version') version: string) {
    const owner = req.user.id;
    await guard(this.db, owner, scope);
    if (!/^[1-9]\d{0,8}$/.test(version)) throw new NotFoundException();
    const row = (await this.db.execute(sql`SELECT content FROM editor_draft_versions
      WHERE ${where(owner, scope)} AND version=${Number(version)}`)).rows[0];
    if (!row) throw new NotFoundException('找不到此版本');
    return row;
  }

  @Post(':scope')
  async save(@Req() req: UserRequest, @Param('scope') scope: string, @Body() body: unknown) {
    const input = write.safeParse(body);
    if (!input.success) throw new BadRequestException('草稿格式錯誤');
    const { expectedVersion, revision, content } = input.data;
    const encoded = JSON.stringify(content);
    if (Buffer.byteLength(encoded) > 480 * 1024 ||
        /"(?:__proto__|constructor|prototype|accessToken|password|lotteryTermsAccepted|feeAcknowledged|answers)":/i.test(encoded) ||
        !(scope === 'new' ? fresh : existing).safeParse(content).success) {
      throw new BadRequestException('草稿格式錯誤或超過大小限制');
    }
    const owner = req.user.id;
    return this.db.transaction(async tx => {
      const head = await checkHead(tx, owner, scope, expectedVersion, revision);
      // A manual save changes the head in place. The version number alone
      // cannot tell an older tab that its new questionnaire was created.
      if (input.data.expectedCommitted !== undefined &&
          input.data.expectedCommitted !== !!head?.committed) throw stale();
      const version = expectedVersion + 1;
      const { rows } = await tx.execute<Head>(sql`
        INSERT INTO editor_draft_versions(owner_id,scope,survey_id,version,base_updated_at,content)
        VALUES(${owner},${scope},${scope === 'new' ? null : scope},${version},${revision ?? null},${encoded}::jsonb)
        RETURNING version, committed, saved_at AS "savedAt", left(content->>'title',60) AS title`);
      if (version > 30) await tx.execute(sql`DELETE FROM editor_draft_versions
        WHERE ${where(owner, scope)} AND version <= ${version - 30}`);
      return rows[0];
    });
  }
}
