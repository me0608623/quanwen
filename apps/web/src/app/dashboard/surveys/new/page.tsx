'use client';
import {CardPool} from '@/components/card-pool';
import {pool} from '@/lib/card-levels';
import {CommunitySettings,type Social} from '@/components/paper-friends';
import { ScratchOptions, type ScratchStyle, supportsScratch } from '@/components/scratch-card';
import {EditorGuide} from '@/components/member-guide';
import { Reach,LaunchTools,Quote} from '@/components/member-launch';

import { useHydrated } from '@/hooks/use-hydrated';
import { RewardsPanel } from '@/components/survey-editor/rewards-panel';
import { wenCoins } from '@/lib/rewards';
import {
  Check,
  Coins,
  Eye,
  FileInput,
  GitBranch,
  Handshake,
  Link2,
  ListOrdered,
  PencilLine,
  TriangleAlert,
} from 'lucide-react';
import { InlineIcon } from '@/components/icons/inline-icon';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCreateSurvey, SurveyQuestion, AiDraftResult, SURVEY_CATEGORY_LABELS, DEADLINE_TIER_OPTIONS, type SurveyCategory, type AudienceCriteria, type DeadlineTier } from '@/hooks/use-surveys';
import { usePricingAdvice } from '@/hooks/use-pricing';
import { CompletionTimeField, validMinutes } from '@/components/survey-editor/completion-time-field';
import { questionKey, useEditorQuestions } from '@/hooks/use-editor-questions';
import { MAX_SURVEY_QUESTIONS, duplicateAt, moveQuestion, reindexQuestions } from '@/lib/editor-order';
import { Button } from '@/components/ui/button';
import { QuestionFlow } from '@/components/survey-editor/question-flow';
import { cn } from '@/lib/utils';
import { QuestionEditor } from '@/components/survey-editor/question-editor';
import { useTaskModel } from '@/hooks/use-task-model';
import { SurveyModelSelect } from '@/components/survey-editor/survey-model-select';
import { IndustryTemplates } from '@/components/survey-editor/industry-templates';
import { AiDraftPanel } from '@/components/survey-editor/ai-draft-panel';
import { SURVEY_TEMPLATES, type SurveyTemplate } from '@/lib/survey-templates';
import { PricingAdviceCard } from '@/components/survey-editor/pricing-advice-card';
import { AudienceTargeting } from '@/components/survey-editor/audience-targeting';
import { SurveyPreviewPlayer } from '@/components/survey-editor/survey-preview-player';
import { ImageUploadContext, ImageUploader, useImageUploadGuard } from '@/components/survey-editor/image-uploader';
import { WelcomeImagesEditor } from '@/components/survey-editor/welcome-images-editor';
import { BrandReward, emptyBrand, brandFields } from '@/components/survey-editor/brand-reward';
import { useEditorRecovery } from '@/hooks/use-editor-recovery';
import { useUnsavedChangesGuard } from '@/hooks/use-unsaved-changes-guard';
import { extractApiError } from '@/lib/extract-error';
import { firstCompletenessMessage, validateSurveyQuestions } from '@/lib/survey-completeness';
import { useAppToast } from '@/components/ui/app-toast';

