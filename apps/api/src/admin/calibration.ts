import { validation, validationBatch, validatePairs } from './review-validation';
import {
  Injectable,
  Inject,
  Controller,
  UseGuards,
  Body,
  Req,
  Get,
  Post,
  ConflictException,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, type AppDb } from '../db';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from './admin.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { comparisonModels, COMPARISON } from '../ai/provider-catalog';
import { modelHealth } from '../ai/model-fallback';
import { ZaiClient, ZaiError } from '../ai-audit/zai.client';
import { cohort as version, compareShared } from '../ai/task-policy';
import {
  batchSize,
  comparisonSystem,
  deck,
  revision,
  engines,
  decodeBatch,
  promptCases,
  publicCase,
  metrics,
  type Label,
  type Verdict,
  type Observation,
} from './calibration-cases';

const annotation = z
  .object({
    revision: z.literal(revision),
    sample: z.number().int().min(1).max(deck.length),
    label: z.enum(['valid', 'invalid', 'uncertain']),
  })
  .strict();
const validationVersion=version+'-independent1';
const maxAttempts = 3;
const inPreview = () => process.env.QUANWEN_PREVIEW === '1' || process.env.USE_PG_MEM === 'true';
type Batch = {
  model: string;
  batch: number;
  attempts: number;
  expired: boolean;
  results: ReturnType<typeof decodeBatch> | null;
};

@Injectable()
export class Calibration {
  private busy = false;
  private finished = false;
  private validated=false;
  private turn=0;
  private readonly pausedUntil = new Map<string, number>();
  private readonly logger = new Logger('Calibration');
  constructor(
    @Inject(DB) private readonly db: AppDb,
    private readonly zai: ZaiClient,
  ) {}

  // Frozen, synthetic inputs only. One lease per model/batch across cold starts and redeployments.
  // No fallback: a failed request must never count as the other model's prediction.
  @Interval(12000)
  async tick() {
    if (
      this.busy ||
      (this.finished && this.validated) ||
      process.env.QUANWEN_PREVIEW !== '1' ||
      process.env.RENDER_GIT_BRANCH !== 'codex/repair-local-surveys' ||
      process.env.RENDER_SERVICE_ID !== 'srv-dcigej4ipgvc7391fb30' ||
      !process.env.QW_TEST_PROJECT_REF ||
      (!process.env.ZAI_API_KEY && !comparisonModels().length)
    )
      return;
    this.busy = true;
    try {
      await this.runNext(!this.validated && (this.finished || this.turn++%2===0));
    } catch {
      this.logger.warn('校準暫停，尚未取得有效評分');
    } finally {
      this.busy = false;
    }
  }

