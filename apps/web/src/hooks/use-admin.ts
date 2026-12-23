'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { z } from 'zod';

export interface PlatformStats {
  totalUsers: number;
  totalSurveyors: number;
  totalRespondents: number;
  surveyCounts: {
    draft: number;
    pending_review: number;
    published: number;
    paused: number;
    closed: number;
    rejected: number;
  };
  totalResponses: number;
  suspiciousResponses: number;
  platformRevenue: number;
  platformRevenueThisMonth: number;
  mutualCounts?: Partial<Record<
    'waiting' | 'matched' | 'a_done' | 'b_done' | 'both_done' | 'expired' | 'cancelled',
    number
  >>;
  mutualTotal?: number;
}

export interface AdminSurvey {
  id: string;
  title: string;
  surveyorId: string;
  status: string;
  aiScore: number | null;
  createdAt: string;
  publishedAt: string | null;
  questionCount: number;
}

export interface LotteryObligation {
  id: string;
  surveyId: string;
  surveyTitle: string;
  surveyorId: string;
  respondentId: string;
  prize: string;
  fulfillmentStatus: 'pending' | 'notified' | 'verified';
  fulfillmentNote: string | null;
  fulfilledAt: string | null;
  fulfillmentNotifiedAt: string | null;
  platformVerifiedAt: string | null;
  platformNote: string | null;
  platformVerifiedNotifiedAt: string | null;
  platformIntervenedAt: string | null;
  platformInterventionNote: string | null;
  platformInterventionNotifiedAt: string | null;
  platformInterventionHistory: LotteryPlatformIntervention[];
  recipientStatus: 'awaiting_delivery' | 'received' | 'issue_reported';
  recipientConfirmedAt: string | null;
  recipientConfirmedNotifiedAt: string | null;
  recipientIssueNote: string | null;
  recipientIssueReportedAt: string | null;
  recipientIssueNotifiedAt: string | null;
  drawNotifiedAt: string | null;
  drawnAt: string;
  lotteryTermsAcceptedAt: string | null;
  creatorObligationNotifiedAt: string | null;
  drawSeed: string | null;
  eligibleDigest: string | null;
  drawAuditVerified: boolean | null;
  fulfillmentDueAt: string;
  isOverdue: boolean;
}

export interface LotteryPlatformIntervention {
  intervenedAt: string;
  adminId: string;
  reason: 'winner_issue' | 'fulfillment_overdue';
  note: string;
}

export interface ReviewSignals {
  qualityScore: number | null;
  behaviorScore: number | null;
  attentionCheck: number | null;
  llmScore: number | null;
  llmModel: string | null;
  secondReview?: {model:string;outcome:'confirmed'|'disagreed'|'insufficient'|'unavailable'};
  llmReasoning: string | null;
  llmEvidence: string[];
  suspiciousFlags: string[];
  fillDurationSeconds: number | null;
  manuallyApproved: boolean;
}

export interface SuspiciousResponse extends ReviewSignals {
  surveyType?: 'standard' | 'mutual';
  stalled?: boolean;
  auditState?: 'ready' | 'retry' | 'running' | 'manual' | 'done' | null;
  id: string;
  surveyId: string;
  surveyTitle: string;
  status: string;
  antiCheatScore: number;
  submittedAt: string;
}

export interface AdminMutualPair {
  id: string;
  status: 'waiting' | 'matched' | 'a_done' | 'b_done' | 'both_done' | 'expired' | 'cancelled';
  a: {
    userId: string;
    displayName: string;
    email: string;
    surveyId: string;
    surveyTitle: string;
    category: string | null;
    filledAt: string | null;
  };
  b: {
    userId: string;
    displayName: string;
    email: string;
    surveyId: string | null;
    surveyTitle: string | null;
    category: string | null;
    filledAt: string | null;
  } | null;
  matchedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}

export function useAdminMutualPairs(status?: string) {
  return useQuery<AdminMutualPair[]>({
    queryKey: ['admin', 'mutual', status ?? 'all'],
    queryFn: async () => {
      const { data } = await api.get<AdminMutualPair[]>('/admin/mutual', { params: status ? { status } : undefined });
      return data;
    },
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export function useForceCancelMutualPair() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const { data } = await api.post(`/admin/mutual/${id}/cancel`, { reason });
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'mutual'] });
      qc.invalidateQueries({ queryKey: ['admin', 'stats'] });
    },
  });
}

