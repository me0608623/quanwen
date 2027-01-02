'use client';
import {CardTerms} from '@/components/card-pool';
import {Lounge} from '@/components/reader-journal';
import {Sticker} from '@/components/paper-friends';
import {ScratchReceipt} from '@/components/scratch-receipt';
import {validStyle,supportsScratch} from '@/components/scratch-card';

import { AnswerProgress, PaperSeal } from '@/components/paper/motion';
import { ResponsePaper } from '@/components/paper/response';

import { LeadOffer } from '@/components/growth/leads';
import { rewardReviewId } from '@/lib/reward-review';

import { wenCoins } from '@/lib/rewards';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { PromotionSlot } from '@/components/promotions/promotion-card';

export const dynamic = 'force-static';
export const dynamicParams = false;

import { useState, useRef, useEffect, useLayoutEffect, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  Clock3,
  ExternalLink,
  Gift,
  LinkIcon,
  SearchX,
  FerrisWheel,
} from 'lucide-react';
import type { SurveyModel } from 'survey-core';
import { type PublicSurvey, usePublicSurvey, useSubmitResponse } from '@/hooks/use-responses';
import { BehaviorTracker, detectIntervention } from '@/lib/behavior-tracker';
import { ExternalSurveyLink } from '@/components/survey-glass/external-survey-link';
import type { FillTimer } from '@/hooks/use-fill-recovery';
import { SurveyRendererSurveyJS } from '@/components/survey-editor/SurveyRendererSurveyJS';
import { DEFAULT_ACCENT, DEFAULT_BACKGROUND, darkenHex } from '@/components/survey-editor/survey-style-panel';
import { resolveAssetUrl } from '@/lib/resolve-asset-url';
import type { AnswerInput } from '@/hooks/use-responses';
import { lotteryDisclosure } from '@/lib/lottery-display';
import { Nearby } from '@/components/forms/geo';
import { extractApiError, extractSubmitError } from '@/lib/extract-error';
import { SidebarNav } from '@/components/survey-glass/sidebar-nav';

function GlassShell({
  children,
  bgColor,
  accentColor,
  accentDark,
}: {
  children: ReactNode;
  bgColor?: string;
  accentColor?: string;
  accentDark?: string;
}) {
  const mainStyle: CSSProperties = {
    backgroundColor: !bgColor || bgColor === DEFAULT_BACKGROUND ? 'var(--qw-paper)' : bgColor,
    backgroundImage: 'var(--qw-fibre)',
    ...(accentColor ? { '--qw-accent': accentColor } as CSSProperties : {}),
    ...(accentDark ? { '--qw-accent-dark': accentDark } as CSSProperties : {}),
  };
  return (
    <main className="relative min-h-[100dvh] overflow-clip text-[#0f172a]" style={mainStyle}>
      <div className="relative mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
        {children}
      </div>
      {/* Bottom padding for mobile bottom bar */}
      <div className="h-16 md:hidden" />
    </main>
  );
}

function GlassCard({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`qw-receipt p-6 sm:p-8 ${className}`}
    >
      {children}
    </div>
  );
}

function GlassButton({
  children,
  onClick,
  variant = 'primary',
  className = '',
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'ghost' | 'warm';
  className?: string;
}) {
  const base = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2';
  const variants: Record<string, string> = {
    primary: 'text-white',
    ghost: 'border border-[rgba(0,0,0,0.12)] bg-white text-[#0f172a] hover:bg-[#f1f5f9]',
    warm: 'border border-amber-400/40 bg-amber-50 text-amber-700 hover:bg-amber-100',
  };
  const primaryStyle: CSSProperties | undefined =
    variant === 'primary' ? { background: 'var(--qw-accent)' } : undefined;
  return (
    <button onClick={onClick} className={`${base} ${variants[variant]} ${className}`} style={primaryStyle}>
      {children}
    </button>
  );
}

