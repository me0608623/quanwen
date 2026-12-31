'use client';

import { onlineManager, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { preferredSlot, type ResultModel, type SurveyModel } from '@/lib/survey-models';
import { api } from '@/lib/api';
import { OfflineSurveySaveError, OfflineSurveyStatusError } from '@/lib/extract-error';

// ─── AI Insights ──────────────────────────────────────────────────────────────

export type ReportType = 'simple' | 'detailed';

type InsightOptions = { reportType: ReportType; model: SurveyModel };

function insightKey(surveyId: string, options: InsightOptions) {
  return ['surveys', surveyId, 'ai-insights-saved', options.reportType, options.model] as const;
}

export interface SurveyAiInsights {
  requestedModel?: SurveyModel;
  model?: ResultModel;
  fallbackReason?: 'low_sample' | 'unavailable' | 'no_data';
  reportType: ReportType;
  summary: string;
  keyFindings: string[];
  concerns: string[];
  recommendations: string[];
  // detailed 報告才有：
  questionBreakdown?: Array<{ question: string; insight: string }>;
  crossFindings?: string[];
  methodology?: string;
  sampleSize: number;
  generatedAt: string;
}

export interface AiUsageSnapshot {
  tier: 'free' | 'vip' | 'vvip';
  limits: {
    optimizeSurvey: number;
    generateQuestions: number;
    analyzeResponses: number;
  };
  used: {
    optimizeSurvey: number;
    generateQuestions: number;
    analyzeResponses: number;
  };
  remaining: {
    optimizeSurvey: number;
    generateQuestions: number;
    analyzeResponses: number;
  };
}

export function useAiUsage(enabled = true) {
  return useQuery<AiUsageSnapshot>({
    queryKey: ['user', 'ai-usage'],
    queryFn: async () => {
      const { data } = await api.get<AiUsageSnapshot>('/user/usage');
      return data;
    },
    enabled,
    staleTime: 30_000,
  });
}

/**
 * 讀取已保存的 AI 分析報告（DB 持久化，不耗 AI 額度）。
 * 未生成過 → report 為 null。
 */
export function useSavedAiInsights(surveyId: string, options: InsightOptions, enabled = true) {
  return useQuery<{ report: SurveyAiInsights | null; generatedAt?: string }>({
    queryKey: insightKey(surveyId, options),
    queryFn: async () => {
      const { data } = await api.get<{ report: SurveyAiInsights | null; generatedAt?: string }>(
        '/ai/analyze-responses/saved',
        { params: { surveyId, ...options } },
      );
      return data;
    },
    enabled: enabled && !!surveyId,
    staleTime: 60 * 1000,
  });
}

// The server may have committed the change before the response was lost.
export function isMutationOutcomeUnknown(error: unknown): boolean {
  const failure = error as { code?: string; response?: { status?: number } } | null;
  if (failure?.response) return [502, 503, 504].includes(failure.response.status ?? 0);
  return ['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT'].includes(failure?.code ?? '');
}

/** 生成（或重新生成）AI 分析報告 — 耗 1 次 AI 額度，成功後後端會持久化 */
export function useGenerateAiInsights(surveyId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (options: InsightOptions) => {
      const { data } = await api.post<SurveyAiInsights & { persisted: boolean }>(
        '/ai/analyze-responses',
        { surveyId, ...options },
        { timeout: 120_000 },
      );
      return data;
    },
    onError: (error, options) => {
      if (isMutationOutcomeUnknown(error)) {
        void queryClient.invalidateQueries({ queryKey: ['user', 'ai-usage'] });
      } else if ((error as { response?: { status?: number } })?.response?.status !== 409) return;
      void queryClient.invalidateQueries({ queryKey: ['surveys',surveyId,'ai-history',options.reportType] });
      // The result may have switched models. Refresh active readers without resubmitting.
      return queryClient.invalidateQueries({
        queryKey: ['surveys', surveyId, 'ai-insights-saved', options.reportType],
      });
    },
    onSuccess: (data, options) => {
      queryClient.invalidateQueries({ queryKey: ['user', 'ai-usage'] });
      if (!data.persisted) return;
      void queryClient.invalidateQueries({ queryKey: ['surveys',surveyId,'ai-history',options.reportType] });
      queryClient.setQueryData(insightKey(surveyId, { ...options, model: preferredSlot(data.model, options.model) }), {
        report: data,
        generatedAt: data.generatedAt,
      });
    },
  });
}

