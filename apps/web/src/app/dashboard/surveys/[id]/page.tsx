'use client';
import {CardPool} from '@/components/card-pool';
import {pool} from '@/lib/card-levels';
import {CommunitySettings} from '@/components/paper-friends';
import {ScratchOptions,supportsScratch} from '@/components/scratch-card';

export const dynamic = 'force-static';
export const dynamicParams = false;

import { publishNotice } from '@/lib/publish-notice';
import { wenCoins } from '@/lib/rewards';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { Check, Clock3, Flag, Gift, PencilLine, TriangleAlert } from 'lucide-react';
import { InlineIcon } from '@/components/icons/inline-icon';
import { useEffect, useRef, useState } from 'react';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import {
  DEADLINE_TIER_OPTIONS,
  type AudienceCriteria,
  type BudgetCheck,
  type DeadlineTier,
  type Survey,
  type SurveyQuestion,
  type SurveyTheme,
  isMutationOutcomeUnknown,
  useBudgetCheck,
  useCloseSurvey,
  useDeleteSurvey,
  usePauseSurvey,
  usePublishSurvey,
  useSurvey,
  useUpdateSurvey,
} from '@/hooks/use-surveys';
import { DEFAULT_SURVEY_MODEL, type SurveyModel } from '@/lib/survey-models';
import { AiDraftPanel } from '@/components/survey-editor/ai-draft-panel';
import { AiImprovePanel } from '@/components/survey-editor/ai-improve-panel';
import { AntiCheatPanel } from '@/components/survey-editor/anti-cheat-panel';
import { AudienceTargeting, ReputationInfoIcon } from '@/components/survey-editor/audience-targeting';
import { ImageUploadContext, ImageUploader, useImageUploadGuard } from '@/components/survey-editor/image-uploader';
import { WelcomeImagesEditor } from '@/components/survey-editor/welcome-images-editor';
import { QuestionFlow } from '@/components/survey-editor/question-flow';
import { QuestionBlockList } from '@/components/survey-editor/question-block-list';
import { CompletionTimeField, validMinutes } from '@/components/survey-editor/completion-time-field';
import { questionKey, useEditorQuestions } from '@/hooks/use-editor-questions';
import { MAX_SURVEY_QUESTIONS, duplicateAt, moveQuestion, reindexQuestions } from '@/lib/editor-order';
import { QuestionEditor } from '@/components/survey-editor/question-editor';
import { RewardsPanel } from '@/components/survey-editor/rewards-panel';
import { SurveyEditorShell } from '@/components/survey-editor/survey-editor-shell';
import { SurveyPreviewModal } from '@/components/survey-editor/survey-preview-modal';
import { SurveyPreviewPlayer } from '@/components/survey-editor/survey-preview-player';
import { SurveyStylePanel } from '@/components/survey-editor/survey-style-panel';
import { BrandReward, emptyBrand, brandFields } from '@/components/survey-editor/brand-reward';
import { useEditorRecovery } from '@/hooks/use-editor-recovery';
import { useUnsavedChangesGuard } from '@/hooks/use-unsaved-changes-guard';
import { usePricingAdvice } from '@/hooks/use-pricing';
import { estimateFillMinutes } from '@/lib/fill-time';
import { lotteryDrawRule } from '@/lib/lottery-display';
import { SURVEY_TEMPLATES } from '@/lib/survey-templates';
import { extractApiError, OfflineSurveyStatusError } from '@/lib/extract-error';
import {
  firstCompletenessMessage,
  validateSurveyForPublish,
  validateSurveyQuestions,
} from '@/lib/survey-completeness';
import { useAppToast } from '@/components/ui/app-toast';

const STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  pending_review: '審核中',
  published: '已發布',
  paused: '已暫停',
  closed: '已關閉',
  rejected: '已退回',
};

const QUESTION_TYPE_LABELS: Record<string, string> = {
  single_choice: '單選',
  multiple_choice: '多選',
  text: '問答',
  rating: '評分',
  numeric: '數字',
  yes_no: '是/否',
  dropdown: '下拉選單',
};

// ISO ↔ <input type="datetime-local"> 本地時間字串轉換
const isoToLocalInput = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
};
const localInputToIso = (v: string): string | null => (v ? new Date(v).toISOString() : null);

function sameDraft(a: Survey, b: Survey | undefined) {
  return a.id === b?.id && a.updatedAt === b.updatedAt && a.status === b.status;
}