function localDateTimeInputValue(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const LOTTERY_PRIZE_EXAMPLES = [
  '饗食天堂平日晚餐券 2 張',
  '星巴克飲料券 10 份',
  '超商電子禮券 1 張',
];

function validExternalUrl(value: string) {
  if (value.length > 1000 || !/^https?:\/\//i.test(value)) return false;
  try { return !!new URL(value).hostname; } catch { return false; }
}

const defaultQuestion = (): SurveyQuestion => ({
  type: 'single_choice',
  title: '',
  sortOrder: 0,
  isRequired: true,
  options: [
    { id: crypto.randomUUID(), label: '', sortOrder: 0 },
    { id: crypto.randomUUID(), label: '', sortOrder: 1 },
  ],
});

export default function NewSurveyPage() {
  const hydrated = useHydrated();
  const router = useRouter();
  const createSurvey = useCreateSurvey();
  const { showToast, toastNode } = useAppToast();
  const { trackUpload, uploadsPending, isUploading } = useImageUploadGuard(showToast);

  const [type, setType] = useState<'standard' | 'mutual'>(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('mode') === 'mutual' ? 'mutual' : 'standard');
  const [category, setCategory] = useState<SurveyCategory | ''>('');
  const [reviewModel, setReviewModel] = useTaskModel('review');
  const closedBeta = process.env.NEXT_PUBLIC_CLOSED_BETA === '1';
  const [aiReviewEnabled, setAiReviewEnabled] = useState(!closedBeta);
  const [externalUrl, setExternalUrl] = useState('');
  // 標準問卷：是否為「外部問卷」（Google 表單等，填答者跳轉填寫，站內不出題）
  const [isExternal, setIsExternal] = useState(false);
  const linkOnly = type === 'mutual' ? !!externalUrl.trim() : isExternal;
  const [estimatedMinutes, setEstimatedMinutes] = useState(10);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [coverImageUrl, setCoverImageUrl] = useState<string | undefined>(undefined);
  const [welcomeImages, setWelcomeImages] = useState<string[]>([]);
  const [cards,setCards]=useState<number[]>();
  const [social,setSocial]=useState<Social>();
  const [scratchCard,setScratchCard]=useState<ScratchStyle>();
  const [brand, setBrand] = useState(emptyBrand);
  const [rewardMode, setRewardMode] = useState<'fixed' | 'lottery'>('fixed');
  const [rewardPoints, setRewardPoints] = useState(0);
  const [poolCoins,setPoolCoins]=useState(0);
  const [lotteryPrize, setLotteryPrize] = useState('');
  const [lotteryWinnerCount, setLotteryWinnerCount] = useState(1);
  const [lotteryDrawMode, setLotteryDrawMode] = useState<'when_full' | 'scheduled' | 'manual'>('when_full');
  const [lotteryDrawAt, setLotteryDrawAt] = useState('');
  const [lotteryTermsAccepted, setLotteryTermsAccepted] = useState(false);
  const [deadlineTier, setDeadlineTier] = useState<DeadlineTier>('standard');
  const [targetCount, setTargetCount] = useState(100);
  const [audience, setAudience] = useState<AudienceCriteria>({});
  const [minutes, setMinutes] = useState('');
  const [questions, setQuestions, updateQuestion] = useEditorQuestions(() => [defaultQuestion()]);
  const [saving, setSaving] = useState(false);
  const createdId = createSurvey.data?.id;

  const [current, setCurrent] = useState(0);
  const recovery = useEditorRecovery({
    scope: 'new',
    value: {
      type, category, reviewModel, aiReviewEnabled, externalUrl,
      isExternal, estimatedMinutes, title, description, coverImageUrl,
      welcomeImages, brand, cards,social, scratchCard, rewardMode, rewardPoints, lotteryPrize, poolCoins, lotteryWinnerCount,
      lotteryDrawMode, lotteryDrawAt, deadlineTier, targetCount, audience,
      minutes, questions,
    },
    apply: draft => {
      setType(draft.type);
      setCategory(draft.category);
      setReviewModel(draft.reviewModel);
      setAiReviewEnabled(draft.aiReviewEnabled);
      setExternalUrl(draft.externalUrl);
      setIsExternal(draft.isExternal);
      setEstimatedMinutes(draft.estimatedMinutes);
      setTitle(draft.title);
      setDescription(draft.description);
      setCoverImageUrl(draft.coverImageUrl);
      setWelcomeImages(draft.welcomeImages);
      setBrand(draft.brand ?? emptyBrand);
      setScratchCard(draft.scratchCard);
      setSocial(draft.social);
      setCards(draft.cards);
      setRewardMode(draft.rewardMode);
      setRewardPoints(draft.rewardPoints);
      setLotteryPrize(draft.lotteryPrize);
      setPoolCoins(draft.poolCoins ?? 0);
      setLotteryWinnerCount(draft.lotteryWinnerCount);
      setLotteryDrawMode(draft.lotteryDrawMode);
      setLotteryDrawAt(draft.lotteryDrawAt);
      setDeadlineTier(draft.deadlineTier);
      setTargetCount(draft.targetCount);
      setAudience(draft.audience);
      setMinutes(draft.minutes);
      setQuestions(draft.questions);
      setLotteryTermsAccepted(false);
      setCurrent(i => Math.max(0, Math.min(i, draft.questions.length - 1)));
    },
  });
  const hasContent = recovery.changed;
  const hasUnsavedChanges = (hasContent || isUploading) && !createdId;
  useUnsavedChangesGuard(hasUnsavedChanges);
  const confirmLeave = () => !hasUnsavedChanges || window.confirm('有未儲存的變更，確定要離開嗎？');

  // 定價顧問：依題目估算「建議單份獎勵」（debounced；發問卷者完全自訂）
  const pricingAdvice = usePricingAdvice();
  const adviseMutate = pricingAdvice.mutate;
  const questionsSig = JSON.stringify(
    questions.map((q) => [q.type, q.isRequired, q.options?.length ?? 0, q.config]),
  );
  useEffect(() => {
    if (type !== 'standard') return;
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
  }, [questionsSig, type, description, adviseMutate]);

  const canReplace = () => !hasContent || window.confirm('將替換目前的標題、說明和題目，其他設定會保留。確定要套用嗎？');
  const applyAiDraft = (draft: Pick<AiDraftResult, 'title' | 'description' | 'questions'>) => {
    if (!canReplace()) return false;
    setCurrent(0);
    setView('edit');
    setTitle(draft.title);
    setDescription(draft.description ?? '');
    setQuestions(
      draft.questions.map((q, i) => ({ ...q, sortOrder: i })),
    );
  };

  const applyTemplate = (t: SurveyTemplate) => {
    if (hasContent && !window.confirm('將替換目前的題目，確定要套用嗎？')) return;
    setCurrent(0);
    setView('edit');
    if (!title) setTitle(t.title);
    if (!description) setDescription(t.description);
    setQuestions(t.build());
  };

  const [view, setView] = useState<'edit' | 'outline' | 'flow' | 'preview'>('edit');
  const goToQuestion = (index: number) => {
    setCurrent(index);
    setView('edit');
    requestAnimationFrame(() => {
      const card = document.getElementById('question-' + index);
      card?.scrollIntoView({ block: 'start' });
      card?.focus({ preventScroll: true });
    });
  };

  const handleMove = (from: number, to: number) => {
    setQuestions(prev => moveQuestion(prev, from, to));
    goToQuestion(to);
  };

  const removeQuestion = (i: number) => {
    setCurrent(previous => Math.max(0, Math.min(questions.length - 2, previous > i ? previous - 1 : previous)));
    setQuestions((prev) => reindexQuestions(prev.filter((_, idx) => idx !== i)));
  };

  // 複製題目：插入到原題下方，標題加「（複本）」供微調；選項重新產 id 避免共用
  const duplicateQuestion = (i: number) => {
    if (questions.length >= MAX_SURVEY_QUESTIONS) return;
    setQuestions(prev => duplicateAt(prev, i));
    goToQuestion(i + 1);
  };

  const addQuestion = (newPage = false) => {
    if (questions.length >= MAX_SURVEY_QUESTIONS) return;
    goToQuestion(questions.length);
    setQuestions((prev) => prev.length >= MAX_SURVEY_QUESTIONS ? prev : [...prev, { ...defaultQuestion(), sortOrder: prev.length,
      ...(newPage ? { config: { sectionBreak: { name: '新區段' } } } : {}) }]);
  };

  const handleSaveDraft = async () => {
    if (saving || uploadsPending()) return;
    if (linkOnly && !validExternalUrl(externalUrl.trim())) {
      showToast('請輸入有效的外部問卷網址，須以 http:// 或 https:// 開頭。', 'error');
      return;
    }
    if (linkOnly && type === 'standard' && !validMinutes(String(estimatedMinutes))) {
      showToast('預估填寫時間請填 1 至 180 的整數分鐘', 'error');
      return;
    }
    if (linkOnly && questions.some(q => q.title.trim() || q.description?.trim() || q.imageUrl ||
        q.options?.some(o => o.label.trim()) || Object.keys(q.config ?? {}).length) &&
        !window.confirm('外部問卷不會儲存已編輯的站內題目。確定只儲存連結與問卷設定嗎？')) return;
    if (!linkOnly && !validMinutes(minutes)) {
      showToast('基本填答時間請填 1 至 180 的整數分鐘', 'error');
      return;
    }
    if (!linkOnly && questions.length > 0) {
      const msg = firstCompletenessMessage(validateSurveyQuestions(questions));
      if (msg) {
        showToast(msg, 'error');
        return;
      }
    }
    // Draft synchronization starts before the create mutation enters its pending state.
    setSaving(true);
    try {
      const survey = await createSurvey.mutateAsync({
        ...await recovery.prepareSave(),
        title: title || '未命名問卷',
        description: description || undefined,
        coverImageUrl: coverImageUrl || undefined,
        welcomeImages: welcomeImages.length > 0 ? welcomeImages : undefined,
        type,
        category: category || undefined,
        aiReviewEnabled: type === 'mutual' ? true : aiReviewEnabled,
        aiReviewModel: type === 'standard' && aiReviewEnabled && !isExternal ? reviewModel : undefined,
        externalUrl: linkOnly ? externalUrl.trim() : undefined,
        estimatedMinutes: linkOnly
          ? (type === 'standard' ? estimatedMinutes : undefined)
          : minutes ? Number(minutes) : undefined,
        theme: type==='standard' && !isExternal && (cards || social || scratchCard)
          ? {social,cards:rewardMode==="fixed"?cards:undefined, scratchCard:supportsScratch(rewardMode,rewardPoints)?scratchCard:undefined} : undefined,
        rewardPoints: type === 'mutual' ? 0 : rewardPoints,
        ...brandFields(brand, type === 'standard' && !isExternal && rewardMode === 'fixed'),
        rewardMode: type === 'mutual' ? 'fixed' : rewardMode,
        lotteryCoinAmount: type==='standard' && rewardMode==='lottery' && poolCoins ? poolCoins : undefined,
        lotteryPrize: type === 'standard' && rewardMode === 'lottery' ? (poolCoins ? poolCoins+' 問幣' : lotteryPrize.trim()) : undefined,
        lotteryWinnerCount: type === 'standard' && rewardMode === 'lottery' ? lotteryWinnerCount : undefined,
        lotteryDrawMode: type === 'standard' && rewardMode === 'lottery' ? lotteryDrawMode : undefined,
        lotteryDrawAt: type === 'standard' && rewardMode === 'lottery' && lotteryDrawMode === 'scheduled' && lotteryDrawAt
          ? new Date(lotteryDrawAt).toISOString()
          : undefined,
        lotteryTermsAccepted: type === 'standard' && rewardMode === 'lottery' ? lotteryTermsAccepted : undefined,
        deadlineTier: type === 'mutual' ? 'standard' : deadlineTier,
        targetCount: type === 'mutual' ? 9999 : targetCount,
        // 受眾鎖定只對 standard 有意義（mutual 走配對機制）
        audienceCriteria: type === 'standard' && Object.keys(audience).length > 0 ? audience : undefined,
        // 外部問卷站內不出題
        questions: linkOnly ? [] : questions,
      });
      recovery.saved();
      router.push(`/dashboard/surveys/${survey.id}`);
    } catch (err) {
      setSaving(false);
      recovery.failed(err);
      showToast(extractApiError(err, '儲存失敗，請稍後再試'), 'error');
    }
  };

  if (createdId) {
    return (
      <main className="mx-auto max-w-3xl space-y-3 p-4">
        <p role="status">草稿已儲存，正在開啟編輯器…</p>
        <Link className="inline-flex min-h-11 items-center text-primary underline" href={`/dashboard/surveys/${createdId}`}>
          繼續編輯問卷
        </Link>
      </main>
    );
  }

  return (
    <ImageUploadContext.Provider value={trackUpload}>
    <main inert={saving} className="mx-auto max-w-[1440px] space-y-6" data-survey-workspace>
      <div id="survey-settings" className="mx-auto max-w-3xl space-y-6 scroll-mt-20">
      {toastNode}
      {recovery.controls}
      {/* Header */}
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">新增問卷</h1>
        {!linkOnly && <button type="button" className="px-2 py-3 text-sm font-medium text-primary"
          onClick={() => document.getElementById('questions-workspace')?.scrollIntoView()}>前往題目編輯 ↓</button>}
        <button
          type="button"
          onClick={() => { if (confirmLeave()) router.back(); }}
          className="text-sm text-muted-foreground hover:underline"
        >
          ← 返回
        </button>
      </div>

      {closedBeta && <LaunchTools title={title} type={type} change={v=>{setType(v);setRewardMode('fixed');setIsExternal(false);setExternalUrl('');setDeadlineTier('standard');}}
        apply={rows=>{if(!canReplace())return;setCurrent(0);setView('edit');setQuestions(rows.map((title,sortOrder)=>({type:'text',config:{inputType:'short'},title,sortOrder,isRequired:false})));}}/>}
      {!closedBeta && <>
      {/* Type selector */}
      <section className="space-y-3 rounded-lg border border-border p-4">
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">問卷類型</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <button
            type="button"
            disabled={!hydrated}
            onClick={() => { setType('standard'); setIsExternal(false); }}
            className={`text-left rounded-lg border-2 px-4 py-3 transition-colors ${
              type === 'standard' && !isExternal
                ? 'border-primary bg-primary/5'
                : 'border-border hover:border-primary/50'
            }`}
          >
            <div className="mb-1 flex items-center gap-2">
              <Coins aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" />
              <span className="font-semibold text-sm">標準（付費取樣）</span>
              {type === 'standard' && !isExternal && (
                <span className="ml-auto text-xs font-medium text-primary"><InlineIcon icon={Check} size={14} /></span>
              )}
            </div>
            <p className="text-xs text-slate-600">
              站內出題，平台媒合受試者來填寫。發布即上架；需要預算鎖定 + AI 品質掃描。
            </p>
          </button>

          <button
            type="button"
            disabled={!hydrated}
            onClick={() => { setType('mutual'); setIsExternal(false); }}
            className={`text-left rounded-lg border-2 px-4 py-3 transition-colors ${
              type === 'mutual'
                ? 'border-primary bg-primary/5'
                : 'border-border hover:border-primary/50'
            }`}
          >
            <div className="mb-1 flex items-center gap-2">
              <Handshake aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" />
              <span className="font-semibold text-sm">互惠（兩人互填）</span>
              {type === 'mutual' && (
                <span className="ml-auto text-xs font-medium text-primary"><InlineIcon icon={Check} size={14} /></span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              不付錢，系統幫你配對另一個有問卷的人。雙方填完就解鎖看對方填答。
            </p>
          </button>

          <button
            type="button"
            disabled={!hydrated}
            onClick={() => { setType('standard'); setIsExternal(true); }}
            className={`text-left rounded-lg border-2 px-4 py-3 transition-colors ${
              type === 'standard' && isExternal
                ? 'border-primary bg-primary/5'
                : 'border-border hover:border-primary/50'
            }`}
          >
            <div className="mb-1 flex items-center gap-2">
              <span className="text-lg"><Link2 aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /></span>
              <span className="font-semibold text-sm">外部問卷連結</span>
              {type === 'standard' && isExternal && (
                <span className="ml-auto text-xs font-medium text-primary"><InlineIcon icon={Check} size={14} /></span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              已用 Google 表單等外部平台。平台只做公布與媒合，填答者跳轉填寫，不出題、不審核。
            </p>
          </button>
        </div>
      </section>
      </>}

      {!linkOnly && (<>
      {/* AI Draft */}
      <div className="flex flex-wrap items-start gap-3">
        {!closedBeta && <div className="min-w-0 flex-[1_1_16rem]">
          <AiDraftPanel onApply={applyAiDraft} />
        </div>}
        <button
          type="button"
          onClick={() => { if (confirmLeave()) router.push('/dashboard/surveys/import'); }}
          className="inline-flex h-10 items-center gap-1.5 self-start rounded-md border border-input bg-background px-4 text-sm font-medium hover:bg-accent transition-colors"
        >
          <FileInput aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 匯入表單
        </button>
      </div>


      <div id="templates" className="scroll-mt-28" /><IndustryTemplates onApply={draft => {
        if (applyAiDraft(draft) === false) return false;
        if (!category) setCategory('consumer');
        showToast('已套用企業範本，可繼續編輯題目。', 'success');
      }} />
      {/* 範本快速開始 */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-muted-foreground">或從範本開始：</span>
        {SURVEY_TEMPLATES.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => applyTemplate(t)}
            className="rounded-full border border-[#126b8a]/30 bg-[#126b8a]/5 px-3 py-1 text-xs font-medium text-[#126b8a] hover:bg-[#126b8a]/10"
            title={t.description}
          >
            {t.name}
          </button>
        ))}
      </div>
      </>)}

      {/* Basic info */}
      <section className="space-y-3 rounded-lg border border-border p-4">
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">基本資訊</h2>

        <div>
          <label className="mb-1 block text-sm font-medium">問卷標題 *</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="輸入問卷標題"
            maxLength={200}
            id="member-title" aria-label="問卷標題"
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium">問卷說明</label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="讓受試者了解問卷目的…"
            maxLength={2000}
            rows={3}
            aria-label="問卷說明"
            className="w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>

        {/* QUA-279: Cover image */}
        <ImageUploader
          value={coverImageUrl}
          onChange={setCoverImageUrl}
          label="封面圖片（顯示於任務卡片與問卷歡迎頁）"
        />

        {/* 歡迎頁多圖 */}
        <WelcomeImagesEditor value={welcomeImages} onChange={setWelcomeImages} />

        <div>
          <label className="mb-1 block text-sm font-medium">分類（選填）</label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as SurveyCategory | '')}
            aria-label="問卷分類"
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="">— 未分類 —</option>
            {(Object.keys(SURVEY_CATEGORY_LABELS) as SurveyCategory[]).map((k) => (
              <option key={k} value={k}>{SURVEY_CATEGORY_LABELS[k]}</option>
            ))}
          </select>
          <p className="mt-1 text-xs text-muted-foreground">
            未來 mutual 媒合會優先配對同分類問卷; task list 也可依此篩選。
          </p>
        </div>

        {!linkOnly && <CompletionTimeField value={minutes} onChange={setMinutes} count={questions.length} />}

        {type === 'standard' && (
          <>
          {isExternal && (
            <div className="rounded-lg border border-sky-200 bg-sky-50/60 p-3">
              <p className="mb-2 text-xs text-sky-800">
                <Link2 aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 外部問卷：填答者會在問卷池看到並跳轉到你的外部頁面填寫，平台不出題、不審核。獎勵由你依填答結果自行發放。
              </p>
              <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                <div>
                  <label className="mb-1 block text-xs font-medium">外部問卷網址 *</label>
                  <input
                    type="url"
                    value={externalUrl}
                    onChange={(e) => setExternalUrl(e.target.value)}
                    aria-label="外部問卷網址"
                    placeholder="https://forms.gle/..."
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">預估填寫分鐘 *</label>
                  <input
                    type="number"
                    min={1}
                    max={180}
                    value={estimatedMinutes}
                    onChange={(e) => setEstimatedMinutes(Math.max(1, Number(e.target.value) || 1))}
                    aria-label="預估填寫分鐘"
                    className="w-24 rounded-md border border-input bg-background px-3 py-2 text-sm"
                  />
                </div>
              </div>
            </div>
          )}
      {!closedBeta && <>
          <div>
            <label className="mb-2 block text-sm font-medium">回饋方式</label>
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setRewardMode('fixed')}
                className={`rounded-lg border-2 p-3 text-left ${rewardMode === 'fixed' ? 'border-primary bg-primary/5' : 'border-border'}`}
              >
                <p className="text-sm font-semibold">每份固定獎勵</p>
                <p className="mt-1 text-xs text-slate-600">每位有效填答者都可取得設定的問幣獎勵。</p>
              </button>
              <button
                type="button"
                onClick={() => setRewardMode('lottery')}
                className={`rounded-lg border-2 p-3 text-left ${rewardMode === 'lottery' ? 'border-primary bg-primary/5' : 'border-border'}`}
              >
                <p className="text-sm font-semibold">抽獎回饋</p>
                <p className="mt-1 text-xs text-muted-foreground">不必設定每份金額，例如抽饗食天堂餐券或品牌禮券。</p>
              </button>
            </div>
          </div>
      </>}

          {rewardMode==='fixed' ? (
          <div className="flex gap-4">
            {rewardMode === 'fixed' && <div className="flex-1">
              <label className="mb-1 block text-sm font-medium">每份獎勵（問幣）</label>
              <input
                type="number"
                min={0}
                max={1000}
                value={rewardPoints}
                onChange={(e) => setRewardPoints(Number(e.target.value))}
                aria-label="每份獎勵（問幣）"
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
            </div>}
            <div className="flex-1">
              <label className="mb-1 block text-sm font-medium">目標收集份數</label>
              <input
                type="number"
                min={1}
                max={10000}
                value={targetCount}
                onChange={(e) => setTargetCount(Number(e.target.value))}
                aria-label="目標收集份數"
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
            </div>
          </div>
          ) : (
            <RewardsPanel hideMode rewardPoints={0} targetCount={targetCount} rewardMode="lottery" deadlineTier={deadlineTier}
              lotteryPrize={lotteryPrize} lotteryWinnerCount={lotteryWinnerCount} lotteryDrawMode={lotteryDrawMode}
              lotteryDrawAt={lotteryDrawAt} lotteryTermsAccepted={lotteryTermsAccepted} poolCoins={poolCoins}
              onPoolCoinsChange={v=>{setPoolCoins(v);setLotteryTermsAccepted(false);}}
              onLotteryPrizeChange={v=>{setLotteryPrize(v);setLotteryTermsAccepted(false);}}
              onLotteryWinnerCountChange={v=>{setLotteryWinnerCount(v);setLotteryTermsAccepted(false);}}
              onLotteryDrawModeChange={v=>{setLotteryDrawMode(v);setLotteryTermsAccepted(false);}}
              onLotteryDrawAtChange={v=>{setLotteryDrawAt(v);setLotteryTermsAccepted(false);}}
              onLotteryTermsAcceptedChange={setLotteryTermsAccepted}
              onTargetChange={setTargetCount} onTierChange={setDeadlineTier} onRewardChange={setRewardPoints}/>
          )}
          {type === 'standard' && !isExternal && rewardMode === 'fixed' && <BrandReward value={brand} onChange={setBrand} />}
          {type==='standard' && !isExternal && rewardMode==='fixed' &&
            <ScratchOptions style={scratchCard} amount={rewardPoints} onChange={setScratchCard}/>}
          {closedBeta && type==='standard' && !isExternal && <CommunitySettings value={social} onChange={setSocial}/>}
          {closedBeta && type==="standard" && !isExternal && rewardMode==="fixed" && <CardPool cards={cards} target={targetCount} change={setCards}/>}
          {closedBeta && <Quote extra={type==="standard"?pool(cards).cost:0} amount={rewardPoints} target={targetCount}/>}
          {!closedBeta && rewardMode === 'fixed' && (
          <PricingAdviceCard
            advice={pricingAdvice.data}
            loading={pricingAdvice.isPending}
            currentReward={rewardPoints}
            onApplyPrice={setRewardPoints}
          />
          )}

          {/* QUA-34: Rush delivery tier selector */}
          {!closedBeta && rewardMode === 'fixed' && <div>
            <label className="mb-1 block text-sm font-medium">交付速度</label>
            <p className="mb-3 text-xs leading-5 text-slate-600">
              付費問卷自發布起算，先鎖定全額問幣。只計通過審核的填答，結案退未用預算。
              每份含加急達 50、100、200 問幣，分別需信譽 50、70、90 分。
              超急每案上限 5,000 問幣，目標每份至少要有兩位符合條件的受眾。
              超急完整開放 24 小時仍未收滿，完成複核後連同手續費全退。自行暫停或提前結案只退餘額。
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {DEADLINE_TIER_OPTIONS.map((opt) => {
                const effectiveReward = Math.round(rewardPoints * opt.multiplier);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setDeadlineTier(opt.value)}
                    className={`rounded-lg border-2 px-3 py-2 text-left text-xs transition-colors ${
                      deadlineTier === opt.value
                        ? 'border-primary bg-primary/5'
                        : 'border-border hover:border-primary/40'
                    }`}
                  >
                    <div className="font-semibold">{opt.label}</div>
                    <div className="mt-0.5 text-slate-600">{opt.hint}</div>
                    {rewardPoints > 0 && opt.multiplier > 1 && (
                      <div className="mt-1 font-medium text-primary">
                        {wenCoins(effectiveReward)}/份
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">
              選擇較短的交付期限會自動提高每份獎勵吸引受試者，並設定對應截止日。
            </p>
          </div>}
          </>
        )}

        {!closedBeta && type === 'mutual' && (
          <>
            <div className="rounded-md bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
              互惠問卷沒有問幣獎勵與配額限制。系統會幫你配對同樣使用站內問卷或外部連結的填答者。
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium">外部問卷連結（選填）</label>
              <input
                type="url"
                value={externalUrl}
                onChange={(e) => setExternalUrl(e.target.value)}
                aria-label="外部問卷連結"
                placeholder="https://forms.gle/... （用 Google 表單等外部平台時填）"
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
              <p className="mt-1 text-xs text-muted-foreground">
                若你的問卷在外部平台（Google Forms 等），填這裡。配對後雙方各自去填、上傳完成截圖，
                互相確認後即可互評信譽（平台無法 AI 審核外部填答）。<br />
                留空則用站內題目（下方編輯），走 AI 品質審核流程。
              </p>
            </div>
          </>
        )}

        {!closedBeta && type === 'standard' && !isExternal && (
          <div className="rounded-md border border-border bg-muted/20 px-3 py-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={aiReviewEnabled}
                aria-label="導入 AI 品質審核"
                onChange={(e) => setAiReviewEnabled(e.target.checked)}
                className="mt-0.5 h-4 w-4"
              />
              <div>
                <p className="text-sm font-medium">導入 AI 品質審核</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  發布後用選定的模型掃描問卷，填答品質難以判斷時再交由模型分析。
                  儲存草稿後，可在編輯器取得反作弊題目與上架前預審建議。
                </p>
                {!aiReviewEnabled && (
                  <p className="mt-1.5 rounded bg-amber-50 px-2 py-1 text-xs text-amber-700">
                    <InlineIcon icon={TriangleAlert} size={15} /> 關閉後將不執行 AI 品質掃描與填答品質審核，填答品質需自行把關。
                  </p>
                )}
              </div>
            </label>
            {aiReviewEnabled && (
              <div className="mt-3 pl-6">
                <SurveyModelSelect label="審核模型" value={reviewModel} onChange={setReviewModel} />
              </div>
            )}
          </div>
        )}
      </section>

      {/* Audience targeting (standard only — mutual 走配對機制) */}
      {type === 'standard' && (
        <><AudienceTargeting value={audience} onChange={setAudience} />
        {closedBeta && <Reach key={JSON.stringify([audience,rewardPoints])} criteria={audience} amount={rewardPoints}/>}</>
      )}

      </div>
      {/* Keep pending question uploads mounted when the author tries an external link. */}
      {(!linkOnly || isUploading) && (
      <div id="questions-workspace" hidden={linkOnly} tabIndex={-1} className="min-w-0 scroll-mt-[68px]">
      {closedBeta&&!linkOnly&&<EditorGuide title={title} questions={questions} minutes={minutes} current={current}
        go={goToQuestion} move={handleMove} preview={()=>{setView('preview');requestAnimationFrame(()=>document.getElementById('member-preview')?.scrollIntoView({block:'center'}))}}/>}
        <div className="sticky top-[68px] z-20 mb-3 flex items-center justify-between gap-2 border-y border-border bg-background py-2">
          <h2 className="hidden text-sm font-semibold md:block">題目編輯 · {questions.length} / {MAX_SURVEY_QUESTIONS}</h2>
          <div className="flex w-full items-center gap-1 md:w-auto">
            {([
              ['outline', '題目', ListOrdered], ['edit', '編輯', PencilLine],
              ['flow', '流程', GitBranch], ['preview', '預覽', Eye],
            ] as const).map(([id, label, Icon]) => (
              <Button type="button" key={id} size="sm" variant={view === id ? 'secondary' : 'ghost'}
                className={cn('min-h-11 flex-1 gap-1 px-1 md:px-3', id === 'outline' && 'lg:hidden', id === 'preview' && 'xl:hidden')}
                aria-pressed={view === id}
                onClick={() => {
                  setView(id);
                  document.getElementById('questions-workspace')?.scrollIntoView();
                }}>
                <Icon className="hidden size-4 min-[365px]:block" aria-hidden="true" />{label}
              </Button>
            ))}
          </div>
          <Button type="button" className="min-h-11 shrink-0 px-2 sm:px-4" onClick={handleSaveDraft} disabled={saving}
            aria-label="儲存草稿">{saving ? '儲存中…' : '儲存草稿'}</Button>
        </div>
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[14rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)_minmax(22rem,31%)]">
          <aside className={cn('min-w-0 rounded-xl border bg-card lg:sticky lg:top-36 lg:max-h-[calc(100dvh-10rem)] lg:overflow-y-auto',view !== 'outline' && 'hidden lg:block')}>
            <div className="border-b px-3 py-3 text-sm font-semibold">問卷大綱 · {questions.length} 題</div>
            <QuestionFlow compact questions={questions} current={current} onSelect={goToQuestion} />
            <a href="#survey-settings" className="block border-t p-3 text-sm text-primary">返回問卷設定 ↑</a>
          </aside>
          {view === 'flow' && <div className="min-w-0 rounded-xl border bg-card">
            <h2 className="flex items-center gap-2 border-b p-4 font-semibold"><GitBranch className="size-5 text-primary" />跳題流程</h2>
            <QuestionFlow questions={questions} current={current} onSelect={goToQuestion} />
          </div>}
          <section aria-label="編輯題目" className={cn('min-w-0 space-y-4',view === 'flow' && 'hidden',view === 'outline' && 'hidden lg:block',view === 'preview' && 'hidden xl:block')}>
            {questions.map((q, i) => (
              <div id={'question-' + i} tabIndex={-1} key={q[questionKey]} onFocus={() => setCurrent(i)}
                className="scroll-mt-36 rounded-lg focus-visible:ring-2 focus-visible:ring-primary">
                <QuestionEditor siblings={questions}
                onMove={handleMove}
                questionCount={questions.length}
                question={q}
                index={i}
                onChange={(updated) => updateQuestion(i, updated)}
                onRemove={() => removeQuestion(i)}
                onDuplicate={questions.length < MAX_SURVEY_QUESTIONS ? () => duplicateQuestion(i) : undefined}
                jumpTargets={questions
                  .map((qq, idx) => ({ question: qq, idx }))
                  .filter(({ idx }) => idx > i)
                  .map(({ question: qq, idx }) => ({ index: idx, title: qq.title }))}
                ratingSiblings={questions
                  .map((qq, idx) => ({ q: qq, idx }))
                  .filter(({ q: qq, idx }) => qq.type === 'rating' && idx !== i)
                  .map(({ q: qq, idx }) => ({ index: idx, title: qq.title }))}
              />
              </div>
            ))}

            {questions.length >= MAX_SURVEY_QUESTIONS && (
              <p role="status" className="text-center text-sm text-amber-800">已達 {MAX_SURVEY_QUESTIONS} 題上限，請先刪減題目。</p>
            )}
            <button
              type="button"
              disabled={questions.length >= MAX_SURVEY_QUESTIONS} onClick={() => addQuestion()}
              className="w-full rounded-lg border-2 border-dashed border-border py-3 text-sm text-muted-foreground enabled:hover:border-primary/50 enabled:hover:text-primary transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              + 新增題目
            </button>
            <button type="button" disabled={questions.length >= MAX_SURVEY_QUESTIONS} onClick={() => addQuestion(true)}
              className="w-full rounded-lg border border-primary py-3 text-sm font-medium text-primary disabled:opacity-50 disabled:cursor-not-allowed">＋ 新增分頁與第一題</button>
          </section>
          <section className={cn('min-w-0 overflow-x-auto rounded-xl border border-border bg-card p-3 xl:sticky xl:top-36 xl:max-h-[calc(100dvh-10rem)] xl:overflow-y-auto',view !== 'preview' && 'hidden xl:block')}>
            <div id="member-preview" className="scroll-mt-36"><h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">即時預覽</h2>
            {closedBeta&&<button type="button" className="min-h-11 text-sm underline" onClick={()=>goToQuestion(Math.max(0,Math.min(current,questions.length-1)))}>回到題目</button>}</div>
            <div className={closedBeta?'mx-auto max-w-[390px]':''}>
            <SurveyPreviewPlayer
              title={title}
              description={description}
              coverImageUrl={coverImageUrl}
              questions={questions}
            /></div>
          </section>
        </div>
      </div>
      )}

      {/* Actions */}
      <div className="flex justify-end gap-3 pt-2">
        {createSurvey.error && (
          <p className="text-sm text-destructive">儲存失敗，請稍後再試。</p>
        )}
        <button
          type="button"
          hidden={!linkOnly}
          aria-label="儲存草稿"
          onClick={handleSaveDraft}
          disabled={saving}
          className="rounded-md bg-primary px-6 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
        >
          {saving ? '儲存中…' : '儲存草稿'}
        </button>
      </div>
    </main>
    </ImageUploadContext.Provider>
  );
}