  async runNext(holdout=false) {
    const totalBatches=(holdout?validation:deck).length/batchSize;
    const revisionKey=holdout?validationVersion:version;
    // Prefer user traffic. A partial or malformed batch is never scored.
    const enabled = [...(process.env.ZAI_API_KEY || process.env.USE_PG_MEM === 'true' ? engines : []), ...(holdout?[]:comparisonModels())];
    if(holdout && !enabled.length){this.validated=true;return;}
    const models = enabled.filter(m => (this.pausedUntil.get(m) ?? 0) <= Date.now()
      && !modelHealth(this.zai, m).coolingSeconds);
    if (!models.length) return;
    const pool = sql.join(models.map(m => sql`(${m}::text)`), sql`,`);
    const [lease] = (
      await this.db.execute<{
        model: string;
        batch: number;
        attempts: number;
      }>(sql`
      WITH candidate AS (
        SELECT m.model, n.batch FROM (VALUES ${pool}) m(model)
        CROSS JOIN generate_series(0,${totalBatches - 1}::int) AS n(batch)
        LEFT JOIN calibration_batches b ON b.revision=${revisionKey} AND b.model=m.model AND b.batch=n.batch
        WHERE (b.attempts IS NULL OR (b.results IS NULL AND b.attempts<${maxAttempts} AND b.retry_at<=now()))
          AND NOT EXISTS(SELECT FROM calibration_limits c WHERE c.model=m.model AND c.retry_at>now())
          AND NOT EXISTS(SELECT FROM recovery_jobs WHERE kind='audit' AND (state='running' OR (state='ready' AND due_at<=now())))
        ORDER BY coalesce(b.attempts,0), n.batch,m.model DESC LIMIT 1
      )
      INSERT INTO calibration_batches(revision,model,batch,attempts,retry_at)
      SELECT ${revisionKey},model,batch,1,now()+interval '90 seconds' FROM candidate
      ON CONFLICT(revision,model,batch) DO UPDATE SET attempts=calibration_batches.attempts+1,retry_at=excluded.retry_at
      WHERE calibration_batches.results IS NULL AND calibration_batches.attempts<${maxAttempts} AND calibration_batches.retry_at<=now()
      RETURNING model,batch,attempts`)
    ).rows;
    if (!lease) {
      const stats = (
        await this.db.execute<{
          n: number;
        }>(sql`SELECT count(*)::int n FROM calibration_batches
        WHERE revision=${revisionKey} AND model IN (VALUES ${pool}) AND (results IS NOT NULL OR attempts>=${maxAttempts})`)
      ).rows[0];
      const done=models.length===enabled.length && stats.n===models.length*totalBatches;
      if(holdout)this.validated=done;
      else this.finished=done;
      return;
    }
    const { model, batch, attempts } = lease;
    if (!models.some((x) => x === model)) throw Error();
    let results: ReturnType<typeof decodeBatch>;
    try {
      // Keep each lease below 90s. On retry split the same frozen batch, then
      // publish atomically only after every original position was returned once.
      const split = attempts > 1;
      const count = split ? batchSize / 2 : batchSize;
      const all = holdout?validationBatch(batch):promptCases(batch);
      const parts: unknown[] = [];
      for (let start = 0; start < batchSize; start += count) {
        const output = await this.zai.jsonChat<unknown>(
          comparisonSystem,
          `共 ${count} 筆。results 必須完整包含 1 到 ${count} 每個序號各一次。每行依序是序號、題意、秒數、次數、回答、檢核答案。\n` +
            all
              .slice(start, start + count)
              .map(({ n, title, seconds, count, answer, check }) =>
                JSON.stringify([n - start, title, seconds, count, answer, check]),
              )
              .join('\n'),
          {
            model,
            temperature: 0.1,
            maxRetries: 0,
            cache: false,
            maxTokens: 640,
            thinking: 'disabled',
            totalTimeoutMs: split ? 35000 : 65000,
            promptKey: COMPARISON,
            promptVersion: revisionKey,
          },
        );
        const rows = (output as { results?: unknown })?.results;
        if (!Array.isArray(rows) || rows.length !== count) throw Error('incomplete');
        for (const row of rows) {
          if (
            !Array.isArray(row) ||
            row.length !== 3 ||
            !Number.isInteger(row[0]) ||
            row[0] < 1 ||
            row[0] > count
          )
            throw Error('invalid');
          parts.push([row[0] + start, row[1], row[2]]);
        }
      }
      results = decodeBatch({ results: parts });
    } catch (error) {
      if (error instanceof ZaiError && (error.status === 429 || error.retryable || error.kind === 'http_401')) {
        // Calibration must not exhaust the rest of a model's batches while rate limited.
        this.pausedUntil.set(model, Date.now() + Math.max(90_000, error.retryAfterMs));
      }
      if (error instanceof ZaiError && error.status === 429) {
        // A provider refusing admission is not a classifier result. Persist a
        // model-wide cooldown across cohorts and restarts. Return only this
        // attempt, retaining any earlier malformed-result attempts.
        const floorMs = Math.max(90_000, error.retryAfterMs || 0);
        await this.db.execute(sql`WITH limited AS (
          INSERT INTO calibration_limits(model,retry_at,consecutive)
          VALUES (${model},now()+${floorMs}::float8*interval '1 millisecond',1)
          ON CONFLICT(model) DO UPDATE SET
            consecutive=least(calibration_limits.consecutive+1,7),
            retry_at=greatest(calibration_limits.retry_at,excluded.retry_at,
              now()+least(3600,90*power(2,calibration_limits.consecutive))*interval '1 second')
          RETURNING retry_at
        ) UPDATE calibration_batches b SET retry_at=l.retry_at, attempts=attempts-1
          FROM limited l WHERE b.revision=${revisionKey} AND b.model=${model} AND b.batch=${batch}
          AND b.results IS NULL AND b.attempts=${attempts}`);
      }
      // Never log completions or provider messages. Keep the lease retryable after a cold start.
      const reason =
        error instanceof Error && ['incomplete', 'format', 'invalid'].includes(error.message)
          ? error.message
          : error instanceof ZaiError && error.status === 429 ? 'limited'
          : error instanceof ZaiError && error.kind === 'timeout' ? 'timeout' : 'provider';
      this.logger.warn('preview_calibration ' + JSON.stringify({ model, batch, attempts, reason }));
      return;
    }
    await this.db.execute(sql`UPDATE calibration_batches SET results=${JSON.stringify(results)}::jsonb
      WHERE revision=${revisionKey} AND model=${model} AND batch=${batch} AND attempts=${attempts} AND results IS NULL`);
    // Do not clear a newer throttle received by another worker.
    await this.db.execute(sql`DELETE FROM calibration_limits WHERE model=${model} AND retry_at<=now()`);
    if(holdout)return;
    const summary = await this.report();
    for (const stat of summary.models.filter((m) => m.model === model))
      this.logger.log('preview_calibration ' + JSON.stringify({ model, ...stat.reference }));
  }

