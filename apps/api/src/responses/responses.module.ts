import { TaskJourney } from '../growth/task-journey';
import { BusinessController } from './business';
import { PilotPasses } from './pilot-passes';
import { PilotController } from './pilot';
import { GrowthController } from '../growth/growth.controller';
import { Referrals } from '../growth/referrals';
import { Leads } from '../growth/leads';
import { LineAlerts } from '../growth/line-alerts';
import { MerchantController } from './merchant';
import { Module, forwardRef } from '@nestjs/common';
import { PublicTasksController, ResponsesController, TasksController } from './responses.controller';
import { EnterpriseController, EnterpriseService } from './enterprises';
import { PromotionsController, PromotionsService } from './promotions';
import { DraftDelivery, GuestDeliveryController } from './draft-delivery';
import { DraftReminderController, DraftReminders } from './draft-reminders';
import { FillDraftStore } from './fill-draft.store';
import { ResponsesService } from './responses.service';
import { AntiCheatService } from './anti-cheat.service';
import { QualityAuditService } from './quality-audit.service';
import { AppealsService } from './appeals.service';
import { ReputationService } from './reputation.service';
import { ExportService } from './export.service';
import { RespondentAssistantService } from './respondent-assistant.service';
import { WalletModule } from '../wallet/wallet.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SurveysModule } from '../surveys/surveys.module';
import { AiAuditModule } from '../ai-audit/ai-audit.module';
import { SpinModule } from '../spin/spin.module';

@Module({
  imports: [WalletModule, NotificationsModule, forwardRef(() => SurveysModule), AiAuditModule, SpinModule],
  controllers: [BusinessController, PilotPasses, PilotController, GrowthController, MerchantController, GuestDeliveryController, DraftReminderController, EnterpriseController, PromotionsController, ResponsesController, TasksController, PublicTasksController],
  providers: [
    Referrals, Leads, LineAlerts, TaskJourney,
    EnterpriseService,
    PromotionsService,
    FillDraftStore,
    DraftReminders,
    DraftDelivery,
    ResponsesService,
    AntiCheatService,
    QualityAuditService,
    AppealsService,
    ReputationService,
    ExportService,
    RespondentAssistantService,
  ],
  exports: [ResponsesService, QualityAuditService, AppealsService, ReputationService, ExportService],
})
export class ResponsesModule {}
