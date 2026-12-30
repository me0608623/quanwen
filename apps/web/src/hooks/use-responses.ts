'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef } from 'react';
import { SubmissionBusyError, SurveyChangedError } from '@/lib/extract-error';
import { clearFillDraft, FILL_PREFIX } from '@/lib/draft-storage';
import { api } from '@/lib/api';
import { getToken } from '@/lib/token';
import type { SurveyTheme } from '@/hooks/use-surveys';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AvailableSurvey {
  cards?: number[] | null;
  recommendation?:{score:number;reasons:string[];pick?:{
    order:number; source:'personal'|'urgent'|'new'|'discovery'|'random'; ticket:string;
  }};
  id: string;
  title: string;
  description?: string;
  category?: string | null;
  rewardPoints: number;
  rewardMode?: 'fixed' | 'lottery';
  lotteryCoinAmount?:number|null;
  lotteryPrize?: string | null;
  lotteryWinnerCount?: number | null;
  lotteryDrawMode?: 'when_full' | 'scheduled' | 'manual' | null;
  lotteryDrawAt?: string | null;
  lotteryTermsAcceptedAt?: string | null;
  targetCount: number;
  completedCount: number;
  expiresAt?: string;
  isAnonymous: boolean;
  publishedAt?: string;
  // QUA-34: 加急等級
  deadlineTier?: 'standard' | 'express' | 'urgent' | 'critical';
  // 題數（用於估算填答時間）
  questionCount?: number;
  // QUA-279: 封面圖片
  coverImageUrl?: string;
  // 外部問卷連結（非空 → 填答者跳轉至外部頁面）+ 建立者預估分鐘數
  externalUrl?: string | null;
  estimatedMinutes?: number | null;
  // 企業品牌問卷：1 分鐘填寫賺優惠券
  isBrandSurvey?: boolean;
  couponBrand?: string | null;
  couponTitle?: string | null;
  couponExpiresAt?: string | null;
}

export interface PublicQuestion {
  id: string;
  type: 'single_choice' | 'multiple_choice' | 'text' | 'rating' | 'matrix';
  title: string;
  description?: string;
  sortOrder: number;
  isRequired: boolean;
  config?: Record<string, unknown>;
  options: { id: string; label: string; sortOrder: number }[];
  // QUA-279: 題目圖片
  imageUrl?: string;
}

export interface PublicSurvey {
  logicRules?: import('../../../../packages/shared-types/survey-routing').BranchRule[];
  recoveryId?: string;
  fillSync?: boolean;
  isBrandSurvey?: boolean;
  couponBrand?: string | null;
  couponTitle?: string | null;
  couponExpiresAt?: string | null;
  startToken?: string;
  id: string;
  title: string;
  description?: string;
  rewardPoints: number;
  rewardMode?: 'fixed' | 'lottery';
  lotteryCoinAmount?:number|null;
  lotteryPrize?: string | null;
  lotteryWinnerCount?: number | null;
  lotteryDrawMode?: 'when_full' | 'scheduled' | 'manual' | null;
  lotteryDrawAt?: string | null;
  lotteryTermsAcceptedAt?: string | null;
  isAnonymous: boolean;
  theme?: SurveyTheme | null;
  /** 外部問卷連結（非空 → 填答頁顯示跳轉而非站內題目）+ 建立者預估分鐘數 */
  externalUrl?: string | null;
  estimatedMinutes?: number | null;
  /** 歡迎頁橫幅圖（建立者上傳的封面圖） */
  coverImageUrl?: string | null;
  /** 歡迎頁可插入的多張圖片，依序顯示於描述之後 */
  welcomeImages?: string[];
  /** 結束設定（感謝頁面）：自訂文字 / 圖片 / 完成後導向連結 */
  thankYouMessage?: string | null;
  thankYouImages?: string[];
  thankYouRedirectUrl?: string | null;
  alreadySubmitted: boolean;
  questions: PublicQuestion[];
}

export interface AnswerInput {
  questionId: string;
  textAnswer?: string;
  selectedOptionIds?: string[];
  ratingValue?: number;
}

