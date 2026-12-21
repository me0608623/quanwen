import { pilotVisible } from './pilot-access';
import { createHash } from 'node:crypto';
import { and, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { CryptoService } from '../common/crypto.service';
import type { DbExecutor } from '../db';
import { respondentRules } from './editor-skip';
import { surveys, surveyQuestions, questionOptions, surveyLogicRules, type SurveyLogicRule } from '../db/schema';
import { respondentConfig } from '../surveys/respondent-config';
import { canReceive } from './quota';

export const FillProgress = z.object({
  answered: z.number().int().min(0).max(100), total: z.number().int().min(1).max(100),
}).refine(value => value.answered <= value.total);

export const ListInput = z.object({
  transfers: z.array(z.object({ id: z.string().uuid(), token: z.string().startsWith('qw1.').max(256) })).max(200).default([]),
  pending: z.array(z.object({
    id: z.string().uuid(), scope: z.string().regex(/^[a-f0-9]{64}$/),
    time: z.number().int().positive(), progress: FillProgress.nullable(), revision: z.string().uuid(),
  })).max(200).default([]),
});
export type ListInput = z.infer<typeof ListInput>;
type Question = typeof surveyQuestions.$inferSelect;
type Option = typeof questionOptions.$inferSelect;
const digest = (s: string) => createHash('sha256').update(s).digest('hex');

// The list and form must agree on the exact revision that can be restored.
export function recoveryScope(survey: Pick<typeof surveys.$inferSelect, 'id' | 'title' | 'estimatedMinutes'>,
  subject: string, questions: Question[], options: Option[], rules: SurveyLogicRule[] = []) {
  return digest(JSON.stringify([
    survey.id, subject, survey.title, survey.estimatedMinutes,
    questions.map(q => ({ ...q, config: respondentConfig(q.config) })),
    [...options].sort((a, b) => a.id.localeCompare(b.id)),
    // Preserve scopes for forms without legacy rules. Never restore across a branch edit.
    ...(rules.length ? [respondentRules([...rules].sort((a,b) => a.id.localeCompare(b.id)))] : []),
  ]));
}

type Row = {
  survey_id: string; owner_hash: string; scope: string; revision: string;
  answered_count: number | null; visible_count: number | null; legacy: string | null;
  updated_at: Date; expires_at: Date;
};

// Older clients did not send counters. Never include the snapshot in a list.
function counts(row: Row, questions: Question[], crypto: CryptoService) {
  if (row.visible_count && row.answered_count != null) {
    return { answered: row.answered_count, total: row.visible_count };
  }
  const { answers } = JSON.parse(crypto.decrypt(row.legacy!));
  const answered = questions.filter(q => {
    const value = answers[q.id];
    if (typeof value === 'string') return !!value.trim();
    if (Array.isArray(value)) return value.length > 0;
    return value != null;
  });
  return { answered: answered.length, total: questions.length };
}

export async function listUnfinished(db: DbExecutor, crypto: CryptoService, subject: string | null,
  transfers: Map<string, string>, pending: ListInput['pending']) {
  const owner = (id: string) => transfers.get(id) ?? subject;
  const filters = [...transfers].map(([id, token]) => sql`(survey_id=${id} AND owner_hash=${digest(token)})`);
  if (subject) filters.push(sql`owner_hash=${digest(subject)}`);
  if (!filters.length) return [];
  const { rows } = await db.execute<Row>(sql`SELECT survey_id,owner_hash,scope,revision,answered_count,
    visible_count,updated_at,expires_at,CASE WHEN visible_count IS NULL THEN payload END AS legacy
    FROM fill_drafts WHERE payload IS NOT NULL AND expires_at > now() AND (${sql.join(filters, sql` OR `)})`);
  const cloud = new Map(rows.filter(r => r.owner_hash === digest(owner(r.survey_id)!)).map(r => [r.survey_id, r]));
  const ids = [...new Set([...cloud.keys(), ...pending.map(p => p.id)])].filter(id => owner(id));
  if (!ids.length) return [];
  const active = await db.select({
    id: surveys.id, title: surveys.title, estimatedMinutes: surveys.estimatedMinutes,
    expiresAt: surveys.expiresAt, autoCloseAt: surveys.autoCloseAt,
  }).from(surveys).where(and(inArray(surveys.id, ids), pilotVisible(subject), canReceive, isNull(surveys.externalUrl)));
  if (!active.length) return [];
  const open = active.map(s => s.id);
  // An unsynced local edit can outlive a submission from another device.
  const recipients = open.map(id => {
    const who = owner(id)!;
    const guest = who.startsWith('public:');
    return { id, member: guest ? null : who, email: guest ? 'anon+' + digest(who.slice(7)).slice(0, 24) + '@guest.quanwen.local' : null };
  });
  const { rows: receipts } = await db.execute<{ id: string }>(sql`SELECT t.id
    FROM jsonb_to_recordset(${JSON.stringify(recipients)}::jsonb) AS t(id uuid,member uuid,email text)
    JOIN survey_responses r ON r.survey_id=t.id JOIN users u ON r.respondent_id=u.id
    WHERE u.id=t.member OR u.email=t.email`);
  const submitted = new Set(receipts.map(r => r.id));
  const questions = await db.select().from(surveyQuestions).where(inArray(surveyQuestions.surveyId, open))
    .orderBy(surveyQuestions.sortOrder);
  const options = await db.select().from(questionOptions)
    .where(inArray(questionOptions.questionId, questions.map(q => q.id)));
  const rules = await db.select().from(surveyLogicRules).where(inArray(surveyLogicRules.surveyId, open));
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  return active.flatMap(s => {
    if (submitted.has(s.id)) return [];
    const fields = questions.filter(q => q.surveyId === s.id);
    const keys = new Set(fields.map(q => q.id));
    const scope = recoveryScope(s, owner(s.id)!, fields, options.filter(o => keys.has(o.questionId)),
      rules.filter(r => r.surveyId === s.id));
    const row = cloud.get(s.id);
    const local = pending.find(p => p.id === s.id && p.scope === scope && p.time > now - day && p.time <= now + 60000);
    const unsynced = !!local && local.revision !== row?.revision;
    if (unsynced && !local.progress) return [];
    if (!unsynced && row?.scope !== scope) return [];
    const updatedAt = unsynced ? local.time : new Date(row!.updated_at).getTime();
    const expiresAt = unsynced ? updatedAt + day : new Date(row!.expires_at).getTime();
    const deadline = Math.min(s.expiresAt?.getTime() ?? Infinity, s.autoCloseAt?.getTime() ?? Infinity);
    const progress = unsynced ? local.progress! : counts(row!, fields, crypto);
    if (!progress.total || progress.total > fields.length) return [];
    return [{ id: s.id, title: s.title, ...progress, updatedAt, expiresAt: Math.min(expiresAt, deadline),
      closesFirst: deadline < expiresAt, unsynced }];
  }).sort((a, b) => a.expiresAt - b.expiresAt || a.id.localeCompare(b.id));
}