export function useAdminMatchMutualNow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data } = await api.post('/admin/mutual/match-now');
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'mutual'] });
    },
  });
}

export function usePlatformStats() {
  return useQuery<PlatformStats>({
    queryKey: ['admin', 'stats'],
    queryFn: async () => {
      const { data } = await api.get('/admin/stats');
      return data;
    },
    staleTime: 30_000,
  });
}

export function useAdminSurveys(status?: string) {
  return useQuery<AdminSurvey[]>({
    queryKey: ['admin', 'surveys', status],
    queryFn: async () => {
      const params = status ? { status } : {};
      const { data } = await api.get('/admin/surveys', { params });
      return data;
    },
    staleTime: 30_000,
  });
}

export function useApproveSurvey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.post(`/admin/surveys/${id}/approve`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'surveys'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
    },
  });
}

export function useRejectSurvey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      await api.post(`/admin/surveys/${id}/reject`, { reason });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'surveys'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
    },
  });
}

export function useCloseSurvey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.post(`/admin/surveys/${id}/close`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'surveys'] });
    },
  });
}

export function useLotteryObligations() {
  return useQuery<LotteryObligation[]>({
    queryKey: ['admin', 'lottery-obligations'],
    queryFn: async () => {
      const { data } = await api.get<LotteryObligation[]>('/admin/lottery-obligations');
      return data;
    },
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export function useVerifyLotteryFulfillment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, adminNote }: { id: string; adminNote?: string }) => {
      const { data } = await api.post(`/admin/lottery-obligations/${id}/verify`, { adminNote });
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'lottery-obligations'] });
    },
  });
}

export function useInterveneLotteryIssue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, adminNote }: { id: string; adminNote: string }) => {
      const { data } = await api.post(`/admin/lottery-obligations/${id}/intervene`, { adminNote });
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'lottery-obligations'] });
    },
  });
}

type RewardBacklogRow = {
  review?: { step: 1 | 2; at: string } | null;
  scheduled?: boolean;
  evidence?: 'linked' | 'missing' | 'payee_mismatch' | 'conflict' | null;
  id: string;
  amount: number;
  surveyTitle: string;
  submittedAt: string | null;
  status: 'pending' | 'failed' | null;
};

export function useRewardBacklog() {
  return useQuery<RewardBacklogRow[]>({
    queryKey: ['admin', 'responses', 'reward-backlog'],
    queryFn: async () => (await api.get('/admin/responses/reward-backlog')).data,
    refetchInterval: 60_000,
  });
}

export function useHoldReview() {
  const refresh = useRefreshReviewQueue();
  return useMutation({
    mutationFn: async ({ id, ...input }: { id: string; step: 1 | 2; amount: number; evidence: string }) =>
      (await api.post<{ message: string }>(`/admin/responses/${id}/hold-review`, input)).data,
    onSettled: refresh,
  });
}

export function useRetryReward() {
  const refresh = useRefreshReviewQueue();
  return useMutation({
    mutationFn: async (id: string) => (await api.post<{message: string}>(`/admin/responses/${id}/retry-reward`)).data,
    onSettled: refresh,
  });
}

export interface ReviewOperations {
  queue: { waiting: number; running: number; retrying: number; manual: number };
  models: { model: string; calls: number; successful: number; latency: number }[];
  appeals: { resolved: number; overturned: number };
}

export function useReviewOperations() {
  return useQuery<ReviewOperations | null>({
    queryKey: ['admin', 'responses', 'recovery'],
    queryFn: async () => (await api.get('/admin/responses/recovery')).data,
    refetchInterval: q => q.state.data?.queue?.running || q.state.data?.queue?.waiting ? 5000 : 30000,
  });
}

export function useReviewBatch() {
  const refresh = useRefreshReviewQueue();
  return useMutation({
    mutationFn: async (ids: string[]) =>
      (await api.post<{queued: number; skipped: number}>('/admin/responses/review-batch', { ids })).data,
    onSettled: refresh,
  });
}

export function useSuspiciousResponses() {
  return useQuery<SuspiciousResponse[]>({
    queryKey: ['admin', 'responses', 'suspicious'],
    refetchInterval: q => q.state.data?.some(r => r.auditState === 'running' || r.auditState === 'ready') ? 5000 : 30000,
    queryFn: async () => {
      const { data } = await api.get('/admin/responses/suspicious');
      return data;
    },
    staleTime: 30_000,
  });
}

