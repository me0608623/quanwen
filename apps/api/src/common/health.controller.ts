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
    const [db, redis] = await Promise.all([this.checkDb(), this.checkRedis()]);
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

  private async checkDb(): Promise<DepCheck> {
    const start = Date.now();
    try {
      await this.db.execute(sql`SELECT 1`);
      return { status: 'up', latencyMs: Date.now() - start };
    } catch (err) {
      return { status: 'down', error: (err as Error)?.message ?? 'unknown' };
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
    } catch (err) {
      return { status: 'down', error: (err as Error)?.message ?? 'unknown' };
    }
  }
}