// ─── Types ────────────────────────────────────────────────────────────────────

export interface QuestionOption {
  id?: string;
  label: string;
  sortOrder: number;
}

export interface SurveyQuestion {
  id?: string;
  type: 'single_choice' | 'multiple_choice' | 'text' | 'rating' | 'matrix';
  title: string;
  description?: string;
  sortOrder: number;
  isRequired: boolean;
  config?: Record<string, unknown>;
  options?: QuestionOption[];
  // QUA-279: 題目圖片
  imageUrl?: string;
}

export interface AudienceCriteria {
  ageRange?: string[];
  gender?: string[];
  region?: string[];
  districts?: string[];
  near?: {address:string;lat:number;lng:number;radiusKm:1|3|5};
  occupation?: string[];
  industry?: string[];
  education?: string[];
  minReputationScore?: number;
  // Phase G.6
  requiredTagIds?: string[];
  tagMatchMode?: 'any' | 'all';
}

/**
 * Phase G.1: 跳題邏輯
 * 存在 question.config.skipLogic：
 *   - selectedOptionId: 受試者選了哪個 option 就觸發
 *   - skipToQuestionIndex: 跳到第 N 題（sortOrder）
 *   - skipToEnd: true 代表直接結束問卷
 */
export interface SkipLogicRule {
  metric?: number;
  threshold?: number;
  hasFile?: boolean;
  selectedOptionId?: string;     // for single_choice
  ratingOperator?: 'eq' | 'gte' | 'lte';
  selectedRating?: number;       // for rating
  skipToQuestionIndex?: number;  // sortOrder of target
  skipToEnd?: boolean;
}

export type SurveyCategory =
  | 'consumer'
  | 'academic'
  | 'wellness'
  | 'workplace'
  | 'lifestyle'
  | 'tech'
  | 'social'
  | 'education'
  | 'finance'
  | 'other';

export const SURVEY_CATEGORY_LABELS: Record<SurveyCategory, string> = {
  consumer:  '消費者調查',
  academic:  '學術研究',
  wellness:  '健康健身',
  workplace: '職場工作',
  lifestyle: '生活風格',
  tech:      '科技產品',
  social:    '社會議題',
  education: '教育學習',
  finance:   '金融投資',
  other:     '其他',
};

export type DeadlineTier = 'standard' | 'express' | 'urgent' | 'critical';

export const DEADLINE_TIER_OPTIONS: Array<{
  value: DeadlineTier;
  label: string;
  days: number;
  multiplier: number;
  hint: string;
}> = [
  { value: 'standard', label: '標準 (14天)',  days: 14, multiplier: 1.00, hint: '基準費率' },
  { value: 'express',  label: '快速 (7天)',   days: 7,  multiplier: 1.20, hint: '+20% 獎勵' },
  { value: 'urgent',   label: '緊急 (3天)',   days: 3,  multiplier: 1.50, hint: '+50% 獎勵' },
  { value: 'critical', label: '超急 (24小時)', days: 1,  multiplier: 1.75, hint: '+75% 獎勵，完整開放 24 小時未達標全退' },
];

export interface SurveyTheme {
  cards?: number[];
  social?: import('@/components/paper-friends').Social;
  scratchCard?: 'jade' | 'rose';
  accentColor?: string;
  backgroundColor?: string;
  fontFamily?: 'sans' | 'serif' | 'rounded';
}

