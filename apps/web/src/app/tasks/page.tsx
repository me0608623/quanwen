'use client';
import {Journal,Lounge} from '@/components/reader-journal';
import {credited} from '@/lib/reader-journal';
import {pool,levels} from '@/lib/card-levels';
import {ReceiptCard,BonusReceipt} from '@/components/scratch-receipt';
import {validStyle} from '@/components/scratch-card';
import {memberApi} from '@/lib/hub';
import {fits,fitOrder} from '@/lib/match-window';
import {filterMarked,type Mark} from '@/lib/retention';

import { TaskPicks, ResumeTask, useTaskVisit, useWarmForm } from './task-picks';
import { FirstGuide } from './first-guide';
import { resumePriority } from '@/lib/resume-priority';
import { TaskCoinGoal } from '@/components/feedback/coin-goal';
import { useHydrated } from '@/hooks/use-hydrated';
import { useMe } from '@/hooks/use-auth';
import { TesterPass } from '@/components/promotions/pilot-passes';
import { InviteLink } from '@/components/growth/common';
import { wenCoins } from '@/lib/rewards';
import { UnfinishedList } from '@/components/unfinished-list';
import { useUnfinished } from '@/hooks/use-unfinished';
import { groupTasks } from './group-tasks';
import { AppealStatus } from './appeal-status';
import { extractApiError } from '@/lib/extract-error';
import { QualityBreakdownDetail } from './quality-breakdown-detail';
import { PromotionSlot } from '@/components/promotions/promotion-card';

import { titleFilter } from '@/lib/title-match';
import p from '@/components/paper/workspace.module.css';
import { PaperPage, PaperDivider, AssistantHeader, Metric, SurveySearch } from '@/components/paper/workspace';
import { ArrowRight, Clock3, Lightbulb, Link2, Store, Target, Ticket, UsersRound, X, Zap } from 'lucide-react';
import { InlineIcon } from '@/components/icons/inline-icon';
import { reputationRights } from '@/lib/reputation';
import Link from 'next/link';
import { Nearby } from '@/components/forms/geo';
import { useAvailableSurveys, useConfirmLotteryReceipt, useCreateAppeal, useLotteryResults, useMyAppeals, useMyResponses, useReportLotteryIssue, useRespondentAssistant, type LotteryResult, type LotteryWinning, type MyResponseRecord } from '@/hooks/use-responses';
import { SURVEY_CATEGORY_LABELS, type SurveyCategory } from '@/hooks/use-surveys';
import { useSearchParams } from 'next/navigation';
import { useEarningsSummary } from '@/hooks/use-wallet';
import { formatDate } from '@/lib/datetime';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { Fragment, Suspense, useState, useEffect } from 'react';
import { useTabsKeyboard } from '@/hooks/use-tabs-keyboard';
import { resolveAssetUrl } from '@/lib/resolve-asset-url';
import { lotteryDisclosure } from '@/lib/lottery-display';
import { useMyProfile, type RespondentProfile } from '@/hooks/use-profile';
import { profileCompleteness } from '@/lib/profile-completeness';
import { estimateFillMinutes } from '@/lib/fill-time';
import { toCsv } from '@/lib/to-csv';
import { lotteryWinnerActions } from '@/lib/lottery-result-actions';

const closedBeta = process.env.NEXT_PUBLIC_CLOSED_BETA === '1';
const TAB = { available: closedBeta?'可填問卷':'一般問卷', drafts: '未完成問卷', history: '填答紀錄', lottery: '抽獎回饋', brand: '企業品牌問卷' } as const;
type TabKey = keyof typeof TAB;
const TAB_KEYS = (['available', 'drafts', 'history', 'lottery', 'brand'] as const satisfies readonly TabKey[]).filter(key=>!closedBeta || (key!=='lottery' && key!=='brand'));

const PAGE_SIZE = 20;

function rewardLabel(survey: {cards?:number[]|null; rewardMode?: 'fixed' | 'lottery'; rewardPoints: number; lotteryPrize?: string | null; isBrandSurvey?: boolean; couponTitle?: string | null }) {
  if(pool(survey.cards).count)return [survey.rewardPoints?wenCoins(survey.rewardPoints):'',survey.isBrandSurvey?'優惠券':'',pool(survey.cards).count+' 張刮刮卡'].filter(Boolean).join(' ＋ ');
  if (closedBeta && !survey.rewardPoints && !survey.isBrandSurvey) return '自願填答';
  if (survey.isBrandSurvey && survey.couponTitle && survey.rewardMode !== 'lottery') {
    return survey.rewardPoints > 0 ? `${wenCoins(survey.rewardPoints)} ＋ 優惠券` : '品牌優惠券';
  }
  return survey.rewardMode === 'lottery' ? `抽 ${survey.lotteryPrize ?? '獎品'}` : wenCoins(survey.rewardPoints);
}

const STATUS_LABELS: Record<string, string> = {
  submitted: '已提交',
  pending_review: '待人工審核',
  rewarded: '已通過',
  in_progress: '填答中',
  rejected: '未通過',
};

function isRespondentProfile(profile: unknown): profile is RespondentProfile {
  return !!profile && typeof profile === 'object' && 'ageRange' in profile;
}

type SortOrder = 'recommended' | 'reward' | 'newest';
function readTaskPreferences(): { sortBy: SortOrder; urgentOnly: boolean } {
  try {
    const saved = JSON.parse(localStorage.getItem('qw_task_prefs') || '{}');
    return {
      sortBy: saved?.sortBy === 'reward' || saved?.sortBy === 'newest' ? saved.sortBy : 'recommended',
      urgentOnly: saved?.urgentOnly === true,
    };
  } catch { return { sortBy: 'recommended', urgentOnly: false }; }
}

export default function TasksPage() {
  if (!useHydrated()) return <LoadingSpinner />;
  return <Suspense fallback={<LoadingSpinner />}><TasksContent /></Suspense>;
}

