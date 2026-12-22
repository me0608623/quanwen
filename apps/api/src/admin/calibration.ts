import { nextSpot, recordSpot, spotInput } from './calibration-spot';
import { readiness } from './calibration-readiness';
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
const validationVersion = version + '-independent1';
export const blindVersion = validationVersion + '-blind1';
const blindInput = z
  .object({
    revision: z.literal(blindVersion),
    sample: z.number().int().min(1).max(validation.length),
    label: z.enum(['valid', 'invalid', 'uncertain']),
    deferred: z.boolean(),
  })
  .strict();
const maxAttempts = 3;
const validationAttempts = 6;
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
  private validated = false;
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
      // Let the smaller independent set finish before spending a free slot
      // on the training deck. A blocked model does not block other models.
      if (!this.validated && (await this.runNext(true))) return;
      if (!this.finished) await this.runNext();
    } catch {
      this.logger.warn('校準暫停，尚未取得有效評分');
    } finally {
      this.busy = false;
    }
  }

  async runNext(holdout = false) {
    const totalBatches = (holdout ? validation : deck).length / batchSize;
    const revisionKey = holdout ? validationVersion : version;
    const attemptLimit = holdout ? validationAttempts : maxAttempts;
    // Prefer user traffic. A partial or malformed batch is never scored.
    const enabled = [
      ...(process.env.ZAI_API_KEY || process.env.USE_PG_MEM === 'true' ? engines : []),
      ...(holdout ? [] : comparisonModels()),
    ];
    if (holdout && !enabled.length) {
      this.validated = true;
      return;
    }
    const models = enabled.filter(
      (m) => (this.pausedUntil.get(m) ?? 0) <= Date.now() && !modelHealth(this.zai, m).coolingSeconds,
    );
    if (!models.length) return;
    const pool = sql.join(
      models.map((m) => sql`(${m}::text)`),
      sql`,`,
    );
    const [lease] = (
      await this.db.execute<{
        model: string;
        batch: number;
        attempts: number;
        partial_results: unknown[] | null;
      }>(sql`
      WITH candidate AS (
        SELECT m.model, n.batch FROM (VALUES ${pool}) m(model)
        CROSS JOIN generate_series(0,${totalBatches - 1}::int) AS n(batch)
        LEFT JOIN calibration_batches b ON b.revision=${revisionKey} AND b.model=m.model AND b.batch=n.batch
        WHERE (b.attempts IS NULL OR (b.results IS NULL AND b.attempts<${attemptLimit} AND b.retry_at<=now()))
          AND NOT EXISTS(SELECT FROM calibration_limits c WHERE c.model=m.model AND c.retry_at>now())
          AND NOT EXISTS(SELECT FROM recovery_jobs WHERE kind='audit' AND (state='running' OR (state='ready' AND due_at<=now())))
        ORDER BY coalesce(b.attempts,0), n.batch,m.model DESC LIMIT 1
      )
      INSERT INTO calibration_batches(revision,model,batch,attempts,retry_at)
      SELECT ${revisionKey},model,batch,1,now()+interval '90 seconds' FROM candidate
      ON CONFLICT(revision,model,batch) DO UPDATE SET attempts=calibration_batches.attempts+1,retry_at=excluded.retry_at
      WHERE calibration_batches.results IS NULL AND calibration_batches.attempts<${attemptLimit} AND calibration_batches.retry_at<=now()
      RETURNING model,batch,attempts,partial_results`)
    ).rows;
    if (!lease) {
      const stats = (
        await this.db.execute<{
          n: number;
        }>(sql`SELECT count(*)::int n FROM calibration_batches
        WHERE revision=${revisionKey} AND model IN (VALUES ${pool}) AND (results IS NOT NULL OR (attempts>=${attemptLimit} AND retry_at<=now()))`)
      ).rows[0];
      const done = models.length === enabled.length && stats.n === models.length * totalBatches;
      if (holdout) this.validated = done;
      else this.finished = done;
      return;
    }
    const { model, batch, attempts } = lease;
    if (!models.some((x) => x === model)) throw Error();
    let results: ReturnType<typeof decodeBatch>;
    try {
      // Keep each lease below 90s. On retry split the same frozen batch, then
      // publish atomically only after every original position was returned once.
      const split = attempts > 1;
      const checkpoint = holdout && (split || !!lease.partial_results);
      const count = checkpoint ? 5 : split ? batchSize / 2 : batchSize;
      const all = holdout ? validationBatch(batch) : promptCases(batch);
      const parts: unknown[] = checkpoint ? (lease.partial_results ?? []) : [];
      if (!Array.isArray(parts) || parts.length % count || parts.length >= batchSize) throw Error('invalid');
      for (let start = parts.length; start < batchSize; start += count) {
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
            totalTimeoutMs: checkpoint ? 55000 : split ? 35000 : 65000,
            promptKey: COMPARISON,
            promptVersion: revisionKey,
          },
        );
        const rows = (output as { results?: unknown })?.results;
        if (!Array.isArray(rows) || rows.length !== count) throw Error('incomplete');
        decodeBatch({ results: rows }, count);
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
        // Only persist positions, decisions and confidence. Partial batches
        // never appear in reports. One chunk per tick, fresh lease per chunk.
        if (checkpoint && parts.length < batchSize) {
          await this.db
            .execute(sql`UPDATE calibration_batches SET partial_results=${JSON.stringify(parts)}::jsonb,
            attempts=0,retry_at=now() WHERE revision=${revisionKey} AND model=${model}
            AND batch=${batch} AND attempts=${attempts} AND results IS NULL`);
          await this.db.execute(sql`DELETE FROM calibration_limits WHERE model=${model} AND retry_at<=now()`);
          return true;
        }
      }
      results = decodeBatch({ results: parts });
    } catch (error) {
      if (
        error instanceof ZaiError &&
        (error.status === 429 || error.retryable || error.kind === 'http_401')
      ) {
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
          : error instanceof ZaiError && error.status === 429
            ? 'limited'
            : error instanceof ZaiError && error.kind === 'timeout'
              ? 'timeout'
              : 'provider';
      this.logger.warn('preview_calibration ' + JSON.stringify({ model, batch, attempts, reason, holdout }));
      return true;
    }
    await this.db
      .execute(sql`UPDATE calibration_batches SET partial_results=null, results=${JSON.stringify(results)}::jsonb
      WHERE revision=${revisionKey} AND model=${model} AND batch=${batch} AND attempts=${attempts} AND results IS NULL`);
    // Do not clear a newer throttle received by another worker.
    await this.db.execute(sql`DELETE FROM calibration_limits WHERE model=${model} AND retry_at<=now()`);
    if (holdout) return true;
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
    const labelsByCase = new Map(
      (
        await this.db.execute<{ sample: number; label: Label }>(sql`
      SELECT sample,label FROM calibration_labels WHERE revision=${blindVersion}
      AND sample BETWEEN 1 AND ${validation.length} ORDER BY created_at,sample`)
      ).rows.map((row) => [row.sample, row.label]),
    );
    const later = [...labelsByCase].filter(([, l]) => l === 'uncertain');
    const unseen = validation.findIndex((_, i) => !labelsByCase.has(i + 1));
    const sample = unseen === -1 ? later[0]?.[0] : unseen + 1;
    const nextBlind = sample ? validation[sample - 1] : null;
    const runs = (
      await this.db.execute<Batch & { partial: number; retry: string | null }>(sql`
      SELECT b.model,b.batch,b.results,b.attempts,b.retry_at<=now() AS expired,
        coalesce(jsonb_array_length(b.partial_results),0) AS partial,
        CASE WHEN l.retry_at>now() THEN l.retry_at END AS retry
      FROM calibration_batches b LEFT JOIN calibration_limits l ON l.model=b.model
      WHERE b.revision=${validationVersion}`)
    ).rows;
    const independent = validatePairs(runs, labelsByCase);
    const blind = {
      revision: blindVersion,
      completed: labelsByCase.size - later.length,
      deferred: later.length,
      next:
        sample && nextBlind
          ? {
              sample,
              deferred: unseen === -1,
              title: nextBlind.title,
              count: nextBlind.count,
              seconds: nextBlind.seconds,
              answer: nextBlind.answer,
              check: nextBlind.check,
            }
          : null,
      progress: engines.map((model) => {
        const todo = runs.filter((b) => b.model === model && !b.results);
        return {
          model,
          partial: todo.reduce((n, b) => n + b.partial, 0),
          stopped: todo.filter((b) => b.attempts >= validationAttempts && b.expired).length,
          retry: todo.find((b) => b.retry)?.retry ?? null,
        };
      }),
    };
    const available = new Set([...engines, ...comparisonModels(), ...batches.map((b) => b.model)]);
    const models = [...available].map((model) => {
      const own = batches.filter((b) => b.model === model);
      const reference: Observation[] = [],
        human: Observation[] = [],
        strict: Observation[] = [];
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
    const allRows = (
      await this.db.execute<{
        model: string;
        prompt: string;
        second: string | null;
        appeal: boolean;
        pending: boolean;
        spot: Label | null;
        policy: string | null;
        label: Label | null;
        verdict: Verdict;
        count: number;
      }>(sql`
     WITH sources AS (
       SELECT id,quality_breakdown, coalesce(quality_breakdown->'initialAi',quality_breakdown) AS first_ai
       FROM survey_responses WHERE submitted_at>=now()-interval '30 days'
         AND (quality_breakdown ? 'originalVerdict' OR quality_breakdown ? 'initialAi')
     ), reviewed AS (
       SELECT r.first_ai->>'llmModel' AS model,r.first_ai->>'promptVersion' AS prompt,
        r.first_ai->>'originalVerdict' AS verdict, r.first_ai->>'policy' AS policy,
        r.first_ai #>> '{secondReview,outcome}' AS second,
        coalesce(a.status='pending',false) AS pending,c.label AS spot,
        coalesce(a.status IN ('approved','dismissed'),false) AS appeal,
        CASE WHEN a.status='approved' THEN 'valid' WHEN a.status='dismissed' THEN 'invalid'
             WHEN a.status='pending' THEN NULL
             WHEN r.quality_breakdown->>'manuallyApproved'='true' THEN 'valid'
             WHEN r.quality_breakdown->>'manuallyApproved'='false' THEN 'invalid' END AS label
       FROM sources r LEFT JOIN response_appeals a ON a.response_id=r.id
       LEFT JOIN calibration_spot_checks c ON c.response_id::text=r.id::text AND c.policy=r.first_ai->>'policy'
     )
     SELECT model,prompt,label,verdict,second,appeal,policy,pending,spot,count(*)::int AS count FROM reviewed
       WHERE model IS NOT NULL AND verdict IN ('passed','suspicious','rejected') GROUP BY model,prompt,label,verdict,second,appeal,policy,pending,spot`)
    ).rows;
    const gate = readiness(independent, allRows);
    const rows = allRows.flatMap((r) => (r.label ? [{ ...r, label: r.label }] : []));
    const reviewed = rows.filter(
      (r) => r.second && ['confirmed', 'disagreed', 'insufficient', 'unavailable'].includes(r.second),
    );
    const outcome = {
      before: metrics(reviewed.map((r) => ({ ...r, verdict: 'rejected' as const }))),
      after: metrics(reviewed),
      appeals: metrics(rows.filter((r) => r.appeal)),
      diverted: reviewed.reduce((n, r) => n + (r.verdict === 'suspicious' ? r.count : 0), 0),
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
      independent,
      blind,
      gate,
      outcome,
      comparison: compareShared(batches),
      real,
      total: deck.length,
      labeled: labels.size,
      uncertain: [...labels.values()].filter((v) => v === 'uncertain').length,
      next: next ? { sample: next.id, ...publicCase(next) } : null,
    };
  }

  async sample(user: string, input?: z.infer<typeof spotInput>) {
    if (!inPreview()) throw new NotFoundException();
    return input ? recordSpot(this.db, user, input) : nextSpot(this.db, user);
  }

  async blind(user: string, input: z.infer<typeof blindInput>) {
    if (!inPreview()) throw new NotFoundException();
    input = blindInput.parse(input);
    const saved = await this.db.execute(
      input.deferred
        ? sql`UPDATE calibration_labels SET label=${input.label},reviewer=${user},created_at=now()
          WHERE revision=${blindVersion} AND sample=${input.sample} AND label='uncertain' RETURNING sample`
        : sql`INSERT INTO calibration_labels(revision,sample,label,reviewer)
          VALUES(${blindVersion},${input.sample},${input.label},${user}) ON CONFLICT DO NOTHING RETURNING sample`,
    );
    if (!saved.rows.length) throw new ConflictException('這筆獨立案例已由其他人標註，請重新整理');
    return this.report();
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
  @Get('spot') sample(@Req() req: { user: { id: string } }) {
    return this.calibration.sample(req.user.id);
  }
  @Post('spot') record(
    @Req() req: { user: { id: string } },
    @Body(new ZodValidationPipe(spotInput)) dto: z.infer<typeof spotInput>,
  ) {
    return this.calibration.sample(req.user.id, dto);
  }
  @Post('blind') blind(
    @Req() req: { user: { id: string } },
    @Body(new ZodValidationPipe(blindInput)) dto: z.infer<typeof blindInput>,
  ) {
    return this.calibration.blind(req.user.id, dto);
  }
  @Post() label(
    @Req() req: { user: { id: string } },
    @Body(new ZodValidationPipe(annotation)) dto: z.infer<typeof annotation>,
  ) {
    return this.calibration.annotate(req.user.id, dto);
  }
}