export interface Survey {
  id: string;
  title: string;
  description?: string;
  theme?: SurveyTheme | null;
  status: 'draft' | 'pending_review' | 'published' | 'paused' | 'closed' | 'rejected';
  type?: 'standard' | 'mutual';
  category?: SurveyCategory | null;
  aiReviewEnabled?: boolean;
  aiReviewModel?: SurveyModel | null;
  externalUrl?: string | null;
  estimatedMinutes?: number | null;
  rewardPoints: number;
  isBrandSurvey?: boolean;
  couponTitle?: string | null;
  couponExpiresAt?: string | null;
  rewardMode?: 'fixed' | 'lottery';
  lotteryCoinAmount?:number|null;
  lotteryPrize?: string | null;
  lotteryWinnerCount?: number | null;
  lotteryDrawMode?: 'when_full' | 'scheduled' | 'manual' | null;
  lotteryDrawAt?: string | null;
  lotteryDrawnAt?: string | null;
  lotteryTermsAccepted?: boolean;
  lotteryTermsAcceptedAt?: string | null;
  baseRewardPoints?: number;
  deadlineTier?: DeadlineTier;
  targetCount: number;
  completedCount: number;
  expiresAt?: string;
  isAnonymous: boolean;
  aiScore?: number;
  aiRejectReason?: string;
  audienceCriteria?: AudienceCriteria | null;
  // QUA-279: 封面圖片
  coverImageUrl?: string | null;
  // 歡迎頁（作答第一頁）可插入的多張圖片，依序顯示
  welcomeImages?: string[];
  // 結束設定（感謝頁面）：自訂文字 / 圖片 / 完成後導向連結
  thankYouMessage?: string | null;
  thankYouImages?: string[];
  thankYouRedirectUrl?: string | null;
  // QUA-201: Scheduled publish and auto-close
  scheduledPublishAt?: string | null;
  autoCloseAt?: string | null;
  autoCloseAfterN?: number | null;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
  logicRules?: import('../../../../packages/shared-types/survey-routing').BranchRule[];
  questions: SurveyQuestion[];
}

export interface SurveyLotterySummary {
  pool?:{total:number;paid:number|null;refunded:number|null;commitment:string;settledAt:string|null}|null;
  surveyId: string;
  rewardMode: 'lottery';
  prize: string;
  winnerCount: number;
  drawMode: 'when_full' | 'scheduled' | 'manual';
  drawAt?: string | null;
  drawnAt?: string | null;
  drawSeed?: string | null;
  eligibleDigest?: string | null;
  drawAuditVerified?: boolean | null;
  creatorObligationNotifiedAt?: string | null;
  completedCount: number;
  targetCount: number;
  participantCount: number;
  notifiedParticipantCount: number;
  actualWinnerCount: number;
  fulfillmentDueAt?: string | null;
  winners: Array<{
    id: string;
    fulfillmentStatus: 'pending' | 'notified' | 'verified';
    fulfillmentNote?: string | null;
    fulfilledAt?: string | null;
    fulfillmentNotifiedAt?: string | null;
    platformVerifiedAt?: string | null;
    platformNote?: string | null;
    platformIntervenedAt?: string | null;
    platformInterventionNote?: string | null;
    platformInterventionHistory?: LotteryPlatformIntervention[];
    recipientStatus: 'awaiting_delivery' | 'received' | 'issue_reported';
    recipientConfirmedAt?: string | null;
    recipientIssueNote?: string | null;
    recipientIssueReportedAt?: string | null;
  }>;
}

export interface LotteryPlatformIntervention {
  intervenedAt: string;
  adminId: string;
  reason: 'winner_issue' | 'fulfillment_overdue';
  note: string;
}

export interface AiDraftResult {
  requestedModel?: SurveyModel;
  model: ResultModel;
  title: string;
  description?: string;
  questions: SurveyQuestion[];
  // Phase II.12: normalize 過程的自動調整提醒（如「選項不足已改開放題」）
  notes?: string[];
}

// ─── Queries ──────────────────────────────────────────────────────────────────

export function useMySurveys() {
  return useQuery<Survey[]>({
    queryKey: ['surveys', 'mine'],
    queryFn: async () => {
      const { data } = await api.get('/surveys');
      return data;
    },
    staleTime: 30_000,
  });
}

export function useSurvey(id: string) {
  return useQuery<Survey>({
    queryKey: ['surveys', id],
    queryFn: async () => {
      const { data } = await api.get(`/surveys/${id}`);
      return data;
    },
    enabled: !!id,
    staleTime: 10_000,
  });
}

export function useSurveyLottery(id: string, enabled = true) {
  return useQuery<SurveyLotterySummary>({
    queryKey: ['surveys', id, 'lottery'],
    queryFn: async () => {
      const { data } = await api.get<SurveyLotterySummary>(`/surveys/${id}/lottery`);
      return data;
    },
    enabled: enabled && !!id,
    staleTime: 30_000,
  });
}

