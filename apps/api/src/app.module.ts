import { ExternalModule } from './external/external.module';
import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { AppThrottlerGuard } from './common/throttler/app-throttler.guard';
import { DatabaseModule } from './db';
import { SystemConfigModule } from './system-config/system-config.module';
import { CommonModule } from './common/common.module';
import { RedisModule } from './common/redis/redis.module';
import { RedisThrottlerStorage } from './common/throttler/redis-throttler.storage';
import { AuthModule } from './auth/auth.module';
import { TagsModule } from './tags/tags.module';
import { ProfileModule } from './profile/profile.module';
import { SurveysModule } from './surveys/surveys.module';
import { ResponsesModule } from './responses/responses.module';
import { NotificationsModule } from './notifications/notifications.module';
import { AdminModule } from './admin/admin.module';
import { WalletModule } from './wallet/wallet.module';
import { KycModule } from './kyc/kyc.module';
import { PointShopModule } from './point-shop/point-shop.module';
import { MutualModule } from './mutual/mutual.module';
import { SpinModule } from './spin/spin.module';
import { ImportAppealsModule } from './surveys/import-appeals.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { AiModule } from './ai/ai.module';
import { UploadModule } from './common/upload/upload.module';
import { ScheduleModule } from '@nestjs/schedule';

@Module({
  imports: [
    DatabaseModule,
    ...(process.env.QUANWEN_PREVIEW === '1' || process.env.USE_PG_MEM === 'true' ? [ExternalModule] : []),
    SystemConfigModule,
    CommonModule,
    RedisModule,
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot({
      throttlers: [
        { name: 'short', ttl: 1000, limit: 10 },
        { name: 'medium', ttl: 60_000, limit: 100 },
      ],
      // E2E/test environments run many seeded-account logins from the same localhost IP.
      // Production keeps rate limiting unless DISABLE_RATE_LIMIT is explicitly set.
      skipIf: () =>
        process.env.DISABLE_RATE_LIMIT === 'true' ||
        process.env.USE_PG_MEM === 'true' ||
        process.env.NODE_ENV === 'test',
      storage: new RedisThrottlerStorage(process.env.REDIS_URL),
    }),
    AuthModule,
    TagsModule,
    ProfileModule,
    SurveysModule,
    ResponsesModule,
    NotificationsModule,
    AdminModule,
    WalletModule,
    KycModule,
    PointShopModule,
    MutualModule,
    SpinModule,
    ImportAppealsModule,
    AnalyticsModule,
    AiModule,
    UploadModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
})
export class AppModule {}