// A stale tab can receive a conflict, or lose the acknowledgement of a
// successful review. Keep actions disabled until the current queue is read.
function useRefreshReviewQueue() {
  const client = useQueryClient();
  return () => Promise.all([
    client.invalidateQueries({ queryKey: ['admin', 'responses'] }),
    client.invalidateQueries({ queryKey: ['admin', 'appeals'] }),
    client.invalidateQueries({ queryKey: ['admin', 'settlement-status'] }),
    client.invalidateQueries({ queryKey: ['admin', 'reconciliation'] }),
    client.invalidateQueries({ queryKey: ['admin', 'ai-analysis'], refetchType: 'none' }),
    client.invalidateQueries({ queryKey: ['admin', 'stats'] }),
  ]);
}

export function useRejectResponse() {
  const refresh = useRefreshReviewQueue();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      await api.post(`/admin/responses/${id}/reject`, { reason });
    },
    onSettled: refresh,
  });
}

export function useApproveResponse() {
  const refresh = useRefreshReviewQueue();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.post(`/admin/responses/${id}/approve`);
    },
    onSettled: refresh,
  });
}

export function useReAuditResponse() {
  const refresh = useRefreshReviewQueue();
  return useMutation({
    mutationFn: async (id: string) => {
      return (await api.post<{message: string}>(`/admin/responses/${id}/re-audit`)).data;
    },
    onSettled: refresh,
  });
}

// ─── 提領管理 ─────────────────────────────────────────────────────────────────

export interface PendingWithdrawal {
  id: string;
  userId: string;
  type: string;
  amount: number;
  status: string;
  note: string | null;
  metadata: { bankCode?: string; bankAccount?: string; accountName?: string } | null;
  createdAt: string;
}

export function usePendingWithdrawals() {
  return useQuery<PendingWithdrawal[]>({
    queryKey: ['admin', 'withdrawals'],
    queryFn: async () => {
      const { data } = await api.get('/admin/withdrawals');
      return data;
    },
    staleTime: 15_000,
  });
}

export function useApproveWithdrawal() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.post(`/admin/withdrawals/${id}/approve`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'withdrawals'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
    },
  });
}

export function useRejectWithdrawal() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      await api.post(`/admin/withdrawals/${id}/reject`, { reason });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'withdrawals'] });
    },
  });
}

// ─── Phase 6: 申訴管理 ──────────────────────────────────────────────────────

export interface AdminAppealRow extends ReviewSignals {
  id: string;
  responseId: string;
  rewardStatus: 'pending' | 'paid' | null;
  reason: string;
  status: 'pending' | 'approved' | 'dismissed';
  adminNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
  surveyId: string;
  surveyTitle: string;
  rewardPoints: number;
  rewardMode: 'fixed' | 'lottery';
  lotteryPrize: string | null;
}

export function useAdminAppeals(status: 'pending' | 'approved' | 'dismissed' = 'pending') {
  return useQuery<AdminAppealRow[]>({
    queryKey: ['admin', 'appeals', status],
    queryFn: async () => {
      const { data } = await api.get<AdminAppealRow[]>(`/admin/appeals?status=${status}`);
      return data;
    },
    staleTime: 30_000,
  });
}

export function useApproveAppeal() {
  const refresh = useRefreshReviewQueue();
  return useMutation({
    mutationFn: async ({ id, adminNote }: { id: string; adminNote?: string }) => {
      return (await api.post<{ message: string; rewardStatus: 'paid' | 'pending' | null }>(
        `/admin/appeals/${id}/approve`, { adminNote: adminNote ?? '' },
      )).data;
    },
    onSettled: refresh,
  });
}

export function useDismissAppeal() {
  const refresh = useRefreshReviewQueue();
  return useMutation({
    mutationFn: async ({ id, adminNote }: { id: string; adminNote: string }) => {
      await api.post(`/admin/appeals/${id}/dismiss`, { adminNote });
    },
    onSettled: refresh,
  });
}

// ─── Phase B: KYC 管理 ──────────────────────────────────────────────────────