export function useDrawSurveyLottery(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data } = await api.post<SurveyLotterySummary>(`/surveys/${id}/lottery/draw`);
      return data;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(['surveys', id, 'lottery'], data);
    },
  });
}

export function useFulfillSurveyLottery(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (note: string) => {
      const { data } = await api.post<SurveyLotterySummary>(`/surveys/${id}/lottery/fulfill`, { note });
      return data;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(['surveys', id, 'lottery'], data);
    },
  });
}

export function useFulfillSurveyLotteryWinner(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ resultId, note }: { resultId: string; note: string }) => {
      const { data } = await api.post<SurveyLotterySummary>(
        `/surveys/${id}/lottery/winners/${resultId}/fulfill`,
        { note },
      );
      return data;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(['surveys', id, 'lottery'], data);
    },
  });
}

// ─── Mutations ────────────────────────────────────────────────────────────────

// A queued mutation could submit stale edits or replay a dismissed confirmation.
const immediateWriteOptions = { networkMode: 'always', retry: false } as const;
const surveyOffline = () => !onlineManager.isOnline() || (typeof navigator !== 'undefined' && navigator.onLine === false);

export function useCreateSurvey() {
  const queryClient = useQueryClient();

  return useMutation({
    ...immediateWriteOptions,
    mutationFn: async (dto: Partial<Survey> & { questions?: SurveyQuestion[]; editorVersion?: number; editorRevision?: string }) => {
      if (surveyOffline()) throw new OfflineSurveySaveError();
      const { data } = await api.post<Survey>('/surveys', dto);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['surveys', 'mine'] });
    },
  });
}

export function useUpdateSurvey(id: string) {
  const queryClient = useQueryClient();

  return useMutation({
    ...immediateWriteOptions,
    mutationFn: async (dto: Partial<Survey> & { questions?: SurveyQuestion[]; editorVersion?: number; editorRevision?: string }) => {
      if (surveyOffline()) throw new OfflineSurveySaveError();
      const { data } = await api.patch<Survey>(`/surveys/${id}`, dto);
      return data;
    },
    onSuccess: (data) => {
      // A background read started before the save can still return the old survey.
      const key = ['surveys', id];
      void queryClient.cancelQueries({ queryKey: key, exact: true });
      queryClient.setQueryData(key, data);
      queryClient.invalidateQueries({ queryKey: ['surveys', 'mine'] });
    },
  });
}

type PublishTarget = string | { id: string; editorRevision: string };

async function changeSurveyStatus(action: 'publish' | 'pause' | 'close', target: PublishTarget) {
  if (surveyOffline()) {
    throw new OfflineSurveyStatusError();
  }
  // Re-listing a paused survey uses the original bodyless request.
  const { data } = typeof target === 'string'
    ? await api.post(`/surveys/${target}/${action}`)
    : await api.post(`/surveys/${target.id}/${action}`, { editorRevision: target.editorRevision });
  return data;
}

export function usePublishSurvey() {
  const queryClient = useQueryClient();

  return useMutation({
    ...immediateWriteOptions,
    mutationFn: (target: PublishTarget) => changeSurveyStatus('publish', target),
    onSuccess: (_data, target) => {
      const id = typeof target === 'string' ? target : target.id;
      queryClient.invalidateQueries({ queryKey: ['surveys', id] });
      queryClient.invalidateQueries({ queryKey: ['surveys', 'mine'] });
      return queryClient.invalidateQueries({ queryKey: ['wallet'] });
    },
  });
}

export function usePauseSurvey() {
  const queryClient = useQueryClient();

  return useMutation({
    ...immediateWriteOptions,
    mutationFn: (id: string) => changeSurveyStatus('pause', id),
    onSuccess: (_data, id) => {
      queryClient.invalidateQueries({ queryKey: ['surveys', id] });
      queryClient.invalidateQueries({ queryKey: ['surveys', 'mine'] });
    },
  });
}