  async report() {
    if (!inPreview()) throw new NotFoundException();
    const labels = new Map(
      (
        await this.db.execute<{ sample: number; label: Label }>(
          sql`SELECT sample,label FROM calibration_labels WHERE revision=${revision}`,
        )
      ).rows.map((l) => [l.sample, l.label]),
    );
    const next = deck.find((c) => !labels.has(c.id));
    const batches = (
      await this.db.execute<Batch>(
        sql`SELECT model,batch,results,attempts,retry_at<=now() AS expired FROM calibration_batches WHERE revision=${version}`,
      )
    ).rows;
    const independent=validatePairs((await this.db.execute<Batch>(sql`
      SELECT model,batch,results FROM calibration_batches WHERE revision=${validationVersion}
        AND results IS NOT NULL`)).rows);
    const available = new Set([...engines, ...comparisonModels(), ...batches.map(b => b.model)]);
    const models = [...available].map((model) => {
      const own = batches.filter((b) => b.model === model);
      const reference: Observation[] = [],
        human: Observation[] = [], strict: Observation[] = [];
      for (const b of own)
        for (const r of b.results ?? []) {
          const sample = deck[b.batch * batchSize + r.n - 1];
          reference.push({ verdict: r.verdict, label: sample.label });
          strict.push({ verdict: r.confidence >= 90 ? r.verdict : 'suspicious', label: sample.label });
          const label = labels.get(sample.id);
          if (label) human.push({ verdict: r.verdict, label });
        }
      return {
        model,
        reference: metrics(reference),
        human: metrics(human),
        strict: metrics(strict),
        exhausted: own.filter((b) => !b.results && b.attempts >= maxAttempts && b.expired).length,
      };
    });
    // Use only the original immutable decision and the last resolved human label. A pending appeal is undecided.
    const rows = (
      await this.db.execute<{
        model: string;
        prompt: string;
        second: string|null;
        appeal:boolean;
        label: Label;
        verdict: Verdict;
        count: number;
      }>(sql`
     WITH reviewed AS (
       SELECT r.quality_breakdown->>'llmModel' AS model,r.quality_breakdown->>'promptVersion' AS prompt,
        r.quality_breakdown->>'originalVerdict' AS verdict,
        r.quality_breakdown #>> '{secondReview,outcome}' AS second,
        coalesce(a.status IN ('approved','dismissed'),false) AS appeal,
        CASE WHEN a.status='approved' THEN 'valid' WHEN a.status='dismissed' THEN 'invalid'
             WHEN a.status='pending' THEN NULL
             WHEN r.quality_breakdown->>'manuallyApproved'='true' THEN 'valid'
             WHEN r.quality_breakdown->>'manuallyApproved'='false' THEN 'invalid' END AS label
       FROM survey_responses r LEFT JOIN response_appeals a ON a.response_id=r.id
       WHERE r.submitted_at>=now()-interval '30 days' AND r.quality_breakdown ? 'originalVerdict'
     )
     SELECT model,prompt,label,verdict,second,appeal,count(*)::int AS count FROM reviewed WHERE label IS NOT NULL
       AND model IS NOT NULL AND verdict IN ('passed','suspicious','rejected') GROUP BY model,prompt,label,verdict,second,appeal`)
    ).rows;
    const reviewed=rows.filter(r=>r.second && ['confirmed','disagreed','insufficient','unavailable'].includes(r.second));
    const outcome={
      before: metrics(reviewed.map(r=>({...r,verdict:'rejected' as const}))),
      after: metrics(reviewed),appeals:metrics(rows.filter(r=>r.appeal)),
      diverted:reviewed.reduce((n,r)=>n+(r.verdict==='suspicious'?r.count:0),0),
    };
    const real = rows.flatMap(({ model, prompt }, i) =>
      rows.findIndex((x) => x.model === model && x.prompt === prompt) !== i
        ? []
        : [
            {
              model,
              prompt,
              ...metrics(rows.filter((x) => x.model === model && x.prompt === prompt)),
            },
          ],
    );
    return {
      revision,
      version,
      models,
      independent,outcome,comparison: compareShared(batches),
      real,
      total: deck.length,
      labeled: labels.size,
      uncertain: [...labels.values()].filter((v) => v === 'uncertain').length,
      next: next ? { sample: next.id, ...publicCase(next) } : null,
    };
  }

  async annotate(user: string, input: z.infer<typeof annotation>) {
    if (!inPreview()) throw new NotFoundException();
    const { rows } = await this.db.execute(sql`INSERT INTO calibration_labels(revision,sample,label,reviewer)
      VALUES(${input.revision},${input.sample},${input.label},${user}) ON CONFLICT DO NOTHING RETURNING sample`);
    if (!rows.length) throw new ConflictException('此題已完成標註，請重新整理');
    return this.report();
  }
}
@Controller('admin/calibration')
@UseGuards(JwtAuthGuard, AdminGuard)
export class CalibrationController {
  constructor(private readonly calibration: Calibration) {}
  @Get() report() {
    return this.calibration.report();
  }
  @Post() label(
    @Req() req: { user: { id: string } },
    @Body(new ZodValidationPipe(annotation)) dto: z.infer<typeof annotation>,
  ) {
    return this.calibration.annotate(req.user.id, dto);
  }
}
