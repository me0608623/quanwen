import {sweepCards} from '../deployment/scratch-pool';
import { ConflictException, Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { and, eq, sql } from 'drizzle-orm';
import { DB, type AppDb } from '../db';
import { WorkQueue, type Job } from '../db/work-queue';
import { surveys, surveyResponses, transactions } from '../db/schema';
import { ReconciliationService } from './reconciliation.service';
import { rewardEligible } from './reward-eligibility';
import { WalletService } from './wallet.service';

@Injectable()
export class SettlementService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SettlementService.name);
  private active = false;

  constructor(
    @Inject(DB) private readonly db: AppDb,
    private readonly jobs: WorkQueue,
    private readonly wallet: WalletService,
    private readonly reconciliation: ReconciliationService,
  ) {}

  onApplicationBootstrap() {
    void this.tick();
  }

  @Cron('0 * * * * *')
  async tick() {
    return this.run(false);
  }

  private async run(continuation: boolean) {
    if (!this.jobs.enabled || this.active) return;
    this.active = true;
    let more = false;
    try {
      if (!continuation) {
        const reclaimed = await this.jobs.releaseExpired();
        if (reclaimed) this.logger.warn('Requeued expired jobs: ' + reclaimed);
        // One run per Taipei calendar day, including catch-up after downtime.
        await this.db.execute(sql`INSERT INTO recovery_jobs(kind, ref)
        VALUES ('reconcile', (now() AT TIME ZONE 'Asia/Taipei')::date::text) ON CONFLICT DO NOTHING`);
        // Recover existing unpaid transactions too. Historical responses with
        // no transaction and no recorded approval intent require manual review.
        await this.db.execute(sql`INSERT INTO recovery_jobs(kind, ref)
        SELECT 'reward', related_response_id::text FROM transactions
        WHERE type='reward_in' AND status IN ('pending','failed') AND related_response_id IS NOT NULL
          AND created_at < now() - interval '1 minute'
        ON CONFLICT DO NOTHING`);
      }
      let processed = 0;
      for (; processed < 20; processed++) {
        const job = await this.jobs.claim('reward');
        if (!job) break;
        await this.pay(job);
      }
      more = processed === 20;
      if (continuation) return;
      await this.wallet.reconcileClosedBudgets();
      await sweepCards(this.db,()=>this.logger.warn("刮刮卡待重試")).catch(()=>this.logger.warn("刮刮卡排程待重試"));
      const daily = await this.jobs.claim('reconcile');
      if (daily) {
        try {
          const report = await this.reconciliation.runDaily();
          await this.jobs.finish(daily, report.invariants.some((i) => !i.pass) ? 'mismatch' : 'balanced');
        } catch {
          await this.jobs.finish(
            daily,
            'unavailable',
            Math.min(3600, 60 * 2 ** Math.min(6, daily.attempts - 1)),
          );
          this.logger.error('Automatic reconciliation deferred');
        }
      }
    } catch {
      this.logger.error('Settlement interrupted. Unfinished jobs will be reclaimed.');
    } finally {
      this.active = false;
      // Resume a backlog without repeating the daily checks on every batch.
      // The next minute's sweep takes over after sleep or a lost lease.
      if (more) setTimeout(() => void this.run(true), 250).unref();
    }
  }

  private async pay(job: Job) {
    try {
      const [reward] = await this.db
        .select({
          surveyId: surveys.id,
          surveyorId: surveys.surveyorId,
          rewardAmount: surveys.rewardPoints,
          respondentId: surveyResponses.respondentId,
          payment: transactions.status,
        })
        .from(surveyResponses)
        .innerJoin(surveys, eq(surveys.id, surveyResponses.surveyId))
        .leftJoin(
          transactions,
          and(eq(transactions.relatedResponseId, surveyResponses.id), eq(transactions.type, 'reward_in')),
        )
        .where(and(eq(surveyResponses.id, job.ref), rewardEligible));
      if (!reward || reward.payment === 'success') {
        await this.jobs.finish(job, reward ? 'credited' : 'ineligible');
        return;
      }
      const outcome = await this.wallet.issueReward({ ...reward, responseId: job.ref, automated: true });
      if (outcome.status === 'pending') {
        await this.jobs.finish(job, 'budget', 300);
      } else {
        await this.jobs.finish(job, outcome.status === 'success' ? 'recovered' : 'credited');
      }
    } catch (err) {
      const manual = err instanceof ConflictException || job.attempts >= 5;
      await this.jobs.finish(job, manual ? 'check_ledger' : 'unavailable', 180, manual);
    }
  }

  async latest() {
    if (!this.jobs.enabled) return null;
    const [last] = (
      await this.db.execute<{ day: string; state: string; reason: string; updated: string }>(sql`
      SELECT ref AS day, state, reason, updated_at AS updated FROM recovery_jobs
      WHERE kind='reconcile' ORDER BY ref DESC LIMIT 1`)
    ).rows;
    const [jobs] = (
      await this.db.execute<{ waiting: number; recovered: number; manual: number }>(sql`
      SELECT count(*) FILTER (WHERE j.state IN ('running','ready'))::int AS waiting,
        (SELECT count(*)::int FROM recovery_jobs WHERE kind='reward' AND reason='recovered') AS recovered,
        count(*) FILTER (WHERE j.state IS NULL OR j.state IN ('manual','done'))::int AS manual
      FROM ${surveyResponses} JOIN ${surveys} ON ${surveyResponses.surveyId}=${surveys.id}
      LEFT JOIN recovery_jobs j ON j.kind='reward' AND j.ref=${surveyResponses.id}::text
      WHERE ${rewardEligible} AND NOT EXISTS (
        SELECT 1 FROM transactions t WHERE t.related_response_id=${surveyResponses.id}
          AND t.type='reward_in' AND t.status='success')`)
    ).rows;
    return { last: last ?? null, ...jobs };
  }
}