export function useCloseSurvey() {
  const queryClient = useQueryClient();

  return useMutation({
    ...immediateWriteOptions,
    mutationFn: (id: string) => changeSurveyStatus('close', id),
    onSuccess: (_data, id) => {
      queryClient.invalidateQueries({ queryKey: ['surveys', id] });
      queryClient.invalidateQueries({ queryKey: ['surveys', 'mine'] });
      return queryClient.invalidateQueries({ queryKey: ['wallet'] });
    },
  });
}

export function useDuplicateSurvey() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await api.post<Survey>(`/surveys/${id}/duplicate`);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['surveys', 'mine'] });
    },
  });
}

export function useDeleteSurvey() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/surveys/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['surveys', 'mine'] });
    },
  });
}

export function useAiDraft() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (dto: {
      model: SurveyModel;
      topic: string;
      purpose?: string;
      questionCount?: number;
      language?: string;
      targetAudience?: string;
      preferredTypes?: Array<'single_choice' | 'multiple_choice' | 'text' | 'rating'>;
      // Phase II.15: 逐題型題數(含學術量表變體)
      typeSpecs?: Array<{
        type:
          | 'single_choice'
          | 'multiple_choice'
          | 'text'
          | 'rating'
          | 'scale_agreement'
          | 'scale_frequency';
        count: number;
      }>;
      avoidTitles?: string[];
    }) => {
      const { data } = await api.post<AiDraftResult>(
        '/ai/generate-questions',
        {
          questionCount: 8,
          language: 'zh-TW',
          ...dto,
        },
        { timeout: 120_000 }, // AI 生成較慢,給足時間;逾時轉成錯誤而非無限轉圈
      );
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['user', 'ai-usage'] });
    },
  });
}

// Phase II.14: 單題重生
export interface RegenerateQuestionResult {
  requestedModel?: SurveyModel;
  model: ResultModel;
  question: SurveyQuestion;
  notes: string[];
}

export function useRegenerateQuestion() {
  return useMutation({
    mutationFn: async (dto: {
      model: SurveyModel;
      topic: string;
      purpose?: string;
      currentTitle: string;
      otherTitles?: string[];
      direction?: string;
      preferredType?: 'single_choice' | 'multiple_choice' | 'text' | 'rating';
    }) => {
      const { data } = await api.post<RegenerateQuestionResult>(
        '/surveys/ai-regenerate-question',
        { otherTitles: [], ...dto },
        { timeout: 120_000 },
      );
      return data;
    },
  });
}

export interface TrendPoint {
  date: string;
  count: number;
}

export function useSurveyTrend(surveyId: string) {
  return useQuery<TrendPoint[]>({
    queryKey: ['surveys', surveyId, 'trend'],
    queryFn: async () => {
      const { data } = await api.get(`/surveys/${surveyId}/trend`);
      return data;
    },
    enabled: !!surveyId,
    staleTime: 60_000,
  });
}

export interface BudgetCheck {
  guarantee?:{allowed:boolean;reason:string;maxTarget:number|null;perSurvey:number;perOwner:number;candidatesPerSlot:number};
  sufficient: boolean;
  walletBalance: number;
  requiredAmount: number;
}

export function useBudgetCheck(surveyId: string, enabled = true) {
  return useQuery<BudgetCheck>({
    queryKey: ['surveys', surveyId, 'budget-check'],
    queryFn: async () => {
      const { data } = await api.get(`/surveys/${surveyId}/budget-check`);
      return data;
    },
    enabled: enabled && !!surveyId,
    staleTime: 10_000,
  });
}

// ─── Surveyor Assistant (AI next-step recommendation) ────────────────────────

export interface AssistantRecommendation {
  primaryAction: {
    label: string;
    surveyId?: string;
    surveyTitle?: string;
    reason: string;
  };
  insights: string[];
  alerts: Array<{
    severity: 'info' | 'warning';
    message: string;
    surveyId?: string;
  }>;
  generatedAt: string;
}

export function useSurveyorAssistant(enabled = false) {
  return useQuery<AssistantRecommendation>({
    queryKey: ['surveys', 'assistant'],
    queryFn: async () => {
      const { data } = await api.get<AssistantRecommendation>('/surveys/assistant');
      return data;
    },
    enabled,
    staleTime: 5 * 60 * 1000,
    retry: 0,
  });
}

// ─── Text Question Sentiment ────────────────────────────────────────────────