export interface MyResponseRecord {
  cards?: number[]|null;
  cardPrize?:{tier:number;amount:number}|null;
  couponTitle?: string | null;
  scratchCard?: SurveyTheme['scratchCard'] | null;
  creditedPoints?: number | null;
  isBrandSurvey?:boolean;
  rewardStatus?: 'paid' | 'pending' | 'review' | 'held' | null;
  responseId: string;
  surveyId: string;
  status: string;
  submittedAt?: string;
  surveyTitle: string;
  rewardPoints: number;
  rewardMode?: 'fixed' | 'lottery';
  lotteryCoinAmount?:number|null;
  lotteryPrize?: string | null;
  lotteryWinnerCount?: number | null;
  lotteryDrawMode?: 'when_full' | 'scheduled' | 'manual' | null;
  lotteryDrawAt?: string | null;
  lotteryDrawnAt?: string | null;
  ticket?:string|null;
  qualityScore?: number | null;
  qualityBreakdown?: {
    finalScore: number;
    status: 'passed' | 'suspicious' | 'rejected';
    flags?: string[];
    behaviorScore?: number;
    llmScore?: number | null;
    llmReasoning?: string | null;
    llmModel?: string;
    llmRequestedModel?: string;
    signalScores?: {
      timing?: number;
      attentionCheck?: number | null;
      reverseConsistency?: number | null;
      textQuality?: number;
      choicePattern?: number;
    };
  } | null;
  suspiciousFlags?: string[] | null;
}

export interface LotteryWinning {
  id: string;
  surveyId: string;
  surveyTitle: string;
  prize: string;
  drawnAt?: string | null;
  fulfillmentDueAt?: string | null;
  fulfillmentStatus: 'pending' | 'notified' | 'verified' | 'not_applicable';
  fulfillmentNote?: string | null;
  fulfilledAt?: string | null;
  platformVerifiedAt?: string | null;
  platformIntervenedAt?: string | null;
  platformInterventionNote?: string | null;
  platformInterventionHistory?: LotteryPlatformIntervention[];
  recipientStatus: 'awaiting_delivery' | 'received' | 'issue_reported' | 'not_applicable';
  recipientConfirmedAt?: string | null;
  recipientIssueNote?: string | null;
  recipientIssueReportedAt?: string | null;
}

export interface LotteryPlatformIntervention {
  intervenedAt: string;
  adminId: string;
  reason: 'winner_issue' | 'fulfillment_overdue';
  note: string;
}

export interface LotteryResult extends LotteryWinning {
  ticket?:string|null;
  lotteryCoinAmount?:number|null;
  isWinner: boolean;
  participantCount: number;
  drawAuditVerified: boolean | null;
}

// ─── Hooks ────────────────────────────────────────────────────────────────────

export function useAvailableSurveys(category?: string) {
  return useQuery<AvailableSurvey[]>({
    queryKey: ['tasks', 'available', category ?? 'all'],
    queryFn: async () => {
      const { data } = await api.get('/tasks', { params: category ? { category } : undefined });
      return data;
    },
    staleTime: 30_000,
  });
}

export function useTaskCategoryCounts() {
  return useQuery<Record<string, number>>({
    queryKey: ['tasks', 'category-counts'],
    queryFn: async () => {
      const { data } = await api.get('/tasks/category-counts');
      return data;
    },
    staleTime: 60_000,
  });
}

function received(id: string, survey: PublicSurvey) {
  // Another tab may have submitted while this one was disconnected.
  if (survey.alreadySubmitted) {
    try { clearFillDraft(FILL_PREFIX + id, survey.recoveryId); } catch { /* Storage may be disabled. */ }
  }
  return survey;
}

export function usePublicSurvey(id: string) {
  return useQuery<PublicSurvey>({
    queryKey: ['tasks', id],
    queryFn: async () => {
      const { data } = await api.get(`/tasks/${id}`);
      return received(id, data);
    },
    enabled: !!id,
    // Do not replace a running server timer when the user switches tabs.
    refetchOnWindowFocus: query => !query.state.data?.startToken,
    refetchOnReconnect: query => !query.state.data?.startToken,
    staleTime: 60_000,
  });
}

export function usePublicLinkSurvey(id: string, anonToken?: string) {
  // Completion and the start timer belong to one guest visit. Recheck both on
  // reopen without putting the anonymous credential into a query key.
  const visit = useMemo(() => anonToken ? crypto.randomUUID() : null, [anonToken]);
  return useQuery<PublicSurvey>({
    queryKey: ['public-tasks', id, visit],
    gcTime: 0,
    queryFn: async () => {
      const { data } = await api.get(`/public/tasks/${id}`, { headers: { 'x-anon-token': anonToken } });
      return received(id, data);
    },
    enabled: !!id,
    // Do not replace a running server timer when the user switches tabs.
    refetchOnWindowFocus: query => !query.state.data?.startToken,
    refetchOnReconnect: query => !query.state.data?.startToken,
    staleTime: 60_000,
  });
}

export function useMyResponses() {
  return useQuery<MyResponseRecord[]>({
    queryKey: ['tasks', 'history'],
    queryFn: async () => {
      const { data } = await api.get('/tasks/history');
      return data;
    },
    staleTime: 30_000,
  });
}