function GlassPill({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'accent' | 'warm';
}) {
  const baseClass = 'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium';
  if (tone === 'accent') {
    return (
      <span
        className={baseClass}
        style={{
          borderColor: 'color-mix(in srgb, var(--qw-accent) 20%, transparent)',
          background: 'color-mix(in srgb, var(--qw-accent) 10%, transparent)',
          color: 'var(--qw-accent)',
        }}
      >
        {children}
      </span>
    );
  }
  const tones: Record<string, string> = {
    warm: 'border-amber-400/30 bg-amber-50 text-amber-700',
    neutral: 'border-[rgba(0,0,0,0.08)] bg-[#f8fafc] text-[#475569]',
  };
  return (
    <span
      className={`${baseClass} ${tones[tone] ?? ''}`}
    >
      {children}
    </span>
  );
}

function GlassIconCircle({ children, tone = 'blue' }: { children: ReactNode; tone?: 'blue' | 'amber' | 'gray' }) {
  if (tone === 'blue') {
    return (
      <div
        className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl"
        style={{
          background: 'color-mix(in srgb, var(--qw-accent) 10%, transparent)',
          color: 'var(--qw-accent)',
        }}
      >
        {children}
      </div>
    );
  }
  const tones: Record<string, string> = {
    amber: 'bg-amber-50 text-amber-600',
    gray: 'bg-[#f1f5f9] text-[#475569]',
  };
  return (
    <div className={`mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl ${tones[tone] ?? ''}`}>
      {children}
    </div>
  );
}

// ─── Main page ──────────────────────────────────────────────────────────────