export interface AdminKycRow {
  id: string;
  userId: string;
  idNumber: string | null;
  realName: string | null;
  phone: string | null;
  idFrontUrl: string | null;
  idBackUrl: string | null;
  selfieUrl: string | null;
  submittedAt: string;
}

export function useAdminKycList() {
  return useQuery<AdminKycRow[]>({
    queryKey: ['admin', 'kyc'],
    queryFn: async () => {
      const { data } = await api.get<AdminKycRow[]>('/admin/kyc');
      return data;
    },
    staleTime: 30_000,
  });
}

export function useApproveKyc() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, adminNote }: { id: string; adminNote?: string }) => {
      await api.post(`/admin/kyc/${id}/approve`, { adminNote: adminNote ?? '' });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'kyc'] });
    },
  });
}

export function useRejectKyc() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, adminNote }: { id: string; adminNote: string }) => {
      await api.post(`/admin/kyc/${id}/reject`, { adminNote });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'kyc'] });
    },
  });
}

// ─── AI Review (admin consultation, doesn't mutate DB) ───────────────────────

export interface SurveyAuditResult {
  score: number;
  passed: boolean;
  issues: string[];
  suggestion: string;
}

export function useSurveyAiReview(surveyId: string, enabled = false) {
  return useQuery<SurveyAuditResult>({
    queryKey: ['admin', 'ai-review', surveyId],
    queryFn: async () => {
      const { data } = await api.get<SurveyAuditResult>(`/admin/surveys/${surveyId}/ai-review`);
      return data;
    },
    enabled: enabled && !!surveyId,
    staleTime: 5 * 60 * 1000,
    retry: 0,
  });
}

// ─── Suspicious Response AI Analysis ─────────────────────────────────────────

// The model can omit signals when no specific flags are available. Never infer a
// verdict from malformed output or render arbitrary fields returned by the model.
const analysisSchema = z.object({
  model: z.enum(['glm-4.7-flash', 'glm-4.5-flash']).optional(),
  severity: z.enum(['low', 'medium', 'high']),
  reasoning: z.string().trim().min(1),
  signals: z.array(z.string()).nullish().transform(items => items ?? []),
  recommendation: z.enum(['reject', 'review_more', 'accept']),
  recommendationReason: z.string().nullish(),
});
export type SuspiciousAnalysis = z.infer<typeof analysisSchema>;

export function useResponseAiAnalysis(responseId: string, enabled = false) {
  return useQuery<SuspiciousAnalysis>({
    queryKey: ['admin', 'ai-analysis', responseId],
    queryFn: async () => {
      const { data } = await api.get<unknown>(`/admin/responses/${responseId}/ai-analysis`);
      const result = analysisSchema.safeParse(data);
      if (!result.success) throw new Error('AI 審核資料不完整');
      return result.data;
    },
    enabled: enabled && !!responseId,
    staleTime: 5 * 60 * 1000,
    retry: 0,
  });
}

// ─── Platform Health Summary (AI) ────────────────────────────────────────────

export interface PlatformHealthSummary {
  status: 'healthy' | 'attention' | 'critical';
  headline: string;
  highlights: string[];
  concerns: string[];
  suggestedActions: string[];
  generatedAt: string;
}

export function usePlatformHealth(enabled = false) {
  return useQuery<PlatformHealthSummary>({
    queryKey: ['admin', 'health-summary'],
    queryFn: async () => {
      const { data } = await api.get<PlatformHealthSummary>('/admin/health-summary');
      return data;
    },
    enabled,
    staleTime: 5 * 60 * 1000,
    retry: 0,
  });
}

// ─── Withdrawal AI Risk Analysis ─────────────────────────────────────────────

export interface WithdrawalRisk {
  riskLevel: 'low' | 'medium' | 'high';
  redFlags: string[];
  recommendation: 'approve' | 'manual_review' | 'reject';
  reasoning: string;
}

export function useWithdrawalAiRisk(transactionId: string, enabled = false) {
  return useQuery<WithdrawalRisk>({
    queryKey: ['admin', 'wd-risk', transactionId],
    queryFn: async () => {
      const { data } = await api.get<WithdrawalRisk>(`/admin/withdrawals/${transactionId}/ai-risk`);
      return data;
    },
    enabled: enabled && !!transactionId,
    staleTime: 5 * 60 * 1000,
    retry: 0,
  });
}
