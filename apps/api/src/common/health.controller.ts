import { Controller, Get, Inject, HttpException, HttpStatus } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DB } from '../db';
import type { AppDb } from '../db';
import { RedisService } from './redis/redis.service';

interface DepCheck {
  status: 'up' | 'down' | 'disabled';
  latencyMs?: number;
  error?: string;
}

/**
 * Phase J / P4：健康檢查。
 *
 * - GET /health        → liveness：無 JWT、無 DB/Redis 依賴，永遠輕量回 200。
 *                        給 process 還活著的判斷（重啟用）。
 * - GET /ready         → readiness：檢查 DB(SELECT 1) + Redis(ping)。
 *                        任一 down → 503。給 LB / K8s 判斷「能否收流量」。
 *                        只有非正式 PGlite 未配置 Redis 時標記為 disabled。
 */
@Controller()
export class HealthController {
  private readonly startedAt = new Date();

  constructor(
    @Inject(DB) private readonly db: AppDb,
    private readonly redis: RedisService,
  ) {}

  @Get('health')
  check() {
    return {
      status: 'ok',
      uptime: Math.floor((Date.now() - this.startedAt.getTime()) / 1000),
      timestamp: new Date().toISOString(),
      env: process.env.NODE_ENV ?? 'development',
    };
  }

  @Get('ready')
  async ready() {
    const [db, redis] = await Promise.all([this.probe('db'), this.probe('redis')]);
    const ok = db.status === 'up' && redis.status !== 'down';

    const body = {
      status: ok ? 'ok' : 'error',
      checks: { db, redis },
      timestamp: new Date().toISOString(),
    };

    if (!ok) {
      throw new HttpException(body, HttpStatus.SERVICE_UNAVAILABLE);
    }
    return body;
  }

  private readonly active = new Map<'db' | 'redis', Promise<DepCheck>>();
  private readonly outstanding = new Map<'db' | 'redis', number>();

  private probe(kind: 'db' | 'redis'): Promise<DepCheck> {
    // Share the deadline as well as the request. A stalled query must not block later probes.
    const active = this.active.get(kind);
    if (active) return active;
    if ((this.outstanding.get(kind) ?? 0) >= 2) return Promise.resolve<DepCheck>({ status: 'down', error: 'timeout' });
    this.outstanding.set(kind, (this.outstanding.get(kind) ?? 0) + 1);
    const check = (kind === 'db' ? this.checkDb() : this.checkRedis()).finally(() => {
      const left = (this.outstanding.get(kind) ?? 1) - 1;
      if (left > 0) this.outstanding.set(kind, left);
      else this.outstanding.delete(kind);
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<DepCheck>((resolve) => {
      timer = setTimeout(() => resolve({ status: 'down', error: 'timeout' }), 3000);
    });
    const pending = Promise.race([check, deadline]).finally(() => {
      clearTimeout(timer);
      this.active.delete(kind);
    });
    this.active.set(kind, pending);
    return pending;
  }

  private async checkDb(): Promise<DepCheck> {
    const start = Date.now();
    try {
      await this.db.execute(sql`SELECT 1`);
      return { status: 'up', latencyMs: Date.now() - start };
    } catch {
      return { status: 'down', error: 'unavailable' };
    }
  }

  private async checkRedis(): Promise<DepCheck> {
    if (process.env.NODE_ENV !== 'production' && (process.env.USE_PG_MEM === 'true' || process.env.QUANWEN_PREVIEW === '1') && !this.redis.configured) {
      return { status: 'disabled' };
    }
    const start = Date.now();
    try {
      const up = await this.redis.ping();
      return up
        ? { status: 'up', latencyMs: Date.now() - start }
        : { status: 'down', error: this.redis.configured ? 'ping failed' : 'REDIS_URL not configured' };
    } catch {
      return { status: 'down', error: 'unavailable' };
    }
  }
}
