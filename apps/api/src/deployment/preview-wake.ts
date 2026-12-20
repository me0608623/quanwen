import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { RequestHandler } from 'express';
import { checkReminderMailbox } from '../responses/reminder-mail';
import type { AppDb } from '../db';

interface Worker { tick(): Promise<void> }

// This isolated, single-purpose path never forwards to another route. Only
// tickets created by the preview clock can start a run. Ignore the body.
export function previewWake(db: AppDb, ...workers: Worker[]): RequestHandler {
  return async (req, res, next) => {
    if (req.method !== 'POST' || req.path !== '/internal/draft-reminders/run') return next();
    res.setHeader('Cache-Control', 'no-store');
    const ticket = req.get('x-qw-wake') ?? '';
    if (!/^[a-f0-9]{64}$/.test(ticket)) return res.sendStatus(403);
    const hash = createHash('sha256').update(ticket).digest('hex');
    try {
      const claimed = await db.execute(sql`UPDATE qw_clock.wakes SET used_at=now()
        WHERE ticket_hash=${hash} AND used_at IS NULL AND requested_at>now()-interval '4 minutes'
        RETURNING ticket_hash`);
      if (!claimed.rows.length) return res.sendStatus(403);
      await Promise.all([checkReminderMailbox(db), ...workers.map(worker => worker.tick())]);
      await db.execute(sql`UPDATE qw_clock.wakes SET finished_at=now() WHERE ticket_hash=${hash}`);
      return res.sendStatus(204);
    } catch {
      return res.sendStatus(503);
    }
  };
}
