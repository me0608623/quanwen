import { recordPick, type Impression } from './allocation';
import type { z } from 'zod';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DB, type AppDb } from '../db';
import { pilotEnabled, pilotVisible } from '../responses/pilot-access';

type Member = { id: string; role: string };

// Only accept counts from a validated, saved draft. No question, choice,
// answer, text, URL, fingerprint or client-supplied timestamp crosses here.
export function stageFor(progress?: { answered: number; total: number }) {
  if (!progress?.answered || progress.total < 1) return 0;
  if (progress.answered === progress.total) return 3;
  return progress.answered * 2 >= progress.total ? 2 : 1;
}

@Injectable()
export class TaskJourney {
  private readonly log = new Logger(TaskJourney.name);
  constructor(@Inject(DB) private readonly db: AppDb) {}

  // All observations are best effort. Failures cannot block form access,
  // autosave, rewards, review or submission.
  async picked(member:Member, input:z.infer<typeof Impression>) {
    try { await recordPick(this.db,member,input); }
    catch { this.log.warn('Could not record recommendation event'); }
  }

  async visit(member: Member, now = new Date()) {
    if (!pilotEnabled() || member.role !== 'respondent') return;
    try {
      await this.db.execute(sql`INSERT INTO task_visitors (member_id,first_day)
        SELECT id,(${now.toISOString()}::timestamptz AT TIME ZONE 'Asia/Taipei')::date
        FROM users WHERE id=${member.id} AND role='respondent' AND deleted_at IS NULL
          AND email NOT LIKE '%@guest.quanwen.local'
        ON CONFLICT (member_id) DO UPDATE SET returned=true
          WHERE NOT task_visitors.returned AND excluded.first_day=task_visitors.first_day+7`);
    } catch { this.log.warn('Could not record task visit'); }
  }

  async record(member: Member, survey: string, stage: number, at = new Date()) {
    if (!pilotEnabled() || member.role !== 'respondent') return;
    try {
      // One row per member and form, including reloads, other devices and
      // out-of-order saves. A historical receipt must never open a new row.
      await this.db.execute(sql`WITH saved AS (INSERT INTO task_journeys (member_id,survey_id,opened_at,last_seen,stage)
        SELECT u.id,s.id,${at.toISOString()},${at.toISOString()},${stage} FROM users u, surveys s
        WHERE u.id=${member.id} AND u.role='respondent' AND u.deleted_at IS NULL
          AND u.email NOT LIKE '%@guest.quanwen.local' AND s.id=${survey}
          AND s.type='standard' AND s.external_url IS NULL AND s.surveyor_id<>u.id
          AND ${pilotVisible(null,sql`s.id`)}
          AND NOT EXISTS (SELECT FROM survey_responses r WHERE r.survey_id=s.id AND r.respondent_id=u.id
            AND r.status<>'in_progress' AND r.submitted_at<${at.toISOString()}::timestamptz)
        ON CONFLICT (member_id,survey_id) DO UPDATE SET
          opened_at=least(task_journeys.opened_at,excluded.opened_at),
          last_seen=greatest(task_journeys.last_seen,excluded.last_seen),
          stage=greatest(task_journeys.stage,excluded.stage)
        RETURNING member_id,survey_id
      ), attributed AS (
        SELECT t.member_id,t.survey_id,t.day FROM task_recommendations t
        JOIN saved USING(member_id,survey_id)
        WHERE ${stage}::int>0 AND t.clicked_at BETWEEN ${at.toISOString()}::timestamptz-interval '24 hours'
          AND ${at.toISOString()}::timestamptz
        ORDER BY t.clicked_at DESC,t.day DESC LIMIT 1
      )
      UPDATE task_recommendations t SET started_at=${at.toISOString()}::timestamptz
      FROM attributed a WHERE t.member_id=a.member_id AND t.survey_id=a.survey_id AND t.day=a.day
        AND (t.started_at IS NULL OR t.started_at>${at.toISOString()}::timestamptz)`);
    } catch { this.log.warn('Could not record task progress'); }
  }

  @Cron('24 3 * * *')
  async expire() {
    if (!pilotEnabled()) return;
    await this.db.execute(sql`DELETE FROM task_journeys WHERE last_seen < now()-interval '100 days'
      OR member_id IN (SELECT id FROM users WHERE deleted_at IS NOT NULL)`);
    await this.db.execute(sql`DELETE FROM task_recommendations WHERE placed_at < now()-interval '100 days'
      OR member_id IN (SELECT id FROM users WHERE deleted_at IS NOT NULL)`);
    await this.db.execute(sql`DELETE FROM task_visitors WHERE member_id IN (SELECT id FROM users WHERE deleted_at IS NOT NULL)`);
  }
}