function TasksContent() {
  const { data: viewer } = useMe();

  const params = useSearchParams();
  const drafts = useUnfinished(false);
  const resume = !drafts.failed && resumePriority(drafts.items, drafts.now);
  const { data: earnings } = useEarningsSummary();
  const tab = TAB_KEYS.find(key => key === params.get('tab')) ?? 'available';
  const browsing = tab === 'available' || tab === 'brand';
  function setTab(key: TabKey) {
    const url = new URL(window.location.href);
    if (key === 'available') url.searchParams.delete('tab');
    else url.searchParams.set('tab', key);
    window.history.replaceState(null, '', url);
  }
  const { handleKeyDown: handleTabKeyDown, registerRef: registerTabRef } = useTabsKeyboard(TAB_KEYS, tab, setTab);
  const [category, setCategory] = useState<SurveyCategory | 'uncategorized' | ''>('');
  const [preferences] = useState(readTaskPreferences);
  const [sortBy, setSortBy] = useState(preferences.sortBy);
  const [urgentOnly, setUrgentOnly] = useState(preferences.urgentOnly);
  const [windowMinutes,setWindowMinutes]=useState(0);
  const [query, setQuery] = useState('');
  const [nudgeDismissed, setNudgeDismissed] = useState(false);
  const [page, setPage] = useState({ filter: '', limit: PAGE_SIZE });
  const [marks,save]=useState<Record<string,Mark>>({});
  const [view,choose]=useState<Mark|'all'>(params.get('view')==='saved'?'saved':params.get('view')==='later'?'later':'all');
  const [saving,wait]=useState(false),[problem,say]=useState('');
  useEffect(()=>{let current=true;if(closedBeta&&viewer?.id)void memberApi<Record<string,Mark>>('members/hub',{action:'marks'}).then(data=>{if(current)save(data);}).catch(()=>{if(current)say('請確認信箱已驗證，再使用收藏。');});return()=>{current=false;};},[viewer?.id]);
  const markTask=async(id:string,value:Mark)=>{
    if(saving)return;
    wait(true);say('');
    const mark=marks[id]===value?null:value;
    try{
      await memberApi('members/hub',{action:'mark',id,mark});
      save(prev=>{const next={...prev};if(mark)next[id]=mark;else delete next[id];return next;});
    }catch(e){say((e as Error).message);}finally{wait(false);}
  };
  const filter = JSON.stringify([windowMinutes,view,category, sortBy, urgentOnly, query]);
  const availableLimit = page.filter === filter ? page.limit : PAGE_SIZE;
  const [searchHistory,search]=useState('');
  const [paidOnly,showPaid]=useState(false);
  const [historyLimit, setHistoryLimit] = useState(PAGE_SIZE);
  const { data: myProfile } = useMyProfile();
  const respondentProfile = isRespondentProfile(myProfile) ? myProfile : null;
  const { data: surveys = [], isLoading: surveysLoading, isError: surveysError, refetch: refetchSurveys } = useAvailableSurveys();
  const { data: history = [], isLoading: historyLoading, isError: historyError, refetch: refetchHistory } = useMyResponses();
  const { data: lotteryResults = [], isLoading: lotteryResultsLoading } = useLotteryResults();
  useWarmForm(browsing && surveys.length > 0);
  useTaskVisit(browsing && !surveysLoading && !surveysError && viewer?.role === 'respondent' ? viewer.id : undefined);
  const appeals = useMyAppeals(tab === 'history');
  const createAppeal = useCreateAppeal();
  const [breakdownOpen, setBreakdownOpen] = useState<string | null>(null);
  const [appealTarget, setAppealTarget] = useState<MyResponseRecord | null>(null);
  const [appealReason, setAppealReason] = useState('');
  const byResponse = new Map(appeals.data?.map(a => [a.responseId, a]));

  useEffect(() => {
    try {
      localStorage.setItem('qw_task_prefs', JSON.stringify({ sortBy, urgentOnly }));
    } catch {
      /* ignore */
    }
  }, [sortBy, urgentOnly]);


  // KPI 計算
  const availableCount = surveys.length;
  const availableLotteryCount = surveys.filter((s) => s.rewardMode === 'lottery').length;
  const fixedRewardSurveys = surveys.filter((s) => s.rewardMode !== 'lottery');
  const potentialReward = fixedRewardSurveys.reduce((sum, s) => sum + (s.rewardPoints ?? 0), 0);
  const shownHistory=history.filter(r=>r.surveyTitle.toLowerCase().includes(searchHistory.trim().toLowerCase())&&(!paidOnly||credited(r)>0));
  const earnedReward = closedBeta ? history.reduce((sum,r)=>sum+credited(r),0) : earnings?.totalEarned ?? history
    .filter((r) => r.rewardStatus === 'paid' || (r.rewardStatus === undefined && r.status === 'rewarded'))
    .reduce((sum, r) => sum + (r.rewardPoints ?? 0), 0);
  const completedCount = history.filter((r) => r.status === 'rewarded' || r.status === 'submitted').length;

  // 篩選 + 排序（不可變副本；recommended = 後端原序）
  const matches = titleFilter(query);
  // 總數包含一般與企業問卷，兩個分頁各自計數。
  const { regular: ordinary, brandSurveys, catCounts } = groupTasks(surveys);
  const regular=closedBeta?filterMarked(surveys,marks,view):ordinary;
  const filteredSurveys = regular
    .filter(s=>fits(s,windowMinutes))
    .filter((s) => !category || (s.category || 'uncategorized') === category)
    .filter((s) => !urgentOnly || (s.deadlineTier && s.deadlineTier !== 'standard'))
    .filter((s) => matches(s.title));
  const displayedSurveys = sortBy === 'recommended' ? (closedBeta?fitOrder(filteredSurveys,marks):filteredSurveys) : [...filteredSurveys].sort((a, b) => {
    if (sortBy === 'reward') return (b.rewardPoints ?? 0) - (a.rewardPoints ?? 0);
    if (sortBy === 'newest') return new Date(b.publishedAt ?? 0).getTime() - new Date(a.publishedAt ?? 0).getTime();
    return 0;
  });

  return (
    <PaperPage paper="tasks" title={closedBeta ? "可填問卷" : "填問卷賺獎勵"} description={closedBeta ? "選擇感興趣的問卷，或接續上次未完成的填答。" : "分享你的觀點，累積問幣兌換獎勵"}>
      {/* 申訴 modal */}
      {appealTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
          onClick={() => { if (!createAppeal.isPending) setAppealTarget(null); }}
        >
          <div
            role="dialog" aria-labelledby="appeal-title" aria-modal="true"
            className="max-h-[90dvh] w-full max-w-md overflow-auto rounded-xl border border-paper-line bg-background p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="appeal-title" className="text-base font-semibold mb-1">申訴填答審核結果</h3>
            <p className="text-sm text-paper-muted mb-3 truncate">{appealTarget.surveyTitle}</p>
            <p className="mb-3 rounded-md bg-paper-sand/50 px-3 py-2 text-xs text-paper-muted">
              請說明作答情況與你認為誤判的原因，避免填入個資。每筆填答僅能申訴一次，複核結果會顯示在填答紀錄。
            </p>
            <textarea
              className="h-28 w-full resize-none rounded-md border border-paper-line bg-background px-3 py-2 text-base focus:outline-none focus:ring-2 focus:ring-paper-sage"
              aria-label="申訴理由"
              maxLength={2000}
              placeholder="申訴理由（至少 5 字）"
              value={appealReason}
              onChange={(e) => setAppealReason(e.target.value)}
            />
            <p className="text-right text-xs text-paper-muted">{appealReason.trim().length} / 2000</p>
            {createAppeal.error ? (
              <p role="alert" className="mt-2 text-sm text-destructive">{extractApiError(createAppeal.error, '申訴送出失敗，請稍後再試')}</p>
            ) : null}
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => { if (!createAppeal.isPending) setAppealTarget(null); }}
                className="rounded-md border border-paper-line px-4 py-2 text-sm hover:bg-paper-sand"
              >
                取消
              </button>
              <button
                onClick={() =>
                  createAppeal.mutate(
                    { responseId: appealTarget.responseId, reason: appealReason.trim() },
                    { onSuccess: () => setAppealTarget(null) },
                  )
                }
                disabled={appealReason.trim().length < 5 || createAppeal.isPending}
                className="rounded-md bg-paper-sage px-4 py-2 text-sm font-medium text-white hover:bg-paper-forest disabled:opacity-50"
              >
                {createAppeal.isPending ? '送出中…' : '送出申訴'}
              </button>
            </div>
          </div>
        </div>
      )}

      {tab !== 'drafts' && resume && (
        <ResumeTask item={resume} count={drafts.items.length} now={drafts.now} view={() => setTab('drafts')} />
      )}
      {tab === 'available' && viewer?.id && viewer.role === 'respondent' && !historyLoading &&
        !historyError && !history.length && !resume && (
          <div className="mb-4"><FirstGuide member={viewer.id} /></div>
        )}
      {closedBeta&&tab==='available'&&<div className="mb-4 flex flex-wrap gap-2">
        {(['all','saved','later','hidden'] as const).map((k,i)=><button type="button" key={k} aria-pressed={view===k} onClick={()=>choose(k)}
         className="min-h-11 rounded-full border bg-white px-4 text-sm aria-pressed:bg-[#305848] aria-pressed:text-white">{['全部','已收藏','稍後填','已隱藏'][i]}</button>)}
        <div className="basis-full rounded-2xl bg-[#f8f3e9] p-3 text-sm text-paper-forest">
 <div className="flex flex-wrap items-center gap-2"><strong>今天有幾分鐘？</strong>
 {[0,3,5,10].map(n=><button type="button" key={n} aria-pressed={windowMinutes===n} className="min-h-11 rounded-xl bg-white px-3 aria-pressed:bg-[#305848] aria-pressed:text-white" onClick={()=>setWindowMinutes(n)}>{n?n+' 分內':'不限'}</button>)}</div>
 <p className="mt-2">依預估時間篩選。推薦排序優先考慮稍後填與收藏，穿插不同分類及仍缺樣本的問卷。</p></div>
 {problem&&<p role="status">{problem}</p>}
      </div>}
      {view==='all' && tab === 'available' && viewer?.id && !surveysLoading && !surveysError && (
        <TaskPicks filteredByPage={closedBeta} key={viewer.id} member={viewer.id} tasks={closedBeta?displayedSurveys:filteredSurveys} drafts={drafts.items} now={drafts.now} />
      )}

      {!closedBeta && <>
      <div className="mb-4 flex flex-wrap justify-end">
        <Link href="/tasks/external" className={p.button}><Ticket size={18} aria-hidden />外部問卷獎勵與抽獎</Link>
      </div>
      </>}
      {/* Tabs — horizontally scrollable on mobile to prevent overflow */}
      <div
        role="tablist"
        aria-label="任務頁籤"
        className={p.taskTabs}
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        {(Object.entries(TAB) as [TabKey, string][]).filter(([key])=>TAB_KEYS.includes(key)).map(([key, label]) => (
          <button
            key={key}
            ref={(el) => registerTabRef(key, el)}
            role="tab"
            id={`tasks-tab-${key}`}
            aria-selected={tab === key}
            aria-controls={`tasks-panel-${key}`}
            tabIndex={tab === key ? 0 : -1}
            onClick={() => setTab(key)}
            onKeyDown={handleTabKeyDown}
          >
            {key === 'brand' && <InlineIcon icon={Store} size={15} />}
            {label}
            {key === 'drafts' && drafts.items.length > 0 && (
              <span>{drafts.items.length}</span>
            )}
            {key === 'available' && regular.length > 0 && (
              <span>
                {regular.length}
              </span>
            )}
            {key === 'lottery' && lotteryResults.length > 0 && (
              <span>
                {lotteryResults.length}
              </span>
            )}
            {key === 'brand' && brandSurveys.length > 0 && (
              <span>
                {brandSurveys.length}
              </span>
            )}
          </button>
        ))}
      </div>

      {tab === 'drafts' && (
        <div role="tabpanel" id="tasks-panel-drafts" aria-labelledby="tasks-tab-drafts">
          <UnfinishedList state={drafts} />
        </div>
      )}

      {tab === 'available' && (
        <div className={p.filters}>
          <SurveySearch query={query} onChange={setQuery} />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as typeof category)}
            aria-label="篩選問卷分類"
          >
            <option value="">全部分類 ({regular.length})</option>
            {(Object.keys(SURVEY_CATEGORY_LABELS) as SurveyCategory[]).map((k) => {
              const n = catCounts[k] ?? 0;
              return (
                <option key={k} value={k}>
                  {SURVEY_CATEGORY_LABELS[k]} ({n})
                </option>
              );
            })}
            {(catCounts.uncategorized ?? 0) > 0 && (
              <option value="uncategorized">未分類 ({catCounts.uncategorized})</option>
            )}
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label="排序方式"
          >
            <option value="recommended">推薦</option>
            {<option value="reward">獎勵高 → 低</option>}
            <option value="newest">最新</option>
          </select>
          <button
            type="button"
            onClick={() => setUrgentOnly((v) => !v)}
            aria-pressed={urgentOnly}
            className={urgentOnly ? p.primary : p.button}
          >
            <InlineIcon icon={Zap} /> 只看加急
          </button>
          {!surveysLoading && !surveysError && (windowMinutes>0 || category || urgentOnly || query) && (
            <span role="status" className="text-sm text-paper-muted">顯示 {displayedSurveys.length} / {regular.length} 份</span>
          )}
          {(windowMinutes>0 || category || urgentOnly || query || sortBy !== 'recommended') && (
            <button
              type="button"
              onClick={() => {
                setCategory('');
                setUrgentOnly(false);
                setWindowMinutes(0);setQuery('');
                setSortBy('recommended');
              }}
              className="text-xs text-paper-muted underline hover:text-paper-ink"
            >
              清除篩選
            </button>
          )}
        </div>
      )}

      {/* Available surveys */}
      {tab === 'available' && (
        <div role="tabpanel" id="tasks-panel-available" aria-labelledby="tasks-tab-available" className={p.tasks}>
          {surveysLoading && (
            <div className="space-y-3" aria-hidden>
              {[0, 1, 2].map((i) => (
                <div key={i} className="animate-pulse rounded-xl border border-paper-line bg-background p-4">
                  <div className="h-3 w-20 rounded bg-paper-sand" />
                  <div className="mt-2 h-4 w-3/4 rounded bg-paper-sand" />
                  <div className="mt-2 h-3 w-28 rounded bg-paper-sand" />
                </div>
              ))}
            </div>
          )}

          {surveysError && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-center">
              <p className="text-sm text-destructive">可填問卷載入失敗。</p>
              <button
                onClick={() => refetchSurveys()}
                className="mt-2 rounded-md border border-destructive/40 px-3 py-1.5 text-xs font-medium text-destructive hover:bg-destructive/10"
              >
                重試
              </button>
            </div>
          )}

          {!surveysLoading && !surveysError && regular.length === 0 && (
            <div className={p.empty}>
            <PaperDivider />
              {brandSurveys.length > 0 ? (
                <button type="button" onClick={() => setTab('brand')} className="min-h-11 font-semibold text-paper-sage hover:underline">
                  查看 {brandSurveys.length} 份可填的企業品牌問卷 →
                </button>
              ) : <p className="text-paper-muted">目前沒有符合條件的問卷</p>}
      {!closedBeta && <>
              <p className="text-xs text-paper-muted mt-1">完善個人資料可接收到更多問卷推薦</p>
              <Link href="/profile/edit" className="mt-4 inline-block text-sm font-semibold text-paper-sage hover:underline">
                編輯個人資料 →
              </Link>
      </>}
            </div>
          )}

          {!surveysLoading && !surveysError && regular.length > 0 && displayedSurveys.length === 0 && (
            <div className={p.empty}>
              <p>目前沒有符合條件的問卷</p>
              <button type="button" className={p.button} onClick={() => {
                setCategory('');
                setUrgentOnly(false);
                setWindowMinutes(0);setQuery('');
              }}>查看全部問卷</button>
            </div>
          )}

          {displayedSurveys.slice(0, availableLimit).map((s, index) => (
            <Fragment key={s.id}>
            <Link
              href={`/tasks/${s.id}`}
              className={p.task}
            >
              {/* QUA-279: Cover image as card background */}
              {s.coverImageUrl ? (
                <div className="relative h-36 bg-cover bg-center" style={{ backgroundImage: `url(${resolveAssetUrl(s.coverImageUrl)})` }}>
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/20 to-transparent" />
                  <div className="absolute bottom-3 left-4 right-4">
                    <div className="flex items-center gap-2">
                      {s.category && (
                        <span className="rounded-full bg-white/20 backdrop-blur-sm text-white px-2 py-0.5 text-[10px] font-medium">
                          {SURVEY_CATEGORY_LABELS[s.category as SurveyCategory] ?? s.category}
                        </span>
                      )}
                      <p className="font-semibold text-white text-sm truncate">{s.title}</p>
                    </div>
                  </div>
                  <div className="absolute top-3 right-3">
                    {<span className="text-sm font-extrabold text-white drop-shadow-lg">{rewardLabel(s)}</span>}
                  </div>
                </div>
              ) : null}
              <div className="p-4">
                {sortBy==='recommended' && !!s.recommendation?.reasons.length &&
                  <p className="mb-2 text-xs font-semibold leading-5 text-paper-forest">推薦給你 · {s.recommendation.reasons.join('、')}</p>}
                {!s.coverImageUrl && (
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {s.category && (
                          <span className="rounded-full bg-paper-line text-paper-ink px-2 py-0.5 text-[10px] font-medium">
                            {SURVEY_CATEGORY_LABELS[s.category as SurveyCategory] ?? s.category}
                          </span>
                        )}
                        <p className={p.taskTitle}>{s.title}</p>
                      </div>
                    </div>
                    <div className="max-w-[42%] shrink-0 break-words text-right">
                      {<span className="text-base font-extrabold text-paper-reward">{rewardLabel(s)}</span>}
                      <p className="text-[10px] uppercase tracking-wide text-paper-muted mt-0.5">{closedBeta&&!s.rewardPoints&&!s.isBrandSurvey?'參與方式':'獎勵'}</p>
                    </div>
                  </div>
                )}
                {s.description && (
                  <p className={`text-sm text-paper-muted mt-1 line-clamp-2 ${s.coverImageUrl ? 'pl-0' : ''}`}>
                    {s.description}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2.5 text-xs text-paper-muted">
                  <span className="inline-flex items-center gap-1">
                    <InlineIcon icon={UsersRound} size={14} />
                    {s.completedCount}/{s.targetCount} 份
                  </span>
                  {(s.estimatedMinutes || (s.questionCount ?? 0) > 0) && (
                    <span className="inline-flex items-center gap-1">
                      <InlineIcon icon={Clock3} size={14} />
                      約 {s.estimatedMinutes ?? estimateFillMinutes(s.questionCount ?? 0)} 分鐘
                    </span>
                  )}
                  {s.externalUrl && (
                    <span className="rounded bg-paper-leaf px-1.5 py-0.5 font-medium text-paper-forest"><InlineIcon icon={Link2} /> 外部問卷</span>
                  )}
                  {s.expiresAt && (
                    <span>截止 {new Date(s.expiresAt).toLocaleDateString('zh-TW')}</span>
                  )}
                  {s.isAnonymous && (
                    <span className="rounded bg-paper-sand px-1.5 py-0.5">匿名</span>
                  )}
                  {s.deadlineTier && s.deadlineTier !== 'standard' && (
                    <span className="rounded bg-paper-peach px-1.5 py-0.5 font-medium text-paper-brown"><InlineIcon icon={Zap} /> 加急</span>
                  )}
                  {s.publishedAt && drafts.now - new Date(s.publishedAt).getTime() < 86400000 && (
                    <span className="rounded bg-paper-leaf px-1.5 py-0.5 font-medium text-paper-forest">新</span>
                  )}
                  {s.targetCount > 0 && s.completedCount / s.targetCount >= 0.8 && (
                    <span className="rounded bg-rose-100 px-1.5 py-0.5 font-medium text-rose-700">即將額滿</span>
                  )}
                </div>
                {s.rewardMode === 'lottery' && (
                  <div className="mt-2 rounded-md border border-paper-reward/20 bg-paper-reward-light px-2 py-1.5 text-xs text-paper-reward">
                    <p className="font-bold">抽獎回饋：{s.lotteryPrize ?? '獎品'}</p>
                    <p className="mt-0.5 font-semibold">
                      {lotteryDisclosure(s)}。{s.lotteryCoinAmount ? '獎池已預留，可查驗抽獎結果。' : '有效填答者會收到資格與開獎結果通知，平台追蹤建立者履約。'}
                    </p>
                  </div>
                )}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  {s.coverImageUrl && <span className="text-base font-extrabold text-paper-reward">{rewardLabel(s)}</span>}
                  <span className={p.taskAction}>查看問卷 <ArrowRight size={16} aria-hidden /></span>
                </div>
              </div>
            </Link>
            {closedBeta&&<div className="mb-4 flex flex-wrap items-center justify-end gap-2 text-sm">
             {(['saved','later','hidden'] as const).map((k,i)=><button key={k} aria-label={((marks[s.id]===k?"取消":"")+["收藏","稍後填","隱藏"][i]+"「"+s.title+"」")} className="min-h-11 rounded-lg px-2 text-paper-forest aria-pressed:bg-[#e3eae1]" disabled={saving} aria-pressed={marks[s.id]===k} onClick={()=>void markTask(s.id,k)}>
             {marks[s.id]===k?'取消':''}{['收藏','稍後填','隱藏'][i]}</button>)}
             <a className="py-3 text-paper-muted" href={'/center?report='+s.id+'#help'}>檢舉</a></div>}
            {index === Math.min(3, displayedSurveys.length) - 1 && !closedBeta && <PromotionSlot placement="list" />}
            </Fragment>
          ))}
          {!surveysLoading && !surveysError && regular.length === 0 && !closedBeta && <PromotionSlot placement="list" />}

          {availableLimit < displayedSurveys.length && (
            <button
              type="button"
              onClick={() => setPage({ filter, limit: availableLimit + PAGE_SIZE })}
              className="w-full rounded-xl border border-dashed border-paper-line py-3 text-sm font-medium text-paper-muted hover:bg-paper-sand transition-colors"
            >
              載入更多（還有 {displayedSurveys.length - availableLimit} 份）
            </button>
          )}
        </div>
      )}

      {/* 企業品牌問卷(淡金色) */}
      {tab === 'brand' && (
        <div role="tabpanel" id="tasks-panel-brand" aria-labelledby="tasks-tab-brand" className="space-y-3">
          {/* 金色主打橫幅 */}
          <div className="relative overflow-hidden rounded-xl border border-paper-line bg-gradient-to-br from-paper-sand via-paper-peach to-paper-peach p-5">
            <div className="pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full bg-paper-clay/15 blur-2xl" />
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-paper-clay">企業品牌問卷專區</p>
            <h2 className="mt-1.5 text-xl font-bold text-paper-clay"><InlineIcon icon={Zap} /> 填品牌問卷，領優惠券</h2>
            <p className="mt-1.5 text-sm text-paper-clay">
              這裡是企業品牌投放問卷的專屬空間。完成品牌問卷並通過品質審核，
              即可獲得該品牌提供的優惠券，自動存入你的「優惠券夾」。
            </p>
            <Link href={"/wallet?tab=coupons"} className="mt-3 inline-block text-sm font-semibold text-paper-clay underline hover:text-paper-clay">
              查看我的優惠券夾 →
            </Link>
          </div>

          {surveysLoading && (
            <div className="animate-pulse rounded-xl border border-paper-line bg-paper-sand/50 p-4">
              <div className="h-4 w-3/4 rounded bg-paper-peach" />
              <div className="mt-2 h-3 w-28 rounded bg-paper-peach" />
            </div>
          )}

          {!surveysLoading && brandSurveys.length === 0 && (
            <div className="rounded-xl border-2 border-dashed border-paper-line bg-paper-sand/30 p-12 text-center">
              <InlineIcon icon={Store} size={30} />
              <p className="mt-2 font-semibold text-paper-clay">目前還沒有進行中的品牌問卷</p>
              <p className="mt-1 text-xs text-paper-clay">品牌活動上線時會出現在這裡，記得常回來看看</p>
            </div>
          )}

          {brandSurveys.map((s) => (
            <Link
              key={s.id}
              href={`/tasks/${s.id}`}
              className="block overflow-hidden rounded-xl border border-paper-line bg-gradient-to-br from-paper-canvas to-paper-sand transition-all hover:-translate-y-0.5 hover:border-paper-clay/60 hover:shadow-md"
            >
              <div className="p-4">
                {!!s.recommendation?.reasons.length && (
                  <p className="mb-2 text-xs font-semibold leading-5 text-paper-clay">
                    推薦給你 · {s.recommendation.reasons.join('、')}
                  </p>
                )}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-paper-peach px-2 py-0.5 text-[10px] font-semibold text-paper-clay">
                        <InlineIcon icon={Store} size={15} /> {s.couponBrand ?? '品牌活動'}
                      </span>
                      <span className="rounded bg-paper-clay/10 px-1.5 py-0.5 text-[10px] font-medium text-paper-clay">
                        <InlineIcon icon={Clock3} size={14} /> 約 {s.estimatedMinutes ?? estimateFillMinutes(s.questionCount ?? 0)} 分鐘
                      </span>
                    </div>
                    <p className="mt-1.5 truncate font-semibold text-paper-clay">{s.title}</p>
                    {s.description && (
                      <p className="mt-1 line-clamp-2 text-sm text-paper-clay">{s.description}</p>
                    )}
                  </div>
                  <div className="max-w-[45%] shrink-0 break-words text-right">
                    <span className="text-sm font-bold text-paper-reward"><InlineIcon icon={Ticket} /> {s.couponTitle}</span>
                    {s.rewardPoints > 0 && <p className="text-sm font-semibold">另得 {wenCoins(s.rewardPoints)}</p>}
                    <p className="mt-1 text-xs text-paper-clay">審核通過後發放</p>
                    {s.couponExpiresAt && <p className="text-xs text-paper-clay">有效至 {formatDate(s.couponExpiresAt)}</p>}
                  </div>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-paper-clay">
                  <span>{s.completedCount}/{s.targetCount} 份</span>
                  {s.expiresAt && <span>截止 {new Date(s.expiresAt).toLocaleDateString('zh-TW')}</span>}
                  {s.isAnonymous && <span className="rounded bg-paper-peach/70 px-1.5 py-0.5">匿名</span>}
                  <span className={p.taskAction}>查看問卷 <ArrowRight size={16} aria-hidden /></span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}

      {/* History */}
      {tab === 'history' && (
        <div role="tabpanel" id="tasks-panel-history" aria-labelledby="tasks-tab-history" className="space-y-3">
          {closedBeta&&!historyError&&!historyLoading&&<Journal earned={earnedReward}/>}
          {history.length>0&&<div className="flex flex-wrap items-center gap-3 text-sm">
            <input type="search" aria-label="搜尋填過的問卷" placeholder="搜尋填過的問卷" value={searchHistory} className="min-h-11 min-w-0 flex-1 rounded-xl border border-paper-line bg-background px-3 text-base" onChange={e=>{search(e.target.value);setHistoryLimit(PAGE_SIZE)}}/>
            <label><input type="checkbox" aria-label="只看已入帳" checked={paidOnly} onChange={e=>{showPaid(e.target.checked);setHistoryLimit(PAGE_SIZE)}}/> 只看已入帳</label>
            <span>共 {shownHistory.length} 筆</span>
          </div>}
          <div className="flex flex-wrap items-center justify-end gap-2 text-sm">
            {appeals.isError && <span role="alert">無法取得申訴進度，請重試。</span>}
            <button type="button" disabled={appeals.isFetching || historyLoading}
              onClick={() => { void refetchHistory(); void appeals.refetch(); }}
              className="min-h-11 rounded-lg border border-paper-line px-3 hover:bg-paper-sand disabled:opacity-60">
              {appeals.isFetching ? '更新中…' : '更新審核進度'}
            </button>
          </div>
          {historyLoading && (
            <div className="space-y-3" aria-hidden>
              {[0, 1].map((i) => (
                <div key={i} className="animate-pulse rounded-xl border border-paper-line bg-background p-4">
                  <div className="h-4 w-1/2 rounded bg-paper-sand" />
                  <div className="mt-2 h-3 w-24 rounded bg-paper-sand" />
                </div>
              ))}
            </div>
          )}

          {historyError && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-center">
              <p className="text-sm text-destructive">填答紀錄載入失敗。</p>
              <button
                type="button"
                onClick={() => refetchHistory()}
                className="mt-2 rounded-md border border-destructive/40 px-3 py-1.5 text-xs font-medium text-destructive hover:bg-destructive/10"
              >
                重試
              </button>
            </div>
          )}

          {!historyLoading && !historyError && history.length === 0 && (
            <p className="text-sm text-paper-muted text-center py-12">尚無填答紀錄</p>
          )}

          {history.length > 0 && (
            <div className="flex justify-end">
              <button
                onClick={() => {
                  const rows: string[][] = [['問卷', '狀態', '提交時間', '獎勵方式', '實收問幣', '刮刮卡等級', '其中刮刮卡問幣', '優惠券', '品質分']];
                  for (const r of shownHistory) {
                    rows.push([
                      r.surveyTitle,
                      STATUS_LABELS[r.status] ?? r.status,
                      r.submittedAt ? new Date(r.submittedAt).toLocaleString('zh-TW') : '',
                      rewardLabel(r), String(credited(r)), r.cardPrize?levels[r.cardPrize.tier]?.name+'卡':'',String(r.cardPrize?.amount??0), r.couponTitle??'',
                      r.qualityScore != null ? String(r.qualityScore) : '',
                    ]);
                  }
                  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `填答紀錄_${new Date().toISOString().slice(0, 10)}.csv`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="rounded-md border border-paper-line px-3 py-1.5 text-xs font-medium text-paper-muted hover:bg-paper-sand"
              >
                匯出 CSV
              </button>
            </div>
          )}

          {history.length>0&&!shownHistory.length&&<p>沒有符合條件的紀錄。</p>}
          {shownHistory.slice(0, historyLimit).map((r) => (
            <div key={r.responseId} className="rounded-xl border border-paper-line bg-background p-4 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex-1 min-w-0">
                <p className="font-medium truncate">{r.surveyTitle}</p>
                <p className="text-xs text-paper-muted mt-1">
                  {r.submittedAt
                    ? new Date(r.submittedAt).toLocaleString('zh-TW')
                    : ''}
                </p>
                {typeof r.qualityScore === 'number' && (
                  <span
                    className={[
                      'mt-1.5 inline-block rounded px-1.5 py-0.5 text-[11px] font-medium',
                      r.qualityBreakdown?.status === 'rejected'
                        ? 'bg-red-50 text-red-600'
                        : r.qualityBreakdown?.status === 'suspicious'
                          ? 'bg-paper-peach text-paper-brown'
                          : 'bg-paper-mist text-paper-forest',
                    ].join(' ')}
                    title="品質審核分數"
                  >
                    {r.status === 'rewarded' ? '初審品質分' : '品質分'} {r.qualityScore}
                  </span>
                )}
                <AppealStatus response={r} appeal={byResponse.get(r.responseId)}
                  ready={appeals.isSuccess && !appeals.isFetching}
                  onAppeal={() => { createAppeal.reset(); setAppealTarget(r); setAppealReason(''); }} />
                {(r.qualityBreakdown?.status === 'rejected' || r.qualityBreakdown?.status === 'suspicious') && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setBreakdownOpen(breakdownOpen === r.responseId ? null : r.responseId)}
                      className="text-[11px] font-medium text-paper-sage underline-offset-2 hover:underline"
                    >
                      {breakdownOpen === r.responseId ? '收合扣分明細' : '查看扣分明細'}
                    </button>
                  </div>
                )}
                {breakdownOpen === r.responseId && (
                  <QualityBreakdownDetail breakdown={r.qualityBreakdown} hasAppeal={byResponse.has(r.responseId)} status={r.status} statusLabel={STATUS_LABELS[r.status] ?? r.status} />
                )}
                {r.isBrandSurvey && ['submitted','rewarded'].includes(r.status) &&
                  <Link className="mt-2 inline-flex min-h-11 items-center text-xs font-semibold text-paper-forest underline" href={'/tasks/'+r.surveyId}>查看品牌問卷回饋與聯絡邀請</Link>}
                {r.couponTitle&&<p className="mt-2 text-sm text-paper-forest">已領優惠券 · {r.couponTitle}</p>}
                {closedBeta&&['submitted','pending_review','rewarded'].includes(r.status)&&<Lounge id={r.surveyId}/>}
                {r.cardPrize&&<details className="mt-2"><summary className="cursor-pointer py-3 font-semibold text-paper-forest">
                  {levels[r.cardPrize.tier]?.name}卡 · 加碼 +{r.cardPrize.amount} 問幣 · 刮開
                </summary><BonusReceipt row={r}/></details>}
                {r.cards&&!r.cardPrize&&r.status!=='rejected'&&<small>尚未獲得加碼卡</small>}
                {validStyle(r.scratchCard)&&r.rewardStatus==='paid'&&Number(r.creditedPoints)>0&&
                  <details className="mt-2"><summary className="cursor-pointer py-3 font-semibold text-paper-forest">查看獎勵刮刮卡</summary>
                    <ReceiptCard row={r}/>
                  </details>}
                {r.ticket && <TicketLink id={r.surveyId} ticket={r.ticket}/>}
                {r.rewardMode === 'lottery' && ['submitted', 'rewarded'].includes(r.status) && (
                  <p className="mt-1 text-xs font-semibold text-paper-brown">
                    {r.lotteryDrawnAt
                      ? '已開獎，請至「抽獎回饋」查看結果'
                      : `已取得抽獎資格，等待開獎通知 · ${lotteryDisclosure(r)}`}
                  </p>
                )}
              </div>
              <div className="order-first flex min-w-0 flex-wrap items-center justify-between gap-x-2 sm:order-last sm:block sm:max-w-[40%] sm:text-right [overflow-wrap:anywhere]">
                <span className={[
                  'inline-block rounded-full px-2.5 py-0.5 text-xs font-medium',
                  r.rewardStatus === 'paid' || (!r.rewardStatus && r.status === 'rewarded') ? 'bg-paper-leaf text-paper-forest' :
                  r.status === 'submitted' ? 'bg-paper-leaf text-paper-forest' :
                  r.status === 'rejected' ? 'bg-red-100 text-red-700' :
                  'bg-paper-sand text-paper-muted',
                ].join(' ')}>
                  {r.rewardStatus === 'paid' ? '問幣已入帳' : r.rewardStatus === 'pending' ? '問幣待入帳'
                    : r.rewardStatus === 'held' ? '歷史獎勵核對中' : r.rewardStatus === 'review' ? '審核中' : STATUS_LABELS[r.status] ?? r.status}
                </span>
                {<p className="text-sm font-bold mt-1.5 text-paper-sage">{credited(r)>0?'實收 +'+credited(r)+' 問幣':r.rewardMode==='lottery'?rewardLabel(r):r.rewardPoints>0?'尚未入帳 · '+r.rewardPoints+' 問幣':r.cards?'抽加碼卡':'自願填答'}</p>}
              </div>
            </div>
          ))}

          {historyLimit < shownHistory.length && (
            <button
              type="button"
              onClick={() => setHistoryLimit((n) => n + PAGE_SIZE)}
              className="w-full rounded-xl border border-dashed border-paper-line py-3 text-sm font-medium text-paper-muted hover:bg-paper-sand transition-colors"
            >
              載入更多（還有 {shownHistory.length - historyLimit} 筆）
            </button>
          )}
        </div>
      )}

      {tab === 'lottery' && (
        <div role="tabpanel" id="tasks-panel-lottery" aria-labelledby="tasks-tab-lottery" className="space-y-3">
          {lotteryResultsLoading && (
            <div className="space-y-3" aria-hidden>
              {[0, 1].map((i) => (
                <div key={i} className="animate-pulse rounded-xl border border-paper-line bg-background p-4">
                  <div className="h-4 w-2/5 rounded bg-paper-sand" />
                  <div className="mt-2 h-3 w-32 rounded bg-paper-sand" />
                </div>
              ))}
            </div>
          )}
          {!lotteryResultsLoading && lotteryResults.length === 0 && (
            <p className="rounded-xl border-2 border-dashed border-paper-line py-12 text-center text-sm text-paper-muted">尚無抽獎結果紀錄</p>
          )}
          {lotteryResults.map((result) => <LotteryResultCard key={result.id} result={result} />)}
        </div>
      )}
      {!closedBeta && <>
      <section aria-label="任務工具與獎勵" className="mt-8">
      <div className={p.tools}>
        {respondentProfile && <Link href="/profile" className="flex items-center">
          信譽 {respondentProfile.reputationScore} 分 · {reputationRights(respondentProfile.reputationScore)}
        </Link>}
        <Nearby />
        <InviteLink />
        {viewer?.role === 'respondent' && <TesterPass key={viewer.id} />}
      </div>

      {/* 個資完整度提示（available tab、未完善、未關閉時） */}
      {tab === 'available' && respondentProfile && !nudgeDismissed && profileCompleteness(respondentProfile).percent < 100 && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-paper-sage/30 bg-paper-sage/5 px-4 py-2.5">
          <p className="min-w-0 flex-1 text-xs leading-relaxed text-paper-sage">
            完善個人資料（目前 {profileCompleteness(respondentProfile).percent}%）可被媒合到更多問卷。
            <Link href="/profile/edit" className="ml-1 font-semibold underline">去完善 →</Link>
          </p>
          <button
            onClick={() => setNudgeDismissed(true)}
            className="shrink-0 text-xs text-paper-muted hover:text-paper-ink"
            aria-label="關閉提示"
          >
            <InlineIcon icon={X} size={15} />
          </button>
        </div>
      )}

      {tab !== 'drafts' && <>
      <div className={p.metrics}>
        <Metric
          label="可填總數"
          value={availableCount}
          suffix="份"
          extra={availableCount > 0 ? `固定獎勵 ${wenCoins(potentialReward)}` : '完善資料以接收更多'}
        />
        <Metric label="已完成" tone="complete" value={completedCount} suffix="份" />
        <Metric
          label="累計收益"
          tone="reward"
          value={earnedReward}
          suffix="問幣"
          extra={availableLotteryCount > 0 ? `${availableLotteryCount} 份可參與抽獎` : undefined}
        />
      </div>

      {viewer?.id && tab === 'available' && <TaskCoinGoal userId={viewer.id} />}
      <AssistantPanel />
      </>}

      </section>
      </>}
    </PaperPage>
  );
}

function LotteryResultCard({ result }: { result: LotteryResult }) {
  if (result.isWinner) return <LotteryWinningCard winning={result} />;
  return (
    <section className="rounded-xl border border-paper-line bg-paper-sand p-4">
      <h2 className="font-semibold text-paper-ink">{result.surveyTitle}</h2>
      <p className="mt-1 text-sm text-paper-muted">本次未抽中「{result.prize}」，感謝你的參與。</p>
      {result.drawnAt && <p className="mt-2 text-xs text-paper-muted">開獎時間：{new Date(result.drawnAt).toLocaleString('zh-TW')}</p>}
      <LotteryAuditBadge result={result} />
    </section>
  );
}

function LotteryWinningCard({ winning }: { winning: LotteryResult }) {
  const [issueNote, setIssueNote] = useState('');
  const confirm = useConfirmLotteryReceipt();
  const report = useReportLotteryIssue();
  const { canConfirm, canReport, fulfillmentOverdue } = lotteryWinnerActions(winning);
  if(winning.lotteryCoinAmount) return <section className="rounded-xl border border-paper-leaf bg-paper-mist p-4">
    <h2 className="font-semibold">{winning.surveyTitle}</h2>
    <p className="mt-1 text-sm font-bold text-paper-forest">恭喜中獎，{winning.lotteryCoinAmount} 問幣已入帳</p>
    <LotteryAuditBadge result={winning}/>
  </section>;

  return (
    <section className="rounded-xl border border-paper-peach bg-paper-peach/60 p-4">
      <h2 className="font-semibold text-paper-ink">{winning.surveyTitle}</h2>
      <p className="mt-1 text-sm font-bold text-paper-brown">中獎獎品：{winning.prize}</p>
      {winning.fulfillmentNote ? (
        <p className="mt-3 whitespace-pre-wrap rounded-lg bg-white p-3 text-sm text-paper-ink">兌獎說明：{winning.fulfillmentNote}</p>
      ) : (
        <p className="mt-3 text-xs text-paper-muted">等待問卷建立者送出兌獎方式。平台會追蹤履約狀態。</p>
      )}
      {winning.fulfillmentDueAt && !winning.platformVerifiedAt && (
        <p className={`mt-3 text-xs font-semibold ${fulfillmentOverdue ? 'text-red-700' : 'text-paper-muted'}`}>
          建立者履約期限：{new Date(winning.fulfillmentDueAt).toLocaleString('zh-TW')}
          {fulfillmentOverdue ? '，目前已逾期，可向平台回報。' : '。'}
        </p>
      )}
      {(canConfirm || canReport) && (
        <div className="mt-3 space-y-2">
          {canConfirm && (
            <button
              type="button"
              disabled={confirm.isPending}
              onClick={() => confirm.mutate(winning.id)}
              className="rounded-lg bg-paper-forest px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              我已收到獎品
            </button>
          )}
          {canReport && (
            <>
              <textarea aria-label="獎品未收到的原因"
                value={issueNote}
                onChange={(event) => setIssueNote(event.target.value)}
                placeholder="若尚未收到獎品，請說明問題，平台會介入協助。"
                className="min-h-20 w-full rounded-lg border border-paper-peach bg-white px-3 py-2 text-sm"
              />
              <button
                type="button"
                disabled={issueNote.trim().length < 5 || report.isPending}
                onClick={() => report.mutate({ id: winning.id, note: issueNote })}
                className="rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-50"
              >
                {winning.fulfillmentStatus === 'pending' ? '回報建立者逾期未通知' : '回報尚未收到'}
              </button>
            </>
          )}
        </div>
      )}
      {winning.recipientStatus === 'received' && <p className="mt-3 text-xs font-semibold text-paper-forest">已確認收到獎品，等待平台完成核驗。</p>}
      {winning.recipientStatus === 'issue_reported' && <p className="mt-3 text-xs font-semibold text-red-700">已回報平台介入處理：{winning.recipientIssueNote}</p>}
      {winning.platformInterventionNote && (
        <div className="mt-3 rounded-lg border border-paper-leaf bg-paper-mist p-3 text-xs text-paper-forest">
          <p className="font-semibold">平台客服處理歷程</p>
          <div className="mt-2 space-y-2">
            {(winning.platformInterventionHistory?.length
              ? winning.platformInterventionHistory
              : [{ intervenedAt: winning.platformIntervenedAt, note: winning.platformInterventionNote, reason: 'winner_issue' as const }]
            ).map((entry, index) => (
              <p key={`${entry.intervenedAt}-${index}`} className="whitespace-pre-wrap rounded-md bg-white/70 p-2 font-semibold">
                {entry.note}
                {entry.intervenedAt && <span className="mt-1 block font-normal text-paper-forest">{new Date(entry.intervenedAt).toLocaleString('zh-TW')}</span>}
              </p>
            ))}
          </div>
        </div>
      )}
      {winning.platformVerifiedAt && <p className="mt-2 text-xs font-semibold text-paper-forest">平台已核驗完成。</p>}
      <LotteryAuditBadge result={winning} />
    </section>
  );
}

function TicketLink({id,ticket}:{id:string;ticket:string}) {
  return <div className="mt-2 max-w-full space-y-2 text-xs text-paper-forest">
    <p className="break-all">我的匿名序號 <code className="select-all">{ticket}</code></p>
    <Link className="inline-block py-2 font-semibold underline" href={'/lottery/'+id}>核對問幣獎池與中獎結果</Link>
  </div>;
}

function LotteryAuditBadge({ result }: { result: LotteryResult }) {
  if(result.ticket) return <TicketLink id={result.surveyId} ticket={result.ticket}/>;
  if (result.drawAuditVerified === null) return null;
  return (
    <p className={`mt-3 rounded-lg px-3 py-2 text-xs font-semibold ${result.drawAuditVerified ? 'bg-paper-mist text-paper-forest' : 'bg-red-50 text-red-700'}`}>
      平台抽獎公平性核對：{result.drawAuditVerified ? '通過' : '異常，請聯絡客服'} · {result.participantCount} 位有效參與者
    </p>
  );
}

// ─── AI Assistant Panel ──────────────────────────────────────────────────────

function AssistantPanel() {
  const [enabled, setEnabled] = useState(false);
  const { data, isLoading, isFetching, error, refetch } = useRespondentAssistant(enabled);

  return (
    <section className={p.assistant}>
      <AssistantHeader
        title="AI 推薦"
        description="依據興趣和填答紀錄，推薦適合你的問卷。"
        action={enabled ? '重新生成' : '取得推薦'}
        busy={isLoading || isFetching}
        onRequest={() => (enabled ? refetch() : setEnabled(true))}
      />
      {(isLoading || isFetching) && (
        <div className="relative space-y-2">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-3 animate-pulse rounded bg-paper-line" style={{ width: `${100 - i * 8}%` }} />
          ))}
        </div>
      )}

      {error && (
        <p className="relative text-sm text-red-600">AI 服務暫時無法使用</p>
      )}

      {data && !isLoading && !isFetching && (
        <div className="relative space-y-4">
          {data.topPick && (
            <div className="rounded-lg bg-white p-4 shadow-sm border border-paper-sage/15">
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-paper-sage mb-1">
                    <InlineIcon icon={Target} /> 最適合你的問卷
                  </p>
                  <p className="text-base font-bold text-paper-ink">{data.topPick.title}</p>
                  <p className="text-sm text-paper-ink mt-1 leading-relaxed">{data.topPick.reason}</p>
                </div>
                <div className="shrink-0 text-right">
                  <span className="text-2xl font-extrabold text-paper-sage">{wenCoins(data.topPick.reward)}</span>
                  <p className="text-[10px] uppercase tracking-wide text-paper-muted">獎勵</p>
                </div>
              </div>
              <Link
                href={`/tasks/${data.topPick.surveyId}`}
                className="mt-3 inline-flex items-center gap-1 rounded-md bg-paper-sage px-3 py-1.5 text-xs font-bold text-white hover:bg-paper-forest"
              >
                立即填寫 →
              </Link>
            </div>
          )}

          {!data.topPick && (
            <div className="rounded-lg bg-white p-4 border border-dashed border-paper-edge text-center">
              <p className="text-sm text-paper-muted">目前沒有符合你的新問卷</p>
              <Link href="/profile/edit" className="mt-2 inline-block text-xs font-semibold text-paper-sage hover:underline">
                完善個人資料以接收更多推薦 →
              </Link>
            </div>
          )}

          {/* Earnings snapshot */}
          <div className="grid grid-cols-3 gap-2">
            <EarnStat label="已完成" tone="complete" value={data.earnings.completed} suffix="份" />
            <EarnStat label="累計收益" tone="reward" value={data.earnings.totalEarned} suffix="問幣" />
            <EarnStat label="本週潛能" value={data.earnings.weeklyPotential} suffix="問幣" hint="(若每天 1 份)" />
          </div>

          {/* Tips */}
          {data.tips.length > 0 && (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-paper-muted mb-1.5">
                <InlineIcon icon={Lightbulb} /> 賺更多的技巧
              </p>
              <ul className="space-y-1">
                {data.tips.map((t, i) => (
                  <li key={i} className="border-l-2 border-paper-edge bg-paper-peach/50 pl-2 py-1 text-xs text-paper-ink rounded-r">
                    {t}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="text-[10px] text-paper-muted text-right">
            生成於 {new Date(data.generatedAt).toLocaleString('zh-TW')}
          </p>
        </div>
      )}
    </section>
  );
}

function EarnStat({ label, value, prefix, suffix, hint, tone }: {
  tone?: React.ComponentProps<typeof Metric>['tone'];
  label: string;
  value: number;
  prefix?: string;
  suffix?: string;
  hint?: string;
}) {
  return (
    <div className="rounded-lg bg-white/80 p-2.5 border border-paper-sage/10">
      <p className="text-[10px] uppercase tracking-wide text-paper-muted">{label}</p>
      <p data-tone={tone} className="mt-0.5 text-base font-bold text-paper-ink">
        {prefix && <span className="text-xs font-normal text-paper-muted mr-0.5">{prefix}</span>}
        {value}
        {suffix && <span className="ml-0.5 text-xs font-normal text-paper-muted">{suffix}</span>}
      </p>
      {hint && <p className="text-[9px] text-paper-muted">{hint}</p>}
    </div>
  );
}