export default function SurveyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  // 已發布問卷的「資訊編輯模式」：可改標題/說明/圖片/樣式/感謝頁/受眾，題目與獎勵鎖定
  const editInfoMode = searchParams.get('edit') === '1';
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: survey, isLoading, refetch: refreshSurvey, fetchStatus } = useSurvey(id);
  const updateSurvey = useUpdateSurvey(id);
  const publishSurvey = usePublishSurvey();
  const pauseSurvey = usePauseSurvey();
  const closeSurvey = useCloseSurvey();
  const deleteSurvey = useDeleteSurvey();
  const { data: budgetCheck, refetch: refetchBudgetCheck } = useBudgetCheck(id, survey?.status === 'draft' || survey?.status === 'rejected');

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [minutes, setMinutes] = useState('');
  const [questions, setQuestions, setQuestion] = useEditorQuestions();
  const [minReputation, setMinReputation] = useState(0);
  const [rewardPoints, setRewardPoints] = useState(0);
  const [brand, setBrand] = useState(emptyBrand);
  const [rewardMode, setRewardMode] = useState<'fixed' | 'lottery'>('fixed');
  const [poolCoins,setPoolCoins]=useState(0);
  const [lotteryPrize, setLotteryPrize] = useState('');
  const [lotteryWinnerCount, setLotteryWinnerCount] = useState(1);
  const [lotteryDrawMode, setLotteryDrawMode] = useState<'when_full' | 'scheduled' | 'manual'>('when_full');
  const [lotteryDrawAt, setLotteryDrawAt] = useState('');
  const [lotteryTermsAccepted, setLotteryTermsAccepted] = useState(false);
  const [feeAcknowledged, setFeeAcknowledged] = useState(false);
  const [targetCount, setTargetCount] = useState(100);
  const [deadlineTier, setDeadlineTier] = useState<DeadlineTier>('standard');
  const [scheduledPublishAt, setScheduledPublishAt] = useState('');
  const [autoCloseAt, setAutoCloseAt] = useState('');
  const [autoCloseAfterN, setAutoCloseAfterN] = useState<number | ''>('');
  const [audience, setAudience] = useState<AudienceCriteria>({});
  const [reviewModel, setReviewModel] = useState<SurveyModel>(DEFAULT_SURVEY_MODEL);
  const [theme, setTheme] = useState<SurveyTheme>({});
  const [coverImageUrl, setCoverImageUrl] = useState<string | undefined>(undefined);
  const [welcomeImages, setWelcomeImages] = useState<string[]>([]);
  // 結束設定（感謝頁面）
  const [thankYouMessage, setThankYouMessage] = useState('');
  const [thankYouImages, setThankYouImages] = useState<string[]>([]);
  const [thankYouRedirectUrl, setThankYouRedirectUrl] = useState('');
  const [dirty, setDirty] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const publishDialog = useRef<HTMLDivElement>(null);
  const [publishConfirm, setPublishConfirm] = useState<{ draft: Survey; budget?: BudgetCheck } | null>(null);
  const [isPreparingPublish, setIsPreparingPublish] = useState(false);
  const [unconfirmedStatusId, setUnconfirmedStatusId] = useState<string | null>(null);
  const needsStatusCheck = unconfirmedStatusId === id;
  const [selectedQuestionIndex, setSelectedQuestionIndex] = useState<number | null>(null);
  const [initialized, setInitialized] = useState(false);
  const publishedRevision = useRef<string | undefined>(undefined);

  const { showToast, toastNode } = useAppToast();
  const { trackUpload, uploadsPending, isUploading } = useImageUploadGuard(showToast);

  // A background refresh can replace the draft while the author reviews the quote.
  if (publishConfirm && !isPreparingPublish && !sameDraft(publishConfirm.draft, survey)) {
    setPublishConfirm(null);
    setFeeAcknowledged(false);
  }

  // A status change in another tab must not navigate away from unsaved edits.
  const redirectToStats = !dirty && (
    survey?.status === 'closed' ||
    survey?.status === 'paused' ||
    (survey?.status === 'published' && !editInfoMode)
  );
  useEffect(() => {
    if (!survey) return;
    if (redirectToStats) {
      router.replace(`/dashboard/surveys/${survey.id}/stats`);
      return;
    }
    // The editor is hidden until initialized. Reapplying the same snapshot
    // when it becomes visible can overwrite the author's first edit.
    if (dirty) return;
    publishedRevision.current = survey.updatedAt;
    setTitle(survey.title);
    setDescription(survey.description ?? '');
    setQuestions(survey.questions.map((q, sortOrder) => ({ ...q, sortOrder })));
    setMinutes(survey.estimatedMinutes?.toString() ?? '');
    setMinReputation(Number(survey.audienceCriteria?.minReputationScore ?? 0));
    setRewardPoints(survey.baseRewardPoints ?? survey.rewardPoints ?? 0);
    setBrand({ enabled: !!survey.isBrandSurvey, title: survey.couponTitle ?? '', until: isoToLocalInput(survey.couponExpiresAt) });
    setRewardMode(survey.rewardMode ?? 'fixed');
    setPoolCoins(survey.lotteryCoinAmount ?? 0);
    setLotteryPrize(survey.lotteryCoinAmount ? '' : survey.lotteryPrize ?? '');
    setLotteryWinnerCount(survey.lotteryWinnerCount ?? 1);
    setLotteryDrawMode(survey.lotteryDrawMode ?? 'when_full');
    setLotteryDrawAt(isoToLocalInput(survey.lotteryDrawAt));
    setLotteryTermsAccepted(!!survey.lotteryTermsAcceptedAt);
    setTargetCount(survey.targetCount ?? 100);
    setDeadlineTier(survey.deadlineTier ?? 'standard');
    setScheduledPublishAt(isoToLocalInput(survey.scheduledPublishAt));
    setAutoCloseAt(isoToLocalInput(survey.autoCloseAt));
    setAutoCloseAfterN(survey.autoCloseAfterN ?? '');
    setAudience(survey.audienceCriteria ?? {});
    setReviewModel(survey.aiReviewModel ?? DEFAULT_SURVEY_MODEL);
    setTheme(survey.theme ?? {});
    setCoverImageUrl(survey.coverImageUrl ?? undefined);
    setWelcomeImages(survey.welcomeImages ?? []);
    setThankYouMessage(survey.thankYouMessage ?? '');
    setThankYouImages(survey.thankYouImages ?? []);
    setThankYouRedirectUrl(survey.thankYouRedirectUrl ?? '');
    setInitialized(true);
  }, [dirty, router, survey, redirectToStats, setQuestions]);

  const canEdit = survey?.status === 'draft' || survey?.status === 'rejected';
  // 資訊編輯模式（已發布）：標題/說明/圖片/樣式/感謝頁/受眾可改；題目與獎勵鎖定
  const isPublishedEditing = survey?.status === 'published' && editInfoMode;
  const canEditInfo = canEdit || isPublishedEditing;

  // 定價顧問：依題目估算建議單份獎勵（debounced，僅 standard 問卷）
  const pricingAdvice = usePricingAdvice();
  const adviseMutate = pricingAdvice.mutate;
  const questionsSig = JSON.stringify(
    questions.map((q) => [q.type, q.isRequired, q.options?.length ?? 0, q.config]),
  );
  useEffect(() => {
    if (!initialized || survey?.type === 'mutual' || questions.length === 0) return;
    const handle = setTimeout(() => {
      adviseMutate({
        questions: questions.map((q) => ({
          type: q.type,
          isRequired: q.isRequired,
          options: q.options,
          config: q.config,
        })),
        introChars: description.length,
      });
    }, 600);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questionsSig, initialized, survey?.type, description, adviseMutate]);

  // The author can keep editing while a publish quote is in flight.
  const editRevision = useRef(0);
  const markDirty = () => {
    editRevision.current += 1;
    setDirty(true);
    if (publishDialog.current) setPublishConfirm(null);
  };
  const markLotteryChanged = () => {
    setLotteryTermsAccepted(false);
    markDirty();
  };

  const recovery = useEditorRecovery({
    scope: canEdit && initialized && survey?.id === id ? id : null,
    revision: survey?.updatedAt,
    dirty,
    value: {
      title, description, minutes, questions, minReputation,
      brand, rewardPoints, rewardMode, lotteryPrize, poolCoins, lotteryWinnerCount, lotteryDrawMode,
      lotteryDrawAt, targetCount, deadlineTier, scheduledPublishAt, autoCloseAt,
      autoCloseAfterN, audience, reviewModel, theme, coverImageUrl,
      welcomeImages, thankYouMessage, thankYouImages, thankYouRedirectUrl,
    },
    apply: draft => {
      setTitle(draft.title);
      setDescription(draft.description);
      setMinutes(draft.minutes);
      setQuestions(draft.questions);
      setMinReputation(draft.minReputation);
      setRewardPoints(draft.rewardPoints);
      setBrand(draft.brand ?? emptyBrand);
      setRewardMode(draft.rewardMode);
      setLotteryPrize(draft.lotteryPrize);
      setPoolCoins(draft.poolCoins ?? 0);
      setLotteryWinnerCount(draft.lotteryWinnerCount);
      setLotteryDrawMode(draft.lotteryDrawMode);
      setLotteryDrawAt(draft.lotteryDrawAt);
      setTargetCount(draft.targetCount);
      setDeadlineTier(draft.deadlineTier);
      setScheduledPublishAt(draft.scheduledPublishAt);
      setAutoCloseAt(draft.autoCloseAt);
      setAutoCloseAfterN(draft.autoCloseAfterN);
      setAudience(draft.audience);
      setReviewModel(draft.reviewModel);
      setTheme(draft.theme);
      setCoverImageUrl(draft.coverImageUrl);
      setWelcomeImages(draft.welcomeImages);
      setThankYouMessage(draft.thankYouMessage);
      setThankYouImages(draft.thankYouImages);
      setThankYouRedirectUrl(draft.thankYouRedirectUrl);
      setLotteryTermsAccepted(false);
      setSelectedQuestionIndex(i => i != null && i < draft.questions.length ? i : null);
      setFeeAcknowledged(false);
      markDirty();
    },
  });
  const hasUnsavedChanges = dirty || isUploading;
  useUnsavedChangesGuard(hasUnsavedChanges);

  const showAxiosError = (err: unknown, fallback: string) => {
    showToast(extractApiError(err, fallback), 'error');
  };

  const handleSave = async (opts?: { silent?: boolean }): Promise<Survey | false> => {
    if (uploadsPending()) return false;
    // Never queue an old snapshot for reconnect.
    if (isPublishedEditing && (!onlineManager.isOnline() || navigator.onLine === false)) {
      showToast('目前離線，未儲存變更。請保留此分頁，恢復連線後再儲存。', 'error');
      return false;
    }

    const audienceCriteria = {
      ...audience,
      minReputationScore: minReputation > 0 ? minReputation : undefined,
    };

    const rewardFields =
      survey?.type === 'mutual'
        ? {}
        : {
            rewardPoints,
            rewardMode,
            ...brandFields(brand, !survey?.externalUrl && rewardMode === 'fixed'),
            targetCount,
            deadlineTier,
            ...(rewardMode === 'lottery'
              ? {
                  lotteryCoinAmount:poolCoins || null,
                  lotteryPrize: poolCoins ? poolCoins+' 問幣' : lotteryPrize.trim(),
                  lotteryWinnerCount,
                  lotteryDrawMode,
                  lotteryDrawAt: lotteryDrawMode === 'scheduled' ? localInputToIso(lotteryDrawAt) ?? undefined : undefined,
                  lotteryTermsAccepted,
                }
              : {}),
          };

    const scheduleFields = {
      scheduledPublishAt: localInputToIso(scheduledPublishAt),
      autoCloseAt: localInputToIso(autoCloseAt),
      autoCloseAfterN: autoCloseAfterN === '' ? null : Number(autoCloseAfterN),
    };

    if (!title.trim()) {
      showToast('請填寫問卷標題', 'error');
      return false;
    }

    // 草稿儲存：題目/選項完整性與後端 Zod 對齊，避免空標題/空選項觸發難讀的 400
    if (!isPublishedEditing && !(survey?.externalUrl)) {
      if (!validMinutes(minutes)) {
        showToast('基本填答時間請填 1 至 180 的整數分鐘', 'error');
        return false;
      }
      const qIssues = validateSurveyQuestions(questions);
      const msg = firstCompletenessMessage(qIssues);
      if (msg) {
        showToast(msg, 'error');
        if (qIssues[0]?.questionIndex != null) setSelectedQuestionIndex(qIssues[0].questionIndex);
        return false;
      }
    }

    const infoFields = {
      title, description, audienceCriteria,
      theme: {...theme, scratchCard: survey?.type==='standard' && supportsScratch(rewardMode,rewardPoints,survey.externalUrl) ? theme.scratchCard : undefined},
      coverImageUrl: coverImageUrl ?? null,
      welcomeImages,
      thankYouMessage: thankYouMessage.trim() || null,
      thankYouImages,
      thankYouRedirectUrl: thankYouRedirectUrl.trim() || null,
    };
    const savingRevision = editRevision.current;
    try {
      let updated: Survey;
      if (isPublishedEditing) {
        // 已發布問卷：只送資訊類白名單欄位（題目/獎勵/排程鎖定，後端亦會擋）
        updated = await updateSurvey.mutateAsync({
          editorRevision: publishedRevision.current,
          ...infoFields,
        });
        publishedRevision.current = updated.updatedAt;
      } else {
        updated = await updateSurvey.mutateAsync({
          ...await recovery.prepareSave(),
          questions,
          aiReviewModel: survey?.type === 'standard' && survey.aiReviewEnabled && !survey.externalUrl ? reviewModel : undefined,
          estimatedMinutes: survey?.externalUrl ? undefined : minutes ? Number(minutes) : null,
          ...infoFields,
          ...rewardFields, ...scheduleFields,
        });
      }
      // Published info is outside draft recovery. Only clear edits included in this save.
      if ((canEdit && !recovery.saved(updated.updatedAt)) || (isPublishedEditing && savingRevision !== editRevision.current)) {
        showToast('已儲存前一版，請再儲存最新變更', 'error');
        return false;
      }
      setDirty(false);
      if (!opts?.silent) showToast('已儲存變更', 'success');
      return updated;
    } catch (err) {
      if (isPublishedEditing && (err as { response?: { status?: number } })?.response?.status === 409) {
        showToast('問卷已更新，請先複製未儲存的內容，再重新整理。', 'error');
        return false;
      }
      recovery.failed(err);
      showAxiosError(err, '儲存失敗，請稍後再試。');
      return false;
    }
  };

  // Cmd/Ctrl+S 快速儲存草稿
  useEffect(() => {
    if (!canEditInfo) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        if (dirty && !updateSurvey.isPending) handleSave();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // Keep the shortcut bound to the latest form values, even while dirty stays true.
  }, [canEditInfo, dirty, updateSurvey.isPending, handleSave]);

  const openPublishConfirm = async () => {
    if (uploadsPending()) return;
    const issues = validateSurveyForPublish({
      title,
      questions,
      isExternal: !!survey?.externalUrl,
    });
    const blockMsg = firstCompletenessMessage(issues);
    if (blockMsg) {
      showToast(blockMsg, 'error');
      if (issues[0]?.questionIndex != null) setSelectedQuestionIndex(issues[0].questionIndex);
      return;
    }

    const requestedRevision = editRevision.current;
    setIsPreparingPublish(true);
    try {
      const draft = dirty ? await handleSave({ silent: true }) : survey;
      if (!draft) return;
      // A failed refetch can still return the previous draft's cached quote.
      const result = await refetchBudgetCheck();
      if (editRevision.current !== requestedRevision) {
        showToast('試算期間問卷已變更，請再按一次發布以重新確認預算。', 'info');
        return;
      }
      const budget = result.isSuccess ? result.data : undefined;
      const requiresBudget = survey?.type !== 'mutual' && (
        rewardMode === 'lottery' ? poolCoins > 0 : !survey?.externalUrl && (rewardPoints > 0||pool(theme.cards).cost>0)
      );
      if (requiresBudget && (
        !budget || !Number.isSafeInteger(budget.requiredAmount) || budget.requiredAmount <= 0 ||
        !Number.isSafeInteger(budget.walletBalance) || typeof budget.sufficient !== 'boolean'
      )) {
        showToast('無法確認最新預算，請稍後再試。', 'error');
        return;
      }
      if (!uploadsPending()) setPublishConfirm({ draft, budget });
    } finally {
      setIsPreparingPublish(false);
    }
  };

  const checkSurveyStatus = async (uncertain: boolean) => {
    const label = canEdit ? '發布狀態' : '問卷狀態';
    if (!onlineManager.isOnline()) showToast(`連線中斷，恢復後會自動查詢${label}。`, 'info');
    const latest = await refreshSurvey();
    if (!latest.isSuccess || !latest.data?.status) {
      showToast(`未能確認操作結果，請稍後查詢${label}。`, 'error');
      return;
    }
    const status = latest.data.status;
    const unchanged = canEdit ? status === 'draft' || status === 'rejected' : status === survey?.status;
    // The first read can arrive before the original write commits.
    if (uncertain && unchanged) {
      showToast(`${canEdit ? '發布' : '操作'}可能仍在處理，請稍後查詢${label}。`, 'info');
      return;
    }
    if (!unchanged) {
      void queryClient.invalidateQueries({ queryKey: ['surveys', 'mine'] });
      if (canEdit || status === 'closed') void queryClient.invalidateQueries({ queryKey: ['wallet'] });
    } else if (canEdit) {
      showToast('目前問卷尚未發布，請重新確認內容與預算。', 'info');
    }
    setUnconfirmedStatusId(null);
  };

  const handlePublish = async () => {
    const dialog = publishDialog.current;
    if (!dialog || !publishConfirm || isPreparingPublish || publishSurvey.isPending) return;
    // A paused refresh must not turn a reconnect into automatic publication.
    let submitted = false;
    let interrupted = !onlineManager.isOnline() || navigator.onLine === false;
    const unsubscribe = onlineManager.subscribe(online => { if (!online) interrupted = true; });
    setIsPreparingPublish(true);
    try {
      if (interrupted) throw new OfflineSurveyStatusError();
      let editorRevision = publishConfirm.draft.updatedAt;
      // 發布的是「伺服器上的」問卷 — 有未儲存變更（含一鍵補上的抽獎說明）先存再發布
      if (dirty) {
        const saved = await handleSave({ silent: true });
        // Saving the draft may finish after cancellation, navigation or a new confirmation.
        if (!saved || publishDialog.current !== dialog) return;
        editorRevision = saved.updatedAt;
      } else {
        // Another tab may have saved changes before the next background refresh.
        const latest = await refreshSurvey();
        if (publishDialog.current !== dialog) return;
        if (!latest.isSuccess || !sameDraft(publishConfirm.draft, latest.data)) {
          setPublishConfirm(null);
          setFeeAcknowledged(false);
          showToast(latest.isSuccess ? '問卷已更新，請重新檢查內容與預算。' : '無法確認最新問卷，請稍後再試。', 'error');
          return;
        }
      }
      if (interrupted) throw new OfflineSurveyStatusError();
      if (uploadsPending()) {
        setPublishConfirm(null);
        return;
      }
      submitted = true;
      await publishSurvey.mutateAsync({ id, editorRevision });
      setPublishConfirm(null);
      showToast('問卷已發布', 'success');
      // Don't use alert() — it blocks Playwright and delays React re-render.
      // The UI updates via TanStack query invalidation (status badge changes).
    } catch (err) {
      const code = (err as { response?: { status?: number } })?.response?.status;
      if (submitted && (isMutationOutcomeUnknown(err) || code === 408 || (code ?? 0) >= 500)) {
        setPublishConfirm(null);
        setFeeAcknowledged(false);
        setUnconfirmedStatusId(id);
        await checkSurveyStatus(true);
        return;
      }
      if (code === 409) {
        setPublishConfirm(null);
        setFeeAcknowledged(false);
        void refreshSurvey();
      }
      showAxiosError(err, '發布問卷失敗，請稍後再試。');
    } finally {
      unsubscribe();
      setIsPreparingPublish(false);
    }
  };

  const handleStatusError = (err: unknown, fallback: string) => {
    const code = (err as { response?: { status?: number } })?.response?.status;
    const uncertain = isMutationOutcomeUnknown(err) || code === 408 || (code ?? 0) >= 500;
    if (!uncertain) showAxiosError(err, fallback);
    // A competing status change can also cause a 400 or 409 rejection.
    if (uncertain || code === 400 || code === 409) {
      setUnconfirmedStatusId(id);
      void checkSurveyStatus(uncertain);
    }
  };

  const handlePause = async () => {
    try {
      await pauseSurvey.mutateAsync(id);
    } catch (err) {
      handleStatusError(err, '下架失敗，請稍後再試。');
    }
  };

  const handleClose = async () => {
    try {
      await closeSurvey.mutateAsync(id);
    } catch (err) {
      handleStatusError(err, '結案失敗，請稍後再試。');
    }
  };

  const handleRepublish = async () => {
    try {
      await publishSurvey.mutateAsync(id);
    } catch (err) {
      handleStatusError(err, '重新上架失敗，請稍後再試。');
    }
  };

  // 抽獎問卷：問卷說明應寫明「此問卷為抽獎項目、獎項、幾份、如何抽」— 一鍵補上
  const descriptionMentionsLottery = description.includes('抽獎');
  const appendLotteryNotice = () => {
    const drawRule = lotteryDrawRule({
      lotteryWinnerCount,
      lotteryDrawMode,
      lotteryDrawAt: lotteryDrawMode === 'scheduled' ? localInputToIso(lotteryDrawAt) : null,
    });
    const notice = `【抽獎說明】此問卷為抽獎項目：完成填答並通過品質審核即獲得抽獎資格。獎項：${poolCoins ? poolCoins+' 問幣' : lotteryPrize.trim() || '（請填寫獎項）'}，共 ${lotteryWinnerCount} 份。開獎方式：${drawRule}，中獎將以站內通知告知。`;
    setDescription((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${notice}` : notice));
    // Only the description changes, so keep the current confirmation open.
    setDirty(true);
  };

  const handleDelete = async () => {
    if (!confirm('確定要刪除這份草稿問卷嗎？')) return;

    try {
      await deleteSurvey.mutateAsync(id);
      router.push('/dashboard');
    } catch (err) {
      showAxiosError(err, '刪除問卷失敗，請稍後再試。');
    }
  };

  const updateQuestion: typeof setQuestion = (index, change) => {
    setQuestion(index, change);
    markDirty();
  };

  // Switching panels unmounts the current image uploaders and cancels their requests.
  const selectPanel = (index: number) => {
    const next = index === -1 ? null : index;
    if (next !== selectedQuestionIndex && !uploadsPending()) setSelectedQuestionIndex(next);
  };

  const handleMove = (from: number, to: number) => {
    setQuestions(prev => moveQuestion(prev, from, to));
    if (selectedQuestionIndex !== null) setSelectedQuestionIndex(to);
    markDirty();
    requestAnimationFrame(() => {
      const target = document.getElementById(`question-type-${to}`);
      target?.scrollIntoView({ block: 'center' });
      target?.focus({ preventScroll: true });
    });
  };

  const removeQuestion = (index: number) => {
    setQuestions((prev) => reindexQuestions(prev.filter((_, idx) => idx !== index)));
    // Adjust selected index
    setSelectedQuestionIndex((prev) => {
      if (prev === null) return null;
      if (prev === index) return null;
      if (prev > index) return prev - 1;
      return prev;
    });
    markDirty();
  };

  const addQuestion = (
    type: SurveyQuestion['type'] = 'single_choice',
    presetConfig?: Record<string, unknown>,
  ) => {
    if (questions.length >= MAX_SURVEY_QUESTIONS || uploadsPending()) return;
    const newIndex = questions.length;
    setQuestions((prev) => {
      if (prev.length >= MAX_SURVEY_QUESTIONS) return prev;
      const isYesNo = presetConfig?.variant === 'yes_no';
      const isChoice = type === 'single_choice' || type === 'multiple_choice';
      const options = isYesNo
        ? [{ id: 'yes', label: '是', sortOrder: 0 }, { id: 'no', label: '否', sortOrder: 1 }]
        : isChoice
          ? [{ id: crypto.randomUUID(), label: '', sortOrder: 0 }, { id: crypto.randomUUID(), label: '', sortOrder: 1 }]
          : undefined;

      let config: Record<string, unknown> | undefined = presetConfig ? { ...presetConfig } : undefined;
      if (type === 'matrix') {
        const preMatrix = (presetConfig?.matrix as { multiple?: boolean } | undefined) ?? {};
        config = {
          matrix: {
            rows: [''],
            columns: ['非常不同意', '不同意', '普通', '同意', '非常同意'],
            ...(preMatrix.multiple ? { multiple: true } : {}),
          },
        };
      }

      const newQ: SurveyQuestion = {
        type,
        title: '',
        sortOrder: prev.length,
        isRequired: true,
        ...(options ? { options } : {}),
        ...(config ? { config } : {}),
      };
      return [...prev, newQ];
    });
    setSelectedQuestionIndex(newIndex);
    markDirty();
  };

  const handleReorder = (reordered: SurveyQuestion[]) => {
    if (selectedQuestionIndex !== null && uploadsPending()) return;
    setQuestions(reindexQuestions(reordered));
    setSelectedQuestionIndex(null);
    markDirty();
  };

  const duplicateQuestion = (index: number) => {
    if (questions.length >= MAX_SURVEY_QUESTIONS || uploadsPending()) return;
    setQuestions(prev => duplicateAt(prev, index));
    setSelectedQuestionIndex(index + 1);
    markDirty();
  };

  if (isLoading || (survey && !initialized && !redirectToStats)) {
    return <LoadingSpinner label="正在載入問卷" />;
  }
  if (!survey) return <div className="p-10 text-sm text-destructive">找不到問卷。</div>;
  if (redirectToStats) {
    return <div className="p-10 text-sm text-muted-foreground">正在開啟問卷分析工作台…</div>;
  }

  // ─── Sidebar: Questions tab content ────────────────────────────
  const questionsSidebar = (
    <div>
      {questions.length > 0 && (
        <div className="border-b border-border px-3 py-2 text-[11px] text-muted-foreground">
          共 {questions.length} / {MAX_SURVEY_QUESTIONS} 題（{questions.filter((qq) => qq.isRequired).length} 必填）· {minutes && validMinutes(minutes) ? '基本填答時間 ' + minutes : '預估填答約 ' + estimateFillMinutes(questions.length)} 分鐘
        </div>
      )}
      {canEdit && (questions.length === 0 || (questions.length === 1 && !questions[0].title)) && (
        <div className="border-b border-border px-3 py-2">
          <p className="mb-1.5 text-[11px] font-semibold text-muted-foreground">從範本快速建立</p>
          <div className="flex flex-wrap gap-1.5">
            {SURVEY_TEMPLATES.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  if (uploadsPending()) return;
                  setQuestions(t.build());
                  setSelectedQuestionIndex(null);
                  markDirty();
                }}
                className="rounded-full border border-[#126b8a]/30 bg-[#126b8a]/5 px-2.5 py-1 text-[11px] font-medium text-[#126b8a] hover:bg-[#126b8a]/10"
                title={t.description}
              >
                {t.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <QuestionBlockList
        questions={questions}
        canEdit={canEdit}
        onReorder={handleReorder}
        onDelete={removeQuestion}
        onAdd={addQuestion}
        onDuplicate={duplicateQuestion}
        onUpdateQuestion={(idx, next) => updateQuestion(idx, next)}
        selectedIndex={selectedQuestionIndex ?? -1}
        onSelect={selectPanel}
      />
    </div>
  );

  // ─── Sidebar: Styling tab content ──────────────────────────────
  const stylingSidebar = (
    <div>
      {dirty && canEditInfo && (
        <div className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          樣式已變更，需按右上角「儲存變更」（或 Ctrl+S）才會套用到填答頁。
        </div>
      )}
      <SurveyStylePanel
        value={theme}
        onChange={(next) => {
          setTheme({...next,cards:theme.cards,social:theme.social,scratchCard:theme.scratchCard});
          markDirty();
        }}
        disabled={!canEditInfo}
      />
    </div>
  );

  // ─── Sidebar: Rewards tab content ──────────────────────────────
  const rewardsSidebar = (
    <div>
    <RewardsPanel
      hideMode={process.env.NEXT_PUBLIC_CLOSED_BETA==='1'}
      isMutual={survey.type === 'mutual'}
      rewardPoints={rewardPoints}
      rewardMode={rewardMode}
      poolCoins={poolCoins}
      onPoolCoinsChange={v=>{setPoolCoins(v);markLotteryChanged();}}
      lotteryPrize={lotteryPrize}
      lotteryWinnerCount={lotteryWinnerCount}
      lotteryDrawMode={lotteryDrawMode}
      lotteryDrawAt={lotteryDrawAt}
      lotteryTermsAccepted={lotteryTermsAccepted}
      targetCount={targetCount}
      deadlineTier={deadlineTier}
      feeAcknowledged={feeAcknowledged}
      onFeeAcknowledgedChange={setFeeAcknowledged}
      onRewardChange={(v) => {
        setRewardPoints(v);
        setFeeAcknowledged(false);
        markDirty();
      }}
      onTargetChange={(v) => {
        setTargetCount(v);
        setFeeAcknowledged(false);
        markDirty();
      }}
      onRewardModeChange={(v) => {
        setRewardMode(v);
        if (v === 'lottery') setLotteryTermsAccepted(false);
        markDirty();
      }}
      onLotteryPrizeChange={(v) => {
        setLotteryPrize(v);
        markLotteryChanged();
      }}
      onLotteryWinnerCountChange={(v) => {
        setLotteryWinnerCount(v);
        markLotteryChanged();
      }}
      onLotteryDrawModeChange={(v) => {
        setLotteryDrawMode(v);
        markLotteryChanged();
      }}
      onLotteryDrawAtChange={(v) => {
        setLotteryDrawAt(v);
        markLotteryChanged();
      }}
      onLotteryTermsAcceptedChange={(v) => {
        setLotteryTermsAccepted(v);
        markDirty();
      }}
      onTierChange={(v) => {
        setDeadlineTier(v);
        setFeeAcknowledged(false);
        markDirty();
      }}
      pricingAdvice={pricingAdvice.data}
      pricingLoading={pricingAdvice.isPending}
      disabled={!canEdit}
    />
    {process.env.NEXT_PUBLIC_CLOSED_BETA==='1' && survey.type==='standard' && !survey.externalUrl &&
      <div className="px-3"><CardPool cards={theme.cards} target={Math.min(targetCount,Number(autoCloseAfterN)||targetCount)} disabled={!canEdit} change={cards=>{setTheme(prev=>({...prev,cards}));markDirty()}}/></div>}
    {process.env.NEXT_PUBLIC_CLOSED_BETA==="1" && survey.type==="standard" && !survey.externalUrl &&
      <div className="px-3"><CommunitySettings value={theme.social} disabled={!canEditInfo}
        onChange={social=>{setTheme(prev=>({...prev,social}));markDirty()}}/></div>}
    {survey.type==='standard' && !survey.externalUrl && rewardMode==='fixed' &&
      <div className="px-3"><ScratchOptions style={theme.scratchCard} amount={rewardPoints} disabled={!canEdit}
        onChange={scratchCard=>{setTheme(prev=>({...prev,scratchCard}));markDirty()}}/></div>}
    {survey.type === 'standard' && !survey.externalUrl && rewardMode === 'fixed' &&
      <BrandReward value={brand} disabled={!canEdit} onChange={v => { setBrand(v); markDirty(); }} />}
    </div>
  );

  // ─── Sidebar: Settings tab content ─────────────────────────────
  const settingsSidebar = (
    <div className="space-y-4 p-3">
      <div>
        <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          受眾鎖定
        </h3>
        <AudienceTargeting
          value={audience}
          onChange={(next) => {
            setAudience(next);
            markDirty();
          }}
          showReputation={false}
          disabled={!canEditInfo}
        />
      </div>

      <div>
        <div className="mb-2 flex items-center gap-1.5">
          <h3 className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            最低信譽分
          </h3>
          <ReputationInfoIcon />
        </div>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={minReputation}
          onChange={(e) => {
            setMinReputation(Number(e.target.value));
            markDirty();
          }}
          disabled={!canEditInfo}
          className="w-full"
        />
        <span className="text-xs text-muted-foreground">{minReputation}</span>
      </div>

      <div>
        <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          排程與自動關閉
        </h3>
        {process.env.NEXT_PUBLIC_CLOSED_BETA!=='1'&&<><label className="mb-1 block text-xs font-medium">排程發布時間</label>
        <input
          type="datetime-local"
          value={scheduledPublishAt}
          onChange={(e) => {
            setScheduledPublishAt(e.target.value);
            markDirty();
          }}
          disabled={!canEdit}
          className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs disabled:opacity-60"
        />
        <p className="mt-1 text-[11px] text-muted-foreground">留空則需手動發布。</p></>}

        <label className="mb-1 mt-3 block text-xs font-medium">自動關閉時間</label>
        <input
          type="datetime-local"
          value={autoCloseAt}
          onChange={(e) => {
            setAutoCloseAt(e.target.value);
            markDirty();
          }}
          disabled={!canEdit}
          className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs disabled:opacity-60"
        />

        <label className="mb-1 mt-3 block text-xs font-medium">達 N 份自動關閉</label>
        <input
          type="number"
          min={1}
          placeholder="不限"
          value={autoCloseAfterN}
          onChange={(e) => {
            setAutoCloseAfterN(e.target.value === '' ? '' : Number(e.target.value));
            markDirty();
          }}
          disabled={!canEdit}
          className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs disabled:opacity-60"
        />
      </div>

      {canEdit && (
        <button
          type="button"
          onClick={handleDelete}
          className="w-full rounded-md border border-destructive/30 py-2 text-xs text-destructive hover:bg-destructive/10 transition-colors"
        >
          刪除問卷
        </button>
      )}
    </div>
  );

  // ─── Determine what to show in center content ──────────────────
  const centerContent = (() => {
    // If a specific question is selected, show its editor
    // 結束設定（感謝頁面）面板：selectedQuestionIndex === -2
    if (selectedQuestionIndex === -2) {
      return (
        <div className="space-y-5">
          <div>
            <h2 className="text-base font-semibold"><Flag aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 結束設定</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              填答者完成問卷後看到的感謝頁面。可自訂文字、插入圖片，或設定完成後導向的網址。留空則使用預設感謝畫面。
            </p>
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium">感謝文字（選填）</label>
            <textarea
              value={thankYouMessage}
              onChange={(e) => { setThankYouMessage(e.target.value); markDirty(); }}
              readOnly={!canEditInfo}
              maxLength={1000}
              placeholder="例：感謝你的填寫！你的意見對我們非常重要。"
              className="h-28 w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60"
            />
            <p className="mt-1 text-right text-[11px] text-muted-foreground">{thankYouMessage.length}/1000</p>
          </div>

          {canEditInfo && (
            <div>
              <label className="mb-1 block text-sm font-medium">感謝頁圖片（選填，依序顯示）</label>
              <WelcomeImagesEditor
                value={thankYouImages}
                onChange={(next) => { setThankYouImages(next); markDirty(); }}
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-sm font-medium">完成後導向網址（選填）</label>
            <input
              type="url"
              value={thankYouRedirectUrl}
              onChange={(e) => { setThankYouRedirectUrl(e.target.value); markDirty(); }}
              readOnly={!canEditInfo}
              placeholder="https://example.com/thanks"
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              設定後感謝頁會顯示「前往」按鈕讓填答者跳轉（不會強制自動跳轉）。僅支援 http / https。
            </p>
          </div>
        </div>
      );
    }

    if (selectedQuestionIndex !== null && selectedQuestionIndex >= 0 && selectedQuestionIndex < questions.length) {
      const q = questions[selectedQuestionIndex];
      return canEdit ? (
        <QuestionEditor siblings={questions}
          onMove={handleMove}
          questionCount={questions.length}
          question={q}
          key={q[questionKey]}
          index={selectedQuestionIndex}
          onChange={(next) => updateQuestion(selectedQuestionIndex, next)}
          onRemove={() => removeQuestion(selectedQuestionIndex)}
          onDuplicate={() => duplicateQuestion(selectedQuestionIndex)}
          jumpTargets={questions
            .map((qq, idx) => ({ question: qq, idx }))
            .filter(({ idx }) => idx > selectedQuestionIndex)
            .map(({ question: qq, idx }) => ({ index: idx, title: qq.title }))}
          ratingSiblings={questions
            .map((qq, idx) => ({ q: qq, idx }))
            .filter(({ q: qq, idx }) => qq.type === 'rating' && idx !== selectedQuestionIndex)
            .map(({ q: qq, idx }) => ({ index: idx, title: qq.title }))}
        />
      ) : (
        <div className="rounded-lg border border-border p-4 text-sm">
          <span className="text-xs text-muted-foreground">Q{selectedQuestionIndex + 1} — {QUESTION_TYPE_LABELS[q.type] ?? q.type}</span>
          <p className="mt-1 font-medium">{q.title}</p>
        </div>
      );
    }

    // Default: show all content (overview mode)
    return (
      <div className="space-y-6">
        {/* 已發布資訊編輯模式提示 */}
        {isPublishedEditing && (
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
            <InlineIcon icon={PencilLine} /> <span className="font-semibold">資訊編輯模式</span> —
            可修改標題、說明、圖片、樣式、感謝頁與受眾條件；
            <span className="font-semibold">題目與獎勵已鎖定</span>（修改會使既有填答失效）。
            改完按右上角「儲存變更」立即生效。
          </div>
        )}

        {/* Budget warning */}
        {canEdit && budgetCheck && !budgetCheck.sufficient && budgetCheck.requiredAmount > 0 && (
          <div className="rounded-lg border border-yellow-300 bg-yellow-50 px-4 py-3 text-sm text-yellow-900">
            預算不足，無法發布。需要 {wenCoins(budgetCheck.requiredAmount)}，錢包餘額 {wenCoins(budgetCheck.walletBalance)}。<Link href="/wallet" className="underline">查看錢包</Link>。
          </div>
        )}

        {/* AI Draft panel */}
        {process.env.NEXT_PUBLIC_CLOSED_BETA !== '1' && canEdit && (
          <AiDraftPanel
            onApply={(draft) => {
              setTitle(draft.title);
              setDescription(draft.description ?? '');
              setQuestions(draft.questions.map((q, idx) => ({ ...q, sortOrder: idx })));
              markDirty();
            }}
          />
        )}

        {/* AI Improve */}
        {process.env.NEXT_PUBLIC_CLOSED_BETA !== '1' && survey.questions.length > 0 && <AiImprovePanel surveyId={survey.id} />}

        {/* Anti-cheat */}
        {process.env.NEXT_PUBLIC_CLOSED_BETA !== '1' && canEdit && questions.length > 0 && (
          <AntiCheatPanel
            key={survey.updatedAt}
            surveyId={survey.id}
            model={reviewModel}
            persistModel={survey.type === 'standard' && !!survey.aiReviewEnabled && !survey.externalUrl}
            onModelChange={next => {
              setReviewModel(next);
              if (survey.type === 'standard' && survey.aiReviewEnabled && !survey.externalUrl) markDirty();
            }}
            questions={questions}
            onApplyChecks={(next) => {
              if (next.length > MAX_SURVEY_QUESTIONS) return;
              setQuestions(next);
              markDirty();
              showToast('已加入 ' + (next.length - questions.length) + ' 題檢核題，請儲存草稿。', 'success');
            }}
          />
        )}

        {/* Basic Info section */}
        <section className="space-y-3 rounded-lg border border-border p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">基本資訊</h2>
          <input
            type="text"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              markDirty();
            }}
            readOnly={!canEditInfo}
            aria-label="問卷標題"
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm disabled:opacity-60"
          />
          <textarea
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              markDirty();
            }}
            readOnly={!canEditInfo}
            rows={3}
            maxLength={2000}
            aria-label="問卷說明"
            className="w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm disabled:opacity-60"
          />
          {!survey.externalUrl && <CompletionTimeField value={minutes} count={questions.length} disabled={!canEdit}
            onChange={value => { setMinutes(value); markDirty(); }} />}
          {canEdit && description.length > 1700 && (
            <p className="-mt-1 text-right text-[11px] text-muted-foreground">{description.length} / 2000</p>
          )}
          {canEditInfo && (
            <ImageUploader
              value={coverImageUrl}
              onChange={(url) => {
                setCoverImageUrl(url);
                markDirty();
              }}
              label="封面圖片（顯示於任務卡片與問卷歡迎頁）"
            />
          )}
          {canEditInfo && (
            <WelcomeImagesEditor
              value={welcomeImages}
              onChange={(next) => {
                setWelcomeImages(next);
                markDirty();
              }}
            />
          )}
        </section>

        {/* Questions section */}
        <section className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            題目（{questions.length} / {MAX_SURVEY_QUESTIONS} 題）
          </h2>

          {questions.map((q, index) =>
            canEdit ? (
              <QuestionEditor siblings={questions}
                onMove={handleMove}
                questionCount={questions.length}
                key={q[questionKey]}
                question={q}
                index={index}
                onChange={(next) => updateQuestion(index, next)}
                onRemove={() => removeQuestion(index)}
                onDuplicate={() => duplicateQuestion(index)}
                jumpTargets={questions
                  .map((qq, idx) => ({ question: qq, idx }))
                  .filter(({ idx }) => idx > index)
                  .map(({ question: qq, idx }) => ({ index: idx, title: qq.title }))}
                ratingSiblings={questions
                  .map((qq, idx) => ({ q: qq, idx }))
                  .filter(({ q: qq, idx }) => qq.type === 'rating' && idx !== index)
                  .map(({ q: qq, idx }) => ({ index: idx, title: qq.title }))}
              />
            ) : (
              <div key={index} className="rounded-lg border border-border p-4 text-sm">
                <span className="text-xs text-muted-foreground">Q{index + 1} — {QUESTION_TYPE_LABELS[q.type] ?? q.type}</span>
                <p className="mt-1 font-medium">{q.title}</p>
              </div>
            ),
          )}

          {canEdit && (
            <button
              type="button"
              onClick={() => addQuestion('single_choice')}
              disabled={questions.length >= MAX_SURVEY_QUESTIONS}
              className="w-full rounded-lg border-2 border-dashed border-border py-3 text-sm text-muted-foreground enabled:hover:border-primary/50 enabled:hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
            >
              + 新增題目
            </button>
          )}
        </section>
      </div>
    );
  })();

  return (
    <ImageUploadContext.Provider value={trackUpload}>
      {toastNode}
      <SurveyEditorShell
        surveyTitle={title}
        onTitleChange={(t) => {
          setTitle(t);
          markDirty();
        }}
        canEdit={canEditInfo}
        canPublish={canEdit}
        statusLabel={needsStatusCheck ? '狀態待確認' : STATUS_LABELS[survey.status] ?? survey.status}
        surveyStatus={needsStatusCheck || (dirty && !canEditInfo) ? undefined : survey.status}
        dirty={dirty}
        imageUploadPending={isUploading}
        savePending={updateSurvey.isPending}
        publishPending={publishSurvey.isPending || isPreparingPublish || (needsStatusCheck && fetchStatus !== 'idle')}
        onCheckStatus={needsStatusCheck ? () => checkSurveyStatus(false) : undefined}
        onSave={handleSave}
        onPublish={openPublishConfirm}
        onBack={() => {
          if (hasUnsavedChanges && !confirm('有未儲存的變更，確定要離開嗎？')) return;
          router.push('/dashboard');
        }}
        onPause={handlePause}
        pausePending={pauseSurvey.isPending}
        onClose={handleClose}
        closePending={closeSurvey.isPending}
        onRepublish={handleRepublish}
        republishPending={publishSurvey.isPending}
        questionsSidebar={questionsSidebar}
        flowSidebar={<QuestionFlow questions={questions} current={selectedQuestionIndex ?? undefined} onSelect={selectPanel} />}
        stylingSidebar={stylingSidebar}
        rewardsSidebar={rewardsSidebar}
        settingsSidebar={settingsSidebar}
        previewOpen={showPreview}
        onPreviewToggle={() => setShowPreview((prev) => !prev)}
        previewPane={
          <SurveyPreviewPlayer
            title={title}
            description={description}
            coverImageUrl={coverImageUrl}
            questions={questions}
            logicRules={survey.logicRules}
            theme={theme}
          />
        }
      >
        {recovery.controls}
        {centerContent}
      </SurveyEditorShell>

      {/* Full-screen preview modal */}
      <SurveyPreviewModal
        title={title}
        description={description}
        coverImageUrl={coverImageUrl}
        questions={questions}
        logicRules={survey.logicRules}
        theme={theme}
        open={showPreview}
        onClose={() => setShowPreview(false)}
      />

      {/* 發布確認 modal（含預算試算） */}
      {publishConfirm && (() => {
        const { budget } = publishConfirm;
        // 與後端 wallet.service.ts feeFor/unitCostFor 同公式（對齊 PLATFORM_FEE_RATE = 0.10）
        const PLATFORM_FEE_RATE = 0.10;
        const required = budget?.requiredAmount ?? 0;
        const publishIssues = validateSurveyForPublish({
          title,
          questions,
          isExternal: !!survey?.externalUrl,
        });
        const incomplete = publishIssues.length > 0;
        const balance = budget?.walletBalance ?? 0;
        const insufficient = required > 0 && !!budget && !budget.sufficient;
        const hasReward = rewardMode==='fixed' && survey?.type !== 'mutual' && required > 0;
        const coverage = hasReward && deadlineTier==='critical' ? budget?.guarantee : undefined;
        const needAck = hasReward && !feeAcknowledged;
        const effectivePerShare = Math.round(rewardPoints * (DEADLINE_TIER_OPTIONS.find((o) => o.value === deadlineTier)?.multiplier ?? 1));
        const feePerShare = Math.ceil(effectivePerShare * PLATFORM_FEE_RATE);
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            onClick={() => { if (!publishSurvey.isPending) setPublishConfirm(null); }}
          >
            <div
              key={id}
              ref={publishDialog}
              className="max-h-[90dvh] w-full max-w-sm overflow-y-auto rounded-xl bg-white p-5 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <h2 className="text-base font-semibold text-foreground">確認發布問卷</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                {publishNotice(survey)}
              </p>

              {scheduledPublishAt && new Date(scheduledPublishAt).getTime() > Date.now() && (
                <p className="mt-3 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-700">
                  <Clock3 aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 此問卷已排程於 {new Date(scheduledPublishAt).toLocaleString('zh-TW')} 自動發布。立即發布將略過排程、馬上上架。
                </p>
              )}

              {/* 固定獎金摘要 */}
              {!survey.externalUrl && survey.type !== 'mutual' && rewardMode === 'fixed' && rewardPoints > 0 && (
                <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
                  <p className="font-bold"><Gift aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 固定問幣獎勵</p>
                  <ul className="mt-1.5 space-y-1">
                    <li>• 每份獎勵：<b>{wenCoins(effectivePerShare)}</b></li>
                    <li>• 目標份數：<b>{targetCount.toLocaleString()} 份</b></li>
                    <li>自發布起開放 {DEADLINE_TIER_OPTIONS.find(o=>o.value===deadlineTier)?.days} 天。無效回覆不計費，結案退還未用預算。</li>
                    {deadlineTier==='critical' && <li>完整開放 24 小時未達標，複核後全額退還含手續費的問幣。自行暫停或提早結案僅退未用預算。</li>}
                  </ul>
                </div>
              )}

              {brand.enabled && rewardMode==='fixed' && !survey?.externalUrl && survey?.type==='standard' &&
                <p className="mt-3 break-all rounded-lg bg-teal-50 p-3 text-xs text-teal-900">通過審核後每人加發一張「{brand.title}」，限店員核銷一次。用券至 {brand.until.replace('T',' ')}</p>}
              {rewardMode === 'lottery' && (
                <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
                  <p className="font-bold"><Gift aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 此問卷為抽獎問卷</p>
                  <ul className="mt-1.5 space-y-1">
                    <li>• 獎項：<b>{poolCoins ? poolCoins+' 問幣' : lotteryPrize || '（尚未填寫，請先設定獎項）'}</b></li>
                    <li>• 名額：<b>{lotteryWinnerCount} 名</b>中獎者</li>
                    <li>
                      • 開獎方式：<b>
                        {lotteryDrawMode === 'when_full'
                          ? '收滿目標份數後自動開獎'
                          : lotteryDrawMode === 'scheduled'
                            ? `指定時間開獎（${lotteryDrawAt ? new Date(lotteryDrawAt).toLocaleString('zh-TW') : '未設定時間'}）`
                            : '收滿後由你手動開獎'}
                      </b>
                    </li>
                  </ul>
                  <p className="mt-1.5 text-amber-700">
                    {poolCoins ? '獎池全額預留，開獎後自動入帳，未抽出的問幣退回錢包。' : '發布即代表你承諾於開獎後 7 日內交付獎品。平台將追蹤履約。'}
                  </p>
                  {descriptionMentionsLottery ? (
                    <p className="mt-2 text-emerald-700"><InlineIcon icon={Check} size={14} /> 問卷說明已提及抽獎資訊。</p>
                  ) : (
                    <div className="mt-2 rounded-md border border-amber-300 bg-white/70 px-2.5 py-2">
                      <p className="font-semibold"><InlineIcon icon={TriangleAlert} size={15} /> 問卷說明尚未提及抽獎</p>
                      <p className="mt-0.5">
                        請在問卷說明寫明：<b>此問卷為抽獎項目、獎項是什麼、共幾份、如何抽出</b>，讓填答者一眼看懂。
                      </p>
                      <button
                        type="button"
                        onClick={appendLotteryNotice}
                        className="mt-1.5 rounded border border-amber-400 px-2 py-1 font-semibold text-amber-800 hover:bg-amber-100"
                      >
                        一鍵補上抽獎說明
                      </button>
                    </div>
                  )}
                </div>
              )}

              {coverage && <p role="status" className={coverage.allowed ? 'mt-3 text-sm text-teal-800' : 'mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-900'}>
                {coverage.allowed ? '符合超急保證，依目前受眾及單案預算上限，最多可設 '+coverage.maxTarget+' 份。發布後受眾條件將鎖定。' : coverage.reason}
              </p>}
              {required > 0 ? (
                <div className="mt-4 space-y-2 rounded-lg border border-border bg-muted/20 p-3 text-sm">
                  {rewardMode === 'fixed' && (
                    <>
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">
                          每份獎勵{deadlineTier !== 'standard' ? `（加急 ${DEADLINE_TIER_OPTIONS.find((o) => o.value === deadlineTier)?.multiplier ?? 1}x）` : ''}
                        </span>
                        <span>{wenCoins(effectivePerShare)}</span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">每份手續費（10%）</span>
                        <span>{wenCoins(feePerShare)}</span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">獎金小計 × {targetCount.toLocaleString()} 份</span>
                        <span>{wenCoins((effectivePerShare * targetCount))}</span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">平台手續費 × {targetCount.toLocaleString()} 份</span>
                        <span>{wenCoins((feePerShare * targetCount))}</span>
                      </div>
                      <div className="border-t border-border" />
                    </>
                  )}
                  <div className="flex justify-between">
                    {pool(theme.cards).cost>0&&<span>含 {pool(theme.cards).count} 張刮刮卡 · {pool(theme.cards).cost} 問幣</span>}
                    <span className="text-muted-foreground">{pool(theme.cards).cost>0?'發布所需預算':'實際鎖定預算'}</span>
                    <span className="font-semibold">{wenCoins(required)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">錢包餘額</span>
                    <span className="font-semibold">{wenCoins(balance)}</span>
                  </div>
                  <div className="flex justify-between border-t border-border pt-2">
                    <span className="text-muted-foreground">發布後餘額</span>
                    <span className={`font-semibold ${insufficient ? 'text-destructive' : 'text-foreground'}`}>
                      {wenCoins((balance - required))}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="mt-4 rounded-lg border border-border bg-muted/20 p-3 text-sm text-muted-foreground">
                  此問卷不需鎖定預算（互惠 / 無問幣獎勵）。
                </div>
              )}

              {insufficient && (
                <p className="mt-3 text-xs text-destructive">
                  錢包餘額不足，請先{' '}
                  <Link href="/wallet" className="underline">查看錢包</Link>。
                </p>
              )}

              {publishIssues.length > 0 && (
                <ul className="mt-3 space-y-1 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                  {publishIssues.slice(0, 5).map((issue) => (
                    <li key={issue.path}>• {issue.message}</li>
                  ))}
                  {publishIssues.length > 5 && (
                    <li>…還有 {publishIssues.length - 5} 項需修正</li>
                  )}
                </ul>
              )}

              {hasReward && (
                <label className="mt-3 flex cursor-pointer items-start gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={feeAcknowledged}
                    onChange={(e) => setFeeAcknowledged(e.target.checked)}
                    className="mt-0.5 shrink-0"
                  />
                  <span>
                    我已確認每份獎勵 <b>{wenCoins(effectivePerShare)}</b>、共 <b>{targetCount.toLocaleString()}</b> 份，
                    含平台 10% 手續費，<b>實際鎖定 {wenCoins(required)}</b>。
                  </span>
                </label>
              )}
              {needAck && (
                <p className="mt-2 text-xs text-amber-600">
                  請先勾選上方確認，才能發布。
                </p>
              )}

              {publishSurvey.isPending && (
                <p role="status" className="mt-3 text-sm">發布請求已送出，隱藏視窗後仍會繼續處理。</p>
              )}
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPublishConfirm(null)}
                  className="rounded-md border border-input px-4 py-2 text-sm text-muted-foreground hover:bg-muted"
                >
                  {publishSurvey.isPending ? '隱藏進度' : '取消'}
                </button>
                <button
                  type="button"
                  onClick={handlePublish}
                  disabled={coverage?.allowed===false || insufficient || incomplete || needAck || isPreparingPublish || publishSurvey.isPending || updateSurvey.isPending}
                  className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                >
                  {publishSurvey.isPending ? '發布中…'
                    : isPreparingPublish && !dirty ? '確認最新版本中…'
                    : isPreparingPublish || updateSurvey.isPending ? '儲存草稿中…'
                    : dirty ? '儲存並發布' : '確認發布'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </ImageUploadContext.Provider>
  );
}