export function useLotteryWinnings() {
  return useQuery<LotteryWinning[]>({
    queryKey: ['tasks', 'lottery-winnings'],
    queryFn: async () => {
      const { data } = await api.get<LotteryWinning[]>('/tasks/lottery-winnings');
      return data;
    },
    staleTime: 30_000,
  });
}

export function useLotteryResults() {
  return useQuery<LotteryResult[]>({
    queryKey: ['tasks', 'lottery-results'],
    queryFn: async () => {
      const { data } = await api.get<LotteryResult[]>('/tasks/lottery-results');
      return data;
    },
    enabled: process.env.NEXT_PUBLIC_CLOSED_BETA !== '1',
    staleTime: 30_000,
  });
}

export function useConfirmLotteryReceipt() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await api.post(`/tasks/lottery-winnings/${id}/confirm-receipt`);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks', 'lottery-winnings'] });
      queryClient.invalidateQueries({ queryKey: ['tasks', 'lottery-results'] });
    },
  });
}

export function useReportLotteryIssue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, note }: { id: string; note: string }) => {
      const { data } = await api.post(`/tasks/lottery-winnings/${id}/report-issue`, { note });
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks', 'lottery-winnings'] });
      queryClient.invalidateQueries({ queryKey: ['tasks', 'lottery-results'] });
    },
  });
}

type Submission = {
  draft?: import('@/lib/fill-sync').DraftVersion;
  answers: AnswerInput[];
  startedAt?: string;
  startToken?: string;
  fingerprintId?: string;
  behaviorLog?: unknown;
};

// Each form session owns its retry state. Only a deliberate retry can send
// again, and a lost receipt must be reconciled before we POST edited answers.
function useAnswerSender(surveyId: string, recoveryId?: string, anonToken?: string) {
  const uncertain = useRef(false);
  const lookup = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lookup.current = controller;
    uncertain.current = false;
    // A pending lookup must never turn into a POST after leaving this form.
    return () => controller.abort();
  }, [surveyId, recoveryId, anonToken]);

  const guest = anonToken !== undefined;
  const path = guest ? `/public/tasks/${surveyId}` : `/tasks/${surveyId}`;
  const config = guest ? { headers: { 'x-anon-token': anonToken } } : {};

  const send = async (input: Submission) => {
    const owner = guest ? undefined : getToken();
    const controller = lookup.current;
    if (uncertain.current) {
      // Do not replace the original timer or treat a failed lookup as a duplicate.
      const signal = lookup.current?.signal;
      const { data } = await api.get<PublicSurvey>(path, { ...config, timeout: 10_000, signal })
        .catch(() => { throw new Error('Could not confirm receipt'); });
      if (signal?.aborted) throw new SurveyChangedError();
      if (data.recoveryId && recoveryId && data.recoveryId !== recoveryId) throw new SurveyChangedError();
      // Closed surveys only return the receipt, without questions or recoveryId.
      if (data.alreadySubmitted === true) return { alreadySubmitted: true, flagged: false, message: '' };
      if (data.alreadySubmitted !== false || (recoveryId && !data.recoveryId)) throw new SurveyChangedError();
    }

    try {
      const { data } = await api.post<{ message: string; responseId: string; flagged: boolean }>(
        path + '/submit', input, { ...config, timeout: 25_000 },
      );
      // A truncated HTTP 2xx response can arrive as a string. Keep the
      // answers and reconcile the server receipt before any manual retry.
      if (!data?.responseId || typeof data.responseId !== 'string' || typeof data.flagged !== 'boolean') {
        throw new Error('Could not confirm receipt');
      }
      uncertain.current = false;
      return { ...data, alreadySubmitted: false };
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      uncertain.current = !status || status === 408 || status >= 500;
      // Probe a lost acknowledgement without starting a timer, opening another
      // task journey or sending any of the answer payload again.
      const current = () => controller && controller === lookup.current &&
        !controller.signal.aborted && (guest || owner === getToken());
      if (uncertain.current && input.draft && current() && navigator.onLine) {
        const receipt = await api.get<{ submitted: boolean }>(path + '/receipt', {
          ...config, signal: controller?.signal, timeout: 6000,
        }).catch(() => undefined);
        if (current() && receipt?.data?.submitted === true) {
          uncertain.current = false;
          return { alreadySubmitted: true, flagged: false, message: '' };
        }
      }
      throw err;
    }
  };

  return async (input: Submission) => {
    // A competing tab should never queue a second POST to run after the first.
    // The API remains authoritative across devices and on browsers without locks.
    if (!recoveryId || !navigator.locks?.request) return send(input);
    const controller = lookup.current;
    return navigator.locks.request('qw-fill-submit:' + recoveryId, { ifAvailable: true }, lock => {
      if (!lock) throw new SubmissionBusyError();
      if (controller?.signal.aborted || controller !== lookup.current) throw new SurveyChangedError();
      return send(input);
    });
  };
}

