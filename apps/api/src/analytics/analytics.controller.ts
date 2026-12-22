import { Body, Controller, Get, Param, Patch, Query, Req, UseGuards, BadRequestException } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AnalyticsService } from './analytics.service';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';

@Controller('surveys')
@UseGuards(JwtAuthGuard)
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get(':id/analytics/power')
  power(@Param('id') id:string,@Req() req:Request,@Query('n') n:string,@Query('d') d:string,@Query('goal') goal:string) {
    return this.analytics.power(id,(req.user as AuthenticatedUser).id,Number(n),Number(d),Number(goal));
  }

  /**
   * GET /surveys/:id/analytics/descriptive?questionId=xxx
   * 取得評分題的描述統計（平均、中位數、眾數、標準差）
   * 若不傳 questionId，回傳所有評分題的統計
   */
  @Get(':id/analytics/descriptive')
  async getDescriptiveStats(
    @Param('id') surveyId: string,
    @Req() req: Request,
    @Query('questionId') questionId?: string,
  ) {
    const user = req.user as AuthenticatedUser;
    if (questionId) {
      return this.analytics.getDescriptiveStats(surveyId, user.id, questionId);
    }
    return this.analytics.getAllDescriptiveStats(surveyId, user.id);
  }

  /**
   * GET /surveys/:id/analytics/scale-reliability
   * 取得評分量表的 Cronbach's alpha 信度與逐題平均
   */
  @Get(':id/analytics/scale-reliability')
  async getScaleReliability(
    @Param('id') surveyId: string,
    @Req() req: Request,
    @Query('questionIds') questionIds?: string,
    @Query('reverseQuestionIds') reverseQuestionIds?: string,
  ) {
    const user = req.user as AuthenticatedUser;
    return this.analytics.getScaleReliability(
      surveyId,
      user.id,
      questionIds?.split(',').map((id) => id.trim()).filter(Boolean),
      reverseQuestionIds?.split(',').map((id) => id.trim()).filter(Boolean),
    );
  }

  /**
   * PATCH /surveys/:id/analytics/scale-settings
   * 保存量表反向題設定，後續分析預設沿用
   */
  @Patch(':id/analytics/scale-settings')
  async updateScaleSettings(
    @Param('id') surveyId: string,
    @Req() req: Request,
    @Body() body: { questionIds?: unknown; reverseQuestionIds?: unknown },
  ) {
    if (
      !Array.isArray(body.questionIds)
      || body.questionIds.some((id) => typeof id !== 'string')
      || !Array.isArray(body.reverseQuestionIds)
      || body.reverseQuestionIds.some((id) => typeof id !== 'string')
    ) {
      throw new BadRequestException('questionIds 與 reverseQuestionIds 必須是題目 ID 陣列');
    }
    const user = req.user as AuthenticatedUser;
    return this.analytics.updateScaleSettings(
      surveyId,
      user.id,
      [...new Set(body.questionIds)],
      [...new Set(body.reverseQuestionIds)],
    );
  }

  /**
   * GET /surveys/:id/analytics/cross-tab?questionA=xxx&questionB=yyy
   * 兩個單選題的交叉分析表 + Cramér's V
   */
  @Get(':id/analytics/cross-tab')
  async getCrossTab(
    @Param('id') surveyId: string,
    @Req() req: Request,
    @Query('questionA') questionA?: string,
    @Query('questionB') questionB?: string,
  ) {
    if (!questionA || !questionB) {
      throw new BadRequestException('必須提供 questionA 和 questionB 參數');
    }
    const user = req.user as AuthenticatedUser;
    return this.analytics.getCrossTab(surveyId, user.id, questionA, questionB);
  }

  /**
   * GET /surveys/:id/analytics/nps?questionId=xxx
   * NPS 淨推薦值（評分題轉 NPS）
   */
  @Get(':id/analytics/nps')
  async getNps(
    @Param('id') surveyId: string,
    @Req() req: Request,
    @Query('questionId') questionId?: string,
  ) {
    if (!questionId) {
      throw new BadRequestException('必須提供 questionId 參數');
    }
    const user = req.user as AuthenticatedUser;
    return this.analytics.getNps(surveyId, user.id, questionId);
  }

  /**
   * GET /surveys/:id/analytics/correlation?questionA=xxx&questionB=yyy
   * 兩個評分題的 Pearson 相關係數
   */
  @Get(':id/analytics/correlation')
  async getCorrelation(
    @Param('id') surveyId: string,
    @Req() req: Request,
    @Query('questionA') questionA?: string,
    @Query('questionB') questionB?: string,
  ) {
    if (!questionA || !questionB) {
      throw new BadRequestException('必須提供 questionA 和 questionB 參數');
    }
    const user = req.user as AuthenticatedUser;
    return this.analytics.getCorrelation(surveyId, user.id, questionA, questionB);
  }

  /**
   * GET /surveys/:id/analytics/segmentation?k=3
   * 回答者分群分析
   */
  @Get(':id/analytics/segmentation')
  async getSegmentation(
    @Param('id') surveyId: string,
    @Req() req: Request,
    @Query('k') k?: string,
  ) {
    const user = req.user as AuthenticatedUser;
    return this.analytics.getSegmentation(surveyId, user.id, k === undefined ? 3 : Number(k));
  }

  /**
   * GET /surveys/:id/analytics/group-comparison?ratingQuestionId=xxx&groupQuestionId=yyy
   * 差異性分析：依單選題分組比較評分題平均（t 檢定 / 單因子 ANOVA）
   */
  @Get(':id/analytics/group-comparison')
  async getGroupComparison(
    @Param('id') surveyId: string,
    @Req() req: Request,
    @Query('ratingQuestionId') ratingQuestionId?: string,
    @Query('groupQuestionId') groupQuestionId?: string,
  ) {
    if (!ratingQuestionId || !groupQuestionId) {
      throw new BadRequestException('必須提供 ratingQuestionId 和 groupQuestionId 參數');
    }
    const user = req.user as AuthenticatedUser;
    return this.analytics.getGroupComparison(surveyId, user.id, ratingQuestionId, groupQuestionId);
  }

  /**
   * GET /surveys/:id/analytics/regression?dependentId=xxx&independentIds=a,b,c
   * 複迴歸：以多個評分題預測一個評分題
   */
  @Get(':id/analytics/regression')
  async getRegression(
    @Param('id') surveyId: string,
    @Req() req: Request,
    @Query('dependentId') dependentId?: string,
    @Query('independentIds') independentIds?: string,
  ) {
    if (!dependentId || !independentIds) {
      throw new BadRequestException('必須提供 dependentId 和 independentIds 參數');
    }
    const user = req.user as AuthenticatedUser;
    return this.analytics.getRegression(
      surveyId,
      user.id,
      dependentId,
      independentIds.split(',').map((id) => id.trim()).filter(Boolean),
    );
  }
}