export default function SurveyFillPage() {
  const { id } = useParams<{ id: string }>();
  const { data: survey, isLoading, error } = usePublicSurvey(id);
  // A long task list can leave the loading shell scrolled to its bottom.
  // Reset on entry only, before recovery or SurveyJS page navigation.
  const ready = !!survey;
  useLayoutEffect(() => {
    if (ready && !window.location.hash && window.scrollY > 0) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [id, ready]);
  const reason = error ? extractApiError(error,'') : '';
  if (!survey && /受眾條件|地區限制/.test(reason)) return <main className="mx-auto max-w-lg space-y-4 p-6">
    <h1 className="text-xl font-semibold">確認填答資格</h1><p>{reason}</p>
    {reason.includes('地區') && <Nearby/>}
    <div className="flex gap-6"><a href="/profile/edit" className="underline">確認個人資料</a><Link href="/tasks">回到問卷列表</Link></div>
  </main>;
  return <SurveySession key={survey?.recoveryId ?? id} id={id} survey={survey} isLoading={isLoading} />;
}

function SurveySession({ id, survey, isLoading }: { id: string; survey?: PublicSurvey; isLoading: boolean }) {
  const router = useRouter();
  const submitResponse = useSubmitResponse(id, survey?.recoveryId);

  // 問卷主題：建立者設定的色彩與字型
  const accent = survey?.theme?.accentColor ?? DEFAULT_ACCENT;
  const accentDark = darkenHex(accent);
  const bg = survey?.theme?.backgroundColor ?? DEFAULT_BACKGROUND;
  const themeProps = { bgColor: bg, accentColor: accent, accentDark };

  const startedAtRef = useRef<string>(new Date().toISOString());
  const trackerRef = useRef<BehaviorTracker | null>(null);
  const [interventionMsg, setInterventionMsg] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<'new' | 'duplicate' | null>(null);
  // Both manual review and anti-cheat rejection are flagged. Keep the API's distinct explanations.
  const [reviewMessage, setReviewMessage] = useState('');
  const flagged = Boolean(reviewMessage);
  const [surveyModel, setSurveyModel] = useState<SurveyModel | null>(null);

  // Track answered count for header progress
  const [answeredCount, setAnsweredCount] = useState(0);
  const [totalQuestions, setTotalQuestions] = useState(0);

  useEffect(() => {
    trackerRef.current = new BehaviorTracker();
    const interval = setInterval(() => {
      const t = trackerRef.current;
      if (!t) return;
      const snapshot = t.dump();
      const intv = detectIntervention(snapshot);
      if (intv) setInterventionMsg(intv.message);
    }, 8_000);
    return () => {
      clearInterval(interval);
      trackerRef.current?.dispose();
      trackerRef.current = null;
    };
  }, []);

  // Sync answered count from SurveyJS model
  useEffect(() => {
    if (!surveyModel) return;
    const update = () => {
      const { questionCount, answeredQuestionCount } = surveyModel.getProgressInfo();
      setTotalQuestions(questionCount);
      setAnsweredCount(answeredQuestionCount);
    };
    update();
    surveyModel.onValueChanged.add(update);
    surveyModel.onQuestionVisibleChanged.add(update);
    surveyModel.onPageVisibleChanged.add(update);
    surveyModel.onCurrentPageChanged.add(update);
    return () => {
      surveyModel.onValueChanged.remove(update);
      surveyModel.onQuestionVisibleChanged.remove(update);
      surveyModel.onPageVisibleChanged.remove(update);
      surveyModel.onCurrentPageChanged.remove(update);
    };
  }, [surveyModel]);

  const handleSubmit = async (answers: AnswerInput[], timer?: FillTimer) => {
    const behaviorLog = trackerRef.current?.dump();
    try {
      const result = await submitResponse.mutateAsync({
        answers,
        draft: timer?.draft,
        startedAt: timer?.startedAt ?? startedAtRef.current,
        startToken: timer?.startToken ?? survey?.startToken,
        fingerprintId: survey && (survey.rewardPoints > 0 || survey.rewardMode === 'lottery' || survey.isBrandSurvey)
          ? rewardReviewId(id) : undefined,
        behaviorLog,
      });
      setReviewMessage(result.flagged ? result.message || '已收到填答，請至填答紀錄查看狀態。' : '');
      setSubmitted(result.alreadySubmitted ? 'duplicate' : 'new');
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      // A duplicate closes the form without promising a new reward.
      if (status === 409) {
        setSubmitted('duplicate');
        return;
      }
      // Re-throw so SurveyRenderer keeps the form editable for retry
      throw err;
    }
  };

  const progressPct = totalQuestions > 0 ? Math.round((answeredCount / totalQuestions) * 100) : 0;

  // ── Loading ──
  if (isLoading) {
    return (
      <GlassShell {...themeProps}>
        <LoadingSpinner label="正在載入問卷" />
      </GlassShell>
    );
  }

  // ── Not found ──
  if (!survey) {
    return (
      <GlassShell {...themeProps}>
        <GlassCard className="mx-auto mt-16 max-w-md text-center">
          <GlassIconCircle tone="gray">
            <SearchX className="h-5 w-5" strokeWidth={1.8} />
          </GlassIconCircle>
          <h1 className="text-xl font-semibold tracking-tight">問卷不存在或尚未上架</h1>
          <p className="mt-2 text-sm leading-6 text-[#475569]">這份問卷可能已截止或被下架。</p>
          <div className="mt-6">
            <GlassButton onClick={() => router.push('/tasks')}>
              <ArrowLeft className="h-4 w-4" strokeWidth={1.8} />
              回到問卷列表
            </GlassButton>
          </div>
        </GlassCard>
      </GlassShell>
    );
  }

  // ── External survey ──
  if (survey.externalUrl) {
    return (
      <GlassShell {...themeProps}>
        <GlassCard className="mx-auto mt-10 text-center">
          <GlassIconCircle tone="blue">
            <LinkIcon className="h-6 w-6" strokeWidth={1.8} />
          </GlassIconCircle>
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.28em]" style={{ color: 'var(--qw-accent)' }}>External survey</p>
          <h1 className="text-3xl font-semibold tracking-[-0.03em] text-[#0f172a]">{survey.title}</h1>
          {survey.description && (
            <p className="mx-auto mt-3 max-w-xl text-sm leading-7 text-[#475569]">{survey.description}</p>
          )}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2 text-sm">
            {survey.estimatedMinutes ? (
              <GlassPill>
                <Clock3 className="h-3.5 w-3.5" strokeWidth={1.8} />
                約 {survey.estimatedMinutes} 分鐘
              </GlassPill>
            ) : null}
            {(survey.rewardPoints>0||survey.rewardMode==='lottery') && <GlassPill tone="warm">
              <Gift className="h-3.5 w-3.5" strokeWidth={1.8} />
              {survey.rewardMode === 'lottery' ? `抽 ${survey.lotteryPrize ?? '獎品'}` : wenCoins(survey.rewardPoints)}
            </GlassPill>}
          </div>
          <ExternalSurveyLink url={survey.externalUrl} />
          <div className="mt-4">
            <button
              onClick={() => router.push('/tasks')}
              className="inline-flex items-center gap-1.5 text-sm text-[#475569] transition hover:text-[#0f172a]"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={1.8} />
              回到問卷列表
            </button>
          </div>
        </GlassCard>
      </GlassShell>
    );
  }

  // ── Submitted / already submitted ──
  if (submitted || survey.alreadySubmitted) {
    const justSubmitted = submitted === 'new';
    const scratch=justSubmitted && (!!survey.theme?.cards || validStyle(survey.theme?.scratchCard) && supportsScratch(survey.rewardMode,survey.rewardPoints,survey.externalUrl));
    return (
      <GlassShell {...themeProps}>
        <GlassCard className="mx-auto mt-12 max-w-lg text-center">
          <GlassIconCircle tone={flagged ? 'amber' : justSubmitted ? 'blue' : 'gray'}>
            {flagged ? (
              <AlertTriangle className="h-6 w-6" strokeWidth={1.8} />
            ) : justSubmitted ? (
              <PaperSeal><CheckCircle2 className="h-6 w-6" strokeWidth={1.8} /></PaperSeal>
            ) : (
              <ClipboardList className="h-6 w-6" strokeWidth={1.8} />
            )}
          </GlassIconCircle>
          <h1 className="mb-2 text-3xl font-semibold tracking-[-0.03em]">
            {justSubmitted
              ? flagged
                ? '填答已記錄'
                : '填答已送出！'
              : '您已填過此問卷'}
          </h1>
          {flagged && (
            <p className="mb-4 text-sm leading-6 text-amber-800">
              {reviewMessage}
            </p>
          )}
          {scratch && <ScratchReceipt id={id}/>}
          {!scratch && justSubmitted && !flagged && survey.rewardMode !== 'lottery' && survey.rewardPoints > 0 && (
            <div className="mx-auto mb-6 max-w-sm rounded-xl border border-[#e6cca3] bg-[#fff6e4] p-4 text-paper-reward">
              <p className="text-sm">本次問卷獎勵</p>
              <strong className="block text-2xl tabular-nums">{wenCoins(survey.rewardPoints)}</strong>
              <p className="mt-1 text-sm">通過審核後才會發放，實際入帳以錢包為準。</p>
              <Link className="mt-1 inline-flex min-h-11 items-center font-semibold underline underline-offset-4" href="/tasks?tab=history">查看填答紀錄</Link>
            </div>
          )}
          {survey.isBrandSurvey && survey.couponTitle && (
            <div className="mx-auto mb-4 max-w-sm space-y-2 text-sm">
              <p className="break-words leading-6">「{survey.couponTitle}」須通過審核後才會發放。</p>
              <Link className="flex min-h-11 w-full items-center justify-center whitespace-nowrap rounded-xl border border-teal-200 bg-teal-50 px-4 font-semibold text-teal-900 hover:bg-teal-100 focus-visible:ring-2"
                href={process.env.NEXT_PUBLIC_CLOSED_BETA==='1'?'/center':'/wallet?tab=coupons'}>查看優惠券夾</Link>
            </div>
          )}
          {justSubmitted && !flagged && survey.rewardMode === 'lottery' && (
            <p className="mb-6 text-[#475569]">
              品質審核通過後，您會取得「{survey.lotteryPrize}」抽獎資格，開獎後會收到系統通知。
            </p>
          )}
          {justSubmitted && survey.thankYouMessage && (
            <p className="mx-auto mb-4 max-w-md whitespace-pre-wrap text-sm leading-7 text-[#475569]">
              {survey.thankYouMessage}
            </p>
          )}
          {justSubmitted && (survey.thankYouImages?.length ?? 0) > 0 && (
            <div className="mx-auto mb-6 max-w-md space-y-3">
              {survey.thankYouImages!.map((url, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={`${url}-${i}`}
                  src={resolveAssetUrl(url)}
                  alt={`感謝頁圖片 ${i + 1}`}
                  className="w-full rounded-2xl border border-[rgba(0,0,0,0.08)] object-contain"
                />
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-center gap-3">
            {justSubmitted && survey.thankYouRedirectUrl && (
              <a
                href={survey.thankYouRedirectUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <GlassButton variant="ghost">
                  前往指定頁面
                  <ExternalLink className="h-4 w-4" strokeWidth={1.8} />
                </GlassButton>
              </a>
            )}
            <GlassButton onClick={() => router.push('/tasks')}>
              回到問卷列表
            </GlassButton>
            {justSubmitted && !flagged && (
              <GlassButton variant="warm" onClick={() => router.push('/spin')}>
                <FerrisWheel aria-hidden="true" className="h-4 w-4" strokeWidth={1.8} />
                前往轉盤
              </GlassButton>
            )}
          </div>
        </GlassCard>
        {process.env.NEXT_PUBLIC_CLOSED_BETA==='1' && <Lounge id={id} auto/>}
        {process.env.NEXT_PUBLIC_CLOSED_BETA !== '1' && justSubmitted && <div className="mx-auto max-w-lg"><PromotionSlot placement="complete" /></div>}
        {process.env.NEXT_PUBLIC_CLOSED_BETA !== '1' && survey.isBrandSurvey && <LeadOffer key={id} survey={id}/>}
      </GlassShell>
    );
  }

  // ── Active survey (main fill view) ──
  return (
    <ResponsePaper survey={survey} count={survey.questions.length}
      navigation={<>
        <button type="button" onClick={() => router.back()}><ArrowLeft size={16} aria-hidden/>返回</button>
        <AnswerProgress percent={progressPct} />
        <Link href="/tasks?tab=drafts">未完成問卷</Link>
      </>}
      sidebar={<SidebarNav model={surveyModel} />}>
      <Sticker pose={survey.theme?.social?.sticker}/>
      <CardTerms cards={survey.theme?.cards}/>
      {/* Lottery disclosure */}
      {survey.rewardMode === 'lottery' && (
        <div className="my-5 rounded-xl border border-amber-300/40 bg-amber-50 p-4 text-xs leading-6 text-amber-700"
          style={{ boxShadow: '0 4px 16px rgba(0,0,0,0.04)' }}
        >
          <p className="font-semibold">抽獎規則：{lotteryDisclosure(survey)}</p>
          {survey.lotteryCoinAmount ? <Link target="_blank" rel="noopener" className="mt-2 inline-block underline" href={'/lottery/'+id}>查看獎池與開獎承諾</Link> :
          <p className="mt-1">平台追蹤：建立者已接受開獎後七日內交付獎品條款。平台會留存通知、中獎者確認與未收到回報，必要時介入處理並核驗履約紀錄。</p>}
        </div>
      )}

      {process.env.NEXT_PUBLIC_CLOSED_BETA === '1' && (
        <p className="mb-4 text-sm leading-6 text-slate-700">
          發卷者可依權限查看回覆。平台會記錄作答時間、切換視窗與操作次數以供品質複核。請勿填寫可辨識身分的資料。
          <a href="/privacy#chapter-2" target="_blank" rel="noopener" className="underline">了解資料使用方式</a>
        </p>
      )}
      {/* Intervention message */}
      {interventionMsg && (
        <div className="my-5 flex items-start justify-between gap-3 rounded-xl border border-amber-300/40 bg-amber-50 px-4 py-3">
          <div className="flex gap-2 text-sm leading-6 text-amber-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
            <span>{interventionMsg}</span>
          </div>
          <button
            onClick={() => setInterventionMsg(null)}
            className="shrink-0 rounded-full px-2 py-1 text-xs font-medium text-amber-600 transition hover:bg-amber-100"
          >
            知道了
          </button>
        </div>
      )}

      {/* Submit error */}
      {submitResponse.error && (
        <p className="my-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600" role="alert">
          {extractSubmitError(submitResponse.error)}
        </p>
      )}

      {submitResponse.error && extractApiError(submitResponse.error).includes('地區限制') && <Nearby/>}
      {/* SurveyJS Renderer (light glass themed) */}
      <SurveyRendererSurveyJS
        survey={survey}
        onSubmit={handleSubmit}
        onAlreadySubmitted={() => setSubmitted(current => current ?? 'duplicate')}
        submitting={submitResponse.isPending}
        onModelReady={setSurveyModel}
      />
    </ResponsePaper>
  );
}