export function useSubmitResponse(surveyId: string, recoveryId?: string) {
  const send = useAnswerSender(surveyId, recoveryId);
  const queryClient = useQueryClient();
  const detailKey = ['tasks', surveyId] as const;

  function markReceived(original?: PublicSurvey) {
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    if (!original || queryClient.getQueryData(detailKey) !== original) return;
    // Don't flash a completed recommendation while the invalidated list
    // refreshes. A late receipt must not alter another account's cache.
    const lists = { queryKey: ['tasks', 'available'] };
    void queryClient.cancelQueries(lists);
    queryClient.setQueriesData<AvailableSurvey[]>(lists, current =>
      current?.filter(task => task.id !== surveyId));
    queryClient.setQueryData<PublicSurvey>(detailKey, {
      ...original, alreadySubmitted: true, startToken: undefined,
    });
  }

  return useMutation({
    // A disconnected submission must not silently run later with stale answers.
    networkMode: 'always',
    retry: false,
    mutationFn: send,
    onMutate: () => queryClient.getQueryData<PublicSurvey>(detailKey),
    onError: (error, _, original) => {
      if ((error as { response?: { status?: number } }).response?.status !== 409 || !original) return;
      // A late duplicate must not mark another session's copy as completed.
      markReceived(original);
      queryClient.invalidateQueries({ queryKey: ['tasks', 'history'] });
      queryClient.invalidateQueries({ queryKey: ['tasks', 'available'] });
      queryClient.invalidateQueries({ queryKey: ['wallet'] });
    },
    onSuccess: (_, __, original) => {
      markReceived(original);
      queryClient.invalidateQueries({ queryKey: ['tasks', 'available'] });
      queryClient.invalidateQueries({ queryKey: ['tasks', 'history'] });
      queryClient.invalidateQueries({ queryKey: ['wallet'] });
      queryClient.invalidateQueries({ queryKey: ['spin'] }); // 完成填答 +1 抽獎次數
    },
  });
}

export function useSubmitPublicResponse(surveyId: string, anonToken: string, recoveryId?: string) {
  const send = useAnswerSender(surveyId, recoveryId, anonToken);
  return useMutation({
    // A disconnected submission must not silently run later with stale answers.
    networkMode: 'always',
    retry: false,
    mutationFn: send,
  });
}

// ─── Respondent AI Assistant ────────────────────────────────────────────────

export interface RespondentAssistantData {
  topPick: {
    surveyId: string;
    title: string;
    reward: number;
    reason: string;
  } | null;
  earnings: {
    completed: number;
    totalEarned: number;
    weeklyPotential: number;
  };
  tips: string[];
  generatedAt: string;
}

// ─── Phase 6: 申訴 ────────────────────────────────────────────────────────

export interface MyAppealRecord {
  id: string;
  responseId: string;
  reason: string;
  status: 'pending' | 'approved' | 'dismissed';
  adminNote?: string | null;
  createdAt: string;
  resolvedAt?: string | null;
}

export function useMyAppeals(enabled = true) {
  return useQuery<MyAppealRecord[]>({
    queryKey: ['tasks', 'appeals'],
    enabled,
    queryFn: async () => {
      const { data } = await api.get<MyAppealRecord[]>('/tasks/appeals');
      return data;
    },
    staleTime: 30_000,
  });
}

export interface ReputationHistoryItem {
  id: string;
  delta: number;
  newScore: number;
  reason: string;
  createdAt: string;
}

export function useMyReputationHistory() {
  return useQuery<ReputationHistoryItem[]>({
    queryKey: ['tasks', 'reputation', 'history'],
    queryFn: async () => {
      const { data } = await api.get<ReputationHistoryItem[]>('/tasks/reputation/history');
      return data;
    },
    staleTime: 60_000,
  });
}

export function useCreateAppeal() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ responseId, reason }: { responseId: string; reason: string }) => {
      const { data } = await api.post<{ message: string; appeal: MyAppealRecord }>(
        `/tasks/responses/${responseId}/appeal`,
        { reason },
      );
      return data;
    },
    onSettled: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ['tasks', 'appeals'] }),
      queryClient.invalidateQueries({ queryKey: ['tasks', 'history'] }),
    ]),
  });
}

export function useRespondentAssistant(enabled = false) {
  return useQuery<RespondentAssistantData>({
    queryKey: ['tasks', 'assistant'],
    queryFn: async () => {
      const { data } = await api.get<RespondentAssistantData>('/tasks/assistant');
      return data;
    },
    enabled,
    staleTime: 5 * 60 * 1000,
    retry: 0,
  });
}