export interface TextSentimentResult {
  question: string;
  sampleSize: number;
  positive: number;
  neutral: number;
  negative: number;
  themes: Array<{
    label: string;
    frequency: 'high' | 'medium' | 'low';
    examples: string[];
  }>;
  generatedAt: string;
}

// ─── Respondents (anonymized tokens) ────────────────────────────────────────

export interface Respondent {
  anonymousToken: string;
  status: string;
  submittedAt: string | null;
  fillDurationSeconds: number | null;
  qualityScore: number | null;
}

export interface RespondentsPage {
  total: number;
  page: number;
  pageSize: number;
  respondents: Respondent[];
}

export function useRespondents(surveyId: string, page = 1, pageSize = 20) {
  return useQuery<RespondentsPage>({
    queryKey: ['surveys', surveyId, 'respondents', page, pageSize],
    refetchInterval: ({ state }) =>
      state.dataUpdateCount < 20 && state.data?.respondents.some(r => r.qualityScore === null && r.status !== 'rejected')
        ? 5000 : false,
    queryFn: async () => {
      const { data } = await api.get<RespondentsPage>(
        `/surveys/${surveyId}/respondents?page=${page}&pageSize=${pageSize}`,
      );
      return data;
    },
    enabled: !!surveyId,
    staleTime: 30_000,
  });
}

export function useQuestionSentiment(surveyId: string, questionId: string, enabled = false) {
  return useQuery<TextSentimentResult>({
    queryKey: ['surveys', surveyId, 'sentiment', questionId],
    queryFn: async () => {
      const { data } = await api.get<TextSentimentResult>(`/surveys/${surveyId}/questions/${questionId}/sentiment`);
      return data;
    },
    enabled: enabled && !!surveyId && !!questionId,
    staleTime: 5 * 60 * 1000,
    retry: 0,
  });
}

// ─── AI Improve Suggestion ──────────────────────────────────────────────────

export interface SurveyImproveResult {
  model?: ResultModel;
  requestedModel?: SurveyModel;
  overallScore: number;
  strengths: string[];
  weaknesses: Array<{
    questionIndex: number;
    issue: string;
    suggestion: string;
  }>;
  missingTypes: string[];
  wordingTips: string[];
}

export function useSurveyAiImprove(surveyId: string, enabled = false) {
  return useQuery<SurveyImproveResult>({
    queryKey: ['surveys', surveyId, 'ai-improve'],
    queryFn: async () => {
      const { data } = await api.post<SurveyImproveResult>(
        '/ai/optimize-survey',
        { surveyId },
        { timeout: 120_000 },
      );
      return data;
    },
    enabled: enabled && !!surveyId,
    staleTime: 5 * 60 * 1000,
    retry: 0,
  });
}

// ─── Phase 4: 設計階段反作弊輔助 ─────────────────────────────────────────

export interface AttentionCheckSuggestion {
  insertAfterIndex: number;
  question: {
    type: 'single_choice' | 'text';
    title: string;
    options?: Array<{ label: string }>;
    correctValue: string;
    kind: 'instruction' | 'common_sense' | 'arithmetic' | 'situational';
    reasoning: string;
  };
}

export interface AntiCheatSuggestionResult {
  requestedModel?: SurveyModel;
  model?: ResultModel | 'local-checks';
  checks: AttentionCheckSuggestion[];
  note?: string;
}

export function useAntiCheatSuggestions(surveyId: string) {
  return useMutation({
    mutationFn: async (model: SurveyModel | 'local') => {
      const { data } = await api.get<AntiCheatSuggestionResult>(
        `/surveys/${surveyId}/ai-design/anti-cheat`,
        { params: model === 'local' ? { source: 'local' } : { model }, timeout: 30_000 },
      );
      return data;
    },
    retry: false,
  });
}

export interface PreReviewRedFlag {
  severity: 'high' | 'medium' | 'low';
  issue: string;
  questionIndex: number | null;
  suggestedFix: string;
}

export interface PreReviewResult {
  requestedModel?: SurveyModel;
  model: ResultModel;
  decision: 'approve' | 'approve_with_changes' | 'reject';
  score: number;
  redFlags: PreReviewRedFlag[];
  warnings: string[];
  compliments: string[];
  estimatedCompletionRate: number;
  hasAntiCheatMechanism: boolean;
  summaryForSurveyor: string;
}

export function usePreReview(surveyId: string) {
  return useMutation({
    mutationFn: async (model: SurveyModel) => {
      const { data } = await api.get<PreReviewResult>(
        `/surveys/${surveyId}/ai-design/pre-review`,
        { params: { model }, timeout: 120_000 },
      );
      return data;
    },
    retry: false,
  });
}

// ─── Survey Import (QUA-236 / QUA-239) ──────────────────────────────────────

export interface ImportTemplate {
  survey: {
    title: string;
    description?: string;
    type: 'standard' | 'mutual';
    externalUrl?: string | null;
    rewardPoints: number;
    questions: {
      type: string; title: string; isRequired: boolean; description?: string;
      options?: { label: string }[]; config?: Record<string, unknown>;
    }[];
  };
}

export interface ImportResult {
  template?: ImportTemplate;
  id: string;
  status: string;
  questionsCount: number;
  warnings: string[];
}

export interface GoogleFormsImportResult extends ImportResult {
  skippedFromSource: { type: string; title: string }[];
}

export function useImportJson(action: 'preview' | 'draft' = 'preview') {
  const qc = useQueryClient();
  return useMutation<ImportResult, Error, Record<string, unknown>>({
    onSuccess: () => { if (action === 'draft') void qc.invalidateQueries({queryKey:['surveys']}); },
    mutationFn: async (surveyJson) => {
      const { data } = await api.post<{ success: boolean; data: ImportResult }>(action === 'draft' ? '/surveys/import?rights=template-v1&action=draft' : '/surveys/import/preview?rights=template-v1', surveyJson);
      return data.data;
    },
  });
}

export function useImportXlsx() {
  return useMutation<ImportResult, Error, File>({
    mutationFn: async (file) => {
      const form = new FormData();
      form.append('file', file);
      const { data } = await api.post<{ success: boolean; data: ImportResult }>('/surveys/import/preview/xlsx?rights=template-v1', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return data.data;
    },
  });
}

export function useImportGoogleForms() {
  return useMutation<GoogleFormsImportResult, Error, { url?: string; html?: string }>({
    mutationFn: async (payload) => {
      const { data } = await api.post<{ success: boolean; data: GoogleFormsImportResult }>(
        '/surveys/import/preview/google-forms?rights=template-v1',
        payload,
      );
      return data.data;
    },
  });
}

export function useImportCsv() {
  return useMutation<ImportResult, Error, File>({
    mutationFn: async (file) => {
      const form = new FormData();
      form.append('file', file);
      const { data } = await api.post<{ success: boolean; data: ImportResult }>(
        '/surveys/import/preview/csv?rights=template-v1',
        form,
        { headers: { 'Content-Type': 'multipart/form-data' } },
      );
      return data.data;
    },
  });
}

export function useImportPdf() {
  return useMutation<ImportResult, Error, File>({
    mutationFn: async (file) => {
      const form = new FormData();
      form.append('file', file);
      const { data } = await api.post<{ success: boolean; data: ImportResult }>(
        '/surveys/import/preview/pdf?rights=template-v1',
        form,
        { headers: { 'Content-Type': 'multipart/form-data' } },
      );
      return data.data;
    },
  });
}

export function useImportGoogleSheets() {
  return useMutation<ImportResult, Error, { url: string; gid?: string }>({
    mutationFn: async (payload) => {
      const { data } = await api.post<{ success: boolean; data: ImportResult }>(
        '/surveys/import/preview/google-sheets?rights=template-v1',
        payload,
      );
      return data.data;
    },
  });
}

export function useImportSurveyCake() {
  return useMutation<
    ImportResult,
    Error,
    { json?: Record<string, unknown>; url?: string }
  >({
    mutationFn: async (payload) => {
      const { data } = await api.post<{ success: boolean; data: ImportResult }>(
        '/surveys/import/preview/surveycake?rights=template-v1',
        payload,
      );
      return data.data;
    },
  });
}

export function useDownloadXlsxTemplate() {
  return useMutation<Blob, Error, void>({
    mutationFn: async () => {
      const { data } = await api.get('/surveys/template/xlsx', { responseType: 'blob' });
      return data;
    },
  });
}
