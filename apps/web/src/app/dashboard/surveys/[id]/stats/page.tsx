'use client';
import {Lounge} from '@/components/reader-journal';
import {LocalInsight} from '@/components/member-launch';

export const dynamic = 'force-static';
export const dynamicParams = false;

import {
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  ChartNoAxesCombined,
  CheckCircle2,
  CircleAlert,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  Funnel,
  Link2,
  LockKeyhole,
  MessageSquareText,
  Pause,
  PencilLine,
  Presentation,
  Search,
  ShieldCheck,
  Target,
  TriangleAlert,
  Users,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { InlineIcon } from '@/components/icons/inline-icon';
import { useEffect, useRef, useState, useMemo, useSyncExternalStore } from 'react';
import { useEscapeKey } from '@/components/ui/use-escape-key';
import { useFocusTrap } from '@/components/ui/use-focus-trap';
import { useLockBodyScroll } from '@/components/ui/use-lock-body-scroll';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { onlineManager, useQuery, useQueryClient } from '@tanstack/react-query';
import { FREE_MODEL_HINT, modelSwitchNote, MODEL_NAMES, SURVEY_MODELS } from '@/lib/survey-models';
import { useTaskModel } from '@/hooks/use-task-model';
import { SurveyModelSelect } from '@/components/survey-editor/survey-model-select';
import { Lifecycle } from '@/components/stats/lifecycle';
import { api } from '@/lib/api';
import { getToken } from '@/lib/token';
import { useSurvey, useSurveyTrend, useSavedAiInsights, useGenerateAiInsights, isMutationOutcomeUnknown, useQuestionSentiment, useRespondents, useAiUsage, useSurveyLottery, useDrawSurveyLottery, useFulfillSurveyLottery, useFulfillSurveyLotteryWinner, usePauseSurvey, useCloseSurvey, usePublishSurvey, type ReportType, type SurveyAiInsights } from '@/hooks/use-surveys';
import { useSaveScaleSettings, useScaleReliability } from '@/hooks/use-analytics';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import type { BatchAnalysisResult } from '@/hooks/use-analytics';
import { usePointsSummary } from '@/hooks/use-wallet';
import { extractApiError } from '@/lib/extract-error';
import { formatDateTime } from '@/lib/datetime';
import { useAppToast } from '@/components/ui/app-toast';
import { BatchAnalysisModal } from '@/components/stats/batch-analysis-modal';
import { FactorPanel } from '@/components/stats/hypothesis-lab';
import { ResearchGuide } from '@/components/stats/research-guide';
import { PriceSummary, NumberSummary, ChoiceSummary, type Descriptive } from '@/components/stats/question-summary';
import { percentage } from '@/components/stats/stat-format';
import { QualityDonut, RatingDistribution } from '@/components/stats/charts';
import { EvidenceBrief } from '@/components/stats/evidence-brief';
import { RecruitmentPanel } from '@/components/stats/recruitment-panel';
import { PacePanel } from '@/components/stats/pace-panel';
import { TrendLineChart } from '@/components/stats/trend-chart';
import { CrossTabSection } from '@/components/stats/cross-tab-panel';
import { NpsSection } from '@/components/stats/nps-gauge';
import { CorrelationSection } from '@/components/stats/correlation-panel';
import { GroupComparisonSection } from '@/components/stats/group-comparison-panel';
import { RegressionSection } from '@/components/stats/regression-panel';
import { SegmentationSection } from '@/components/stats/segmentation-panel';
import { ReportHistory } from '@/components/stats/report-history';
import { AiReportExport } from '@/components/stats/ai-report-export';
import { StatsPageSkeleton, StatsPanelSkeleton, PanelSkeletonContent } from '@/components/stats/panel-skeleton';
import { EmptyCapabilityCard } from '@/components/stats/empty-capability-card';

interface OptionCount { optionId: string; label: string; count: number; meanRank?: number; points?: number }
function UploadedImages({surveyId,questionId}:{surveyId:string;questionId:string}){
  const [page,setPage]=useState(0);
  const {data,isError,isLoading}=useQuery<{images:string[];more:boolean}>({
    queryKey:['attachments',surveyId,questionId,page],enabled:page>0,gcTime:0,
    queryFn:async()=> (await api.get('/surveys/'+surveyId+'/attachments',{params:{questionId,page}})).data,
  });
  return <div className="space-y-2 text-sm">
    <button type="button" className="min-h-11 underline" onClick={()=>setPage(page?0:1)}>{page?'收起圖片':'查看壓縮圖片（僅發卷者）'}</button>
    {page>0&&<>{isLoading?'載入中…':isError?'無法讀取圖片，請重新開啟。':null}
      <div className="grid gap-3 sm:grid-cols-2">{data?.images.map((src,i)=><img key={i} alt={'上傳圖片 '+((page-1)*8+i+1)} src={src} className="max-w-full rounded-lg"/>)}</div>
      <div className="flex gap-4"><button className="min-h-11 disabled:opacity-40" disabled={page===1} onClick={()=>setPage(page-1)}>上一頁</button>
        <button className="min-h-11 disabled:opacity-40" disabled={!data?.more} onClick={()=>setPage(page+1)}>下一頁</button></div></>}
  </div>
}

interface QuestionStat {
  excludeFromInsights?: boolean;
  npsGroups?: { promoters: number; passives: number; detractors: number };
  priceSensitivity?: { count: number; lower?: number; upper?: number; optimal?: number; indifference?: number };
  metrics?: {label:string;mean:number;median:number;min:number;max:number}[];
  questionId: string;
  title: string;
  type: string;
  variant?: string;
  typeLabel?: string;
  descriptive?: Descriptive | null;
  totalAnswers: number;
  eligibleCount?: number;
  skippedCount?: number;
  blankCount?: number;
  invalidCount?: number;
  unknownCount?: number;
  npsScore?: number | null;
  optionCounts?: OptionCount[];
  multiple?: boolean;
  matrixRows?: Array<{ label: string; answered: number; cells: Array<{ label: string; count: number }> }>;
  averageRating?: number | null;
  ratingMin?: number;
  ratingMax?: number;
  ratingBuckets?: Array<{ value: number; count: number }>;
  sampleTexts?: (string | null)[];
  sentimentEligible?: boolean;
}
interface QualityDistribution {
  total: number;
  passed: number;
  suspicious: number;
  rejected: number;
  unaudited: number;
  avgScore: number | null;
}
const isolated = process.env.NEXT_PUBLIC_CLOSED_BETA === '1';
interface SurveyStats {
  surveyId: string;
  title: string;
  totalResponses: number;
  targetCount: number;
  rewardMode?: 'fixed' | 'lottery';
  lotteryPrize?: string | null;
  lotteryWinnerCount?: number | null;
  lotteryDrawMode?: 'when_full' | 'scheduled' | 'manual' | null;
  lotteryDrawAt?: string | null;
  lotteryDrawnAt?: string | null;
  questionStats: QuestionStat[];
  qualityDistribution?: QualityDistribution;
  pendingReview?: number;
  excluded?: number;
}

function useSurveyStats(id: string) {
  return useQuery<SurveyStats>({
    queryKey: ['surveys', id, 'stats'],
    // The background audit may finish after the creator first opens the dashboard.
    refetchInterval: ({ state }) =>
      state.data?.qualityDistribution?.unaudited && state.dataUpdateCount < 20 ? 5000 : false,
    queryFn: async () => {
      const { data } = await api.get(`/surveys/${id}/stats`);
      return data;
    },
    enabled: !!id,
  });
}

// ─── 趨勢圖（recharts AreaChart）──────────────────────────────────────────────

function TrendChart({ surveyId, stats, active }: { surveyId: string; stats: SurveyStats; active:boolean }) {
  const { data: trend = [], isLoading } = useSurveyTrend(surveyId);

  if (isLoading) {
    return <StatsPanelSkeleton minHeight={172} label="近 30 天填答趨勢" />;
  }

  return (
    <section className="rounded-lg border border-border p-5">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-4">
        近 30 天填答趨勢
      </h2>
      <TrendLineChart data={trend} />
      <PacePanel trend={trend} total={stats.totalResponses} target={stats.targetCount} items={stats.questionStats} active={active}/>
    </section>
  );
}

// ─── Respondents Panel（受訪者清單，匿名化 token）───────────────────────────

function RespondentsPanel({ surveyId, totalResponses }: { surveyId: string; totalResponses: number }) {
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const { data, isLoading, isError, refetch } = useRespondents(surveyId, page, pageSize);

  const totalPages = data ? Math.ceil(data.total / data.pageSize) : 0;

  const STATUS_LABELS: Record<string, string> = {
    submitted: '已提交',
    rewarded: '已獎勵',
    rejected: '已退件',
    pending_review: '待審核',
  };
  const STATUS_CLS: Record<string, string> = {
    submitted: 'bg-green-100 text-green-700',
    rewarded: 'bg-blue-100 text-blue-700',
    rejected: 'bg-red-100 text-red-700',
    pending_review: 'bg-yellow-100 text-yellow-700',
  };

  return (
    <section className="rounded-lg border border-border p-5">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-4">
        受訪者清單（匿名化） · 共 {data?.total ?? totalResponses} 人
      </h2>

      {isLoading && <PanelSkeletonContent rows={3} />}

      {isError && !isLoading && (
        <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          受訪者清單載入失敗。
          <button type="button" onClick={() => refetch()} className="ml-2 underline">重試</button>
        </div>
      )}

      {data && data.respondents.length === 0 && (
        <p className="text-sm text-muted-foreground">尚無受訪者資料</p>
      )}

      {data && data.respondents.length > 0 && (
        <>
          {/* Desktop table */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th className="pb-2 text-left font-medium">匿名代碼</th>
                  <th className="pb-2 text-left font-medium">狀態</th>
                  <th className="pb-2 text-left font-medium">提交時間</th>
                  <th className="pb-2 text-right font-medium">填答時長</th>
                  <th className="pb-2 text-right font-medium">品質分</th>
                </tr>
              </thead>
              <tbody>
                {data.respondents.map((r) => (
                  <tr key={r.anonymousToken + r.submittedAt} className="border-b border-border/50 last:border-0">
                    <td className="py-2 font-mono text-xs">{r.anonymousToken}</td>
                    <td className="py-2">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${STATUS_CLS[r.status] ?? 'bg-muted text-muted-foreground'}`}>
                        {STATUS_LABELS[r.status] ?? r.status}
                      </span>
                    </td>
                    <td className="py-2 text-muted-foreground text-xs">
                      {r.submittedAt ? formatDateTime(r.submittedAt) : '—'}
                    </td>
                    <td className="py-2 text-right text-muted-foreground text-xs">
                      {r.fillDurationSeconds != null ? `${Math.round(r.fillDurationSeconds)}s` : '—'}
                    </td>
                    <td className="py-2 text-right">
                      {r.qualityScore != null ? (
                        <span className={`font-semibold ${r.qualityScore >= 80 ? 'text-green-600' : r.qualityScore >= 50 ? 'text-amber-600' : 'text-red-600'}`}>
                          {r.qualityScore}
                        </span>
                      ) : (
                        <span className="text-muted-foreground text-xs">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile card list */}
          <div className="space-y-2 sm:hidden">
            {data.respondents.map((r) => (
              <div key={r.anonymousToken + r.submittedAt} className="rounded-lg border border-border/60 p-3 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs">{r.anonymousToken}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${STATUS_CLS[r.status] ?? 'bg-muted text-muted-foreground'}`}>
                    {STATUS_LABELS[r.status] ?? r.status}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{r.submittedAt ? formatDateTime(r.submittedAt) : '—'}</span>
                  <span>
                    {r.fillDurationSeconds != null ? `${Math.round(r.fillDurationSeconds)}s` : '—'}
                    {r.qualityScore != null && (
                      <span className={`ml-2 font-semibold ${r.qualityScore >= 80 ? 'text-green-600' : r.qualityScore >= 50 ? 'text-amber-600' : 'text-red-600'}`}>
                        Q:{r.qualityScore}
                      </span>
                    )}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="mt-4 flex items-center justify-between">
              <p className="text-xs text-muted-foreground">
                第 {data.page} / {totalPages} 頁
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1}
                  className="rounded-md border px-3 py-1 text-xs hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  上一頁
                </button>
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                  className="rounded-md border px-3 py-1 text-xs hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  下一頁
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

// ─── 主頁面 ──────────────────────────────────────────────────────────────────

const QUESTION_TYPE_LABELS: Record<string, string> = {
  ranking: '排序題 · 第一名次數', image_choice: '圖片選擇題', nps: 'NPS 淨推薦值', slider: '滑桿題', yes_no: '是／否',
  single_choice: '單選',
  multiple_choice: '多選',
  text: '問答',
  rating: '評分',
  numeric: '數字',
  number: '數字',
  dropdown: '下拉選單',
  matrix: '矩陣',
};

export default function SurveyStatsPage() {
  const { id } = useParams<{ id: string }>();
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchResults, setBatchResults] = useState<BatchAnalysisResult | undefined>();
  const { data: aiUsage } = useAiUsage(!isolated);
  const { data: pointsSummary } = usePointsSummary();
  const [linkCopied, setLinkCopied] = useState(false);
  const [showPauseConfirm, setShowPauseConfirm] = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const pauseSurvey = usePauseSurvey();
  const closeSurvey = useCloseSurvey();
  const republishSurvey = usePublishSurvey();
  const statusPending = pauseSurvey.isPending || closeSurvey.isPending || republishSurvey.isPending;
  const { data: survey, refetch: readSurvey, isError: statusError } = useSurvey(id);
  const queryClient = useQueryClient();
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [needsRecheck, setNeedsRecheck] = useState(false);
  const status = checkingStatus || statusError || needsRecheck ? undefined : survey?.status;
  const { showToast, toastNode } = useAppToast();

  const refreshStatus = async (uncertain = false) => {
    setCheckingStatus(true);
    try {
      const latest = await readSurvey();
      // An immediate read can race the original write. Offer a read, not a second submission.
      setNeedsRecheck(!latest.data?.status || (uncertain && latest.data.status === survey?.status));
      if (uncertain || latest.data?.status !== survey?.status) {
        void queryClient.invalidateQueries({ queryKey: ['surveys', 'mine'] });
        if (latest.data?.status === 'closed') void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      }
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleStatusError = (err: unknown, fallback: string) => {
    const code = (err as { response?: { status?: number } })?.response?.status;
    const uncertain = isMutationOutcomeUnknown(err) || code === 408 || (code ?? 0) >= 500;
    if (uncertain) showToast('未收到操作結果，請核對最新問卷狀態。', 'info');
    else showToast(extractApiError(err, fallback), 'error');
    // The API rejects an already changed status with 400, or a concurrent update with 409.
    if (uncertain || code === 400 || code === 409) {
      setShowPauseConfirm(false);
      setShowCloseConfirm(false);
      void refreshStatus(uncertain);
    }
  };

  const handlePause = async () => {
    try {
      await pauseSurvey.mutateAsync(id);
      setShowPauseConfirm(false);
      showToast('問卷已下架／暫停', 'success');
    } catch (err) {
      handleStatusError(err, '下架失敗，請稍後再試。');
    }
  };

  const handleClose = async () => {
    try {
      await closeSurvey.mutateAsync(id);
      setShowCloseConfirm(false);
      showToast('問卷已結案', 'success');
    } catch (err) {
      handleStatusError(err, '結案失敗，請稍後再試。');
    }
  };

  const handleRepublish = async () => {
    try {
      await republishSurvey.mutateAsync(id);
      showToast('問卷已重新上架', 'success');
    } catch (err) {
      handleStatusError(err, '重新上架失敗，請稍後再試。');
    }
  };

  const copyPublicLink = () => {
    navigator.clipboard?.writeText(`${window.location.origin}/s/${id}`).then(() => {
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 1500);
    }).catch(() => {});
  };
  const router = useRouter();
  const { data: stats, isLoading, isError, refetch, error: statsError } = useSurveyStats(id);

  const downloadBinary = (path: string, filename: string) => {
    const token = getToken() ?? '';
    const url = `${process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1'}${path}`;
    fetch(url, { headers: { Authorization: `Bearer ${token}` } })
      .then(async (res) => {
        if (!res.ok) {
          let msg = `匯出失敗（${res.status}）`;
          try {
            const body = await res.json();
            if (typeof body?.message === 'string' && body.message) msg = body.message;
          } catch { /* ignore non-json */ }
          throw new Error(msg);
        }
        return res.blob();
      })
      .then((blob) => {
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.setAttribute('download', filename);
        a.href = blobUrl;
        a.click();
        URL.revokeObjectURL(blobUrl);
        showToast('開始下載', 'success');
      })
      .catch((err: Error) => showToast(err.message || '匯出失敗，請稍後再試', 'error'));
  };

  const handleExportCsv = (cleanOnly = false) =>
    downloadBinary(
      `/surveys/${id}/export${cleanOnly ? '?clean=1' : ''}`,
      cleanOnly ? `survey_${id}_responses_clean.csv` : `survey_${id}_responses.csv`,
    );

  const handleExportPdf = () =>
    downloadBinary(`/surveys/${id}/export.pdf`, `survey_${id}_report.pdf`);

  const handleExportXlsx = (cleanOnly = false) =>
    downloadBinary(
      `/surveys/${id}/export.xlsx${cleanOnly ? '?clean=1' : ''}`,
      cleanOnly ? `survey_${id}_responses_clean.xlsx` : `survey_${id}_responses.xlsx`,
    );

  const handleExportStatsXlsx = (cleanOnly = false) =>
    downloadBinary(
      `/surveys/${id}/export.stats.xlsx${cleanOnly ? '?clean=1' : ''}`,
      cleanOnly ? `survey_${id}_jasp_spss_clean.xlsx` : `survey_${id}_jasp_spss.xlsx`,
    );

  const handleExportJson = () =>
    downloadBinary(`/surveys/${id}/export.responses.json`, `survey_${id}_responses.json`);

  if (isLoading) return <StatsPageSkeleton />;
  if (isError || !stats) {
    const status = (statsError as { response?: { status?: number } } | undefined)?.response?.status;
    const msg = status === 403
      ? '您沒有權限查看此問卷統計。'
      : status === 404
        ? '找不到此問卷或統計資料。'
        : extractApiError(statsError, '無法取得統計資料，請稍後再試。');
    return (
      <main className="mx-auto max-w-lg px-4 py-16 text-center">
        <p className="text-sm text-destructive">{msg}</p>
        <button
          type="button"
          onClick={() => refetch()}
          className="mt-3 rounded-md border border-destructive/40 px-4 py-1.5 text-sm font-medium text-destructive hover:bg-destructive/10"
        >
          重試
        </button>
        <div className="mt-4">
          <Link href="/dashboard" className="text-sm text-primary hover:underline">← 返回我的問卷</Link>
        </div>
        {toastNode}
      </main>
    );
  }

  const qualityScore = stats.qualityDistribution?.avgScore;
  const received = stats.qualityDistribution?.total ?? stats.totalResponses;
  return (
    <main className="mx-auto max-w-6xl space-y-6 pb-12">
      {toastNode}
      {/* Header */}
      <section className="qw-report relative overflow-hidden p-6 text-white md:p-8">
        <div className="pointer-events-none absolute -right-20 -top-28 h-72 w-72 rounded-full bg-white/10 blur-3xl" />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <button onClick={() => router.push('/dashboard')} className="inline-flex items-center gap-1.5 text-xs font-medium text-white hover:underline">
              <ArrowLeft className="h-3.5 w-3.5" />
              返回我的問卷
            </button>
            <p className="mt-6 text-xs font-bold uppercase tracking-[0.2em] text-cyan-100">Survey Analytics Workspace</p>
            <h1 className="mt-2 max-w-3xl text-3xl font-bold tracking-tight md:text-4xl">{stats.title}</h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-white">
              集中查看回收進度、樣本品質、量化圖表與分析摘要，將填答資料整理成可採取行動的結論。
            </p>
            {statusPending && !showPauseConfirm && !showCloseConfirm && (
              <p role="status" className="mt-3 text-sm text-white">正在更新問卷狀態，請稍候。</p>
            )}
            {checkingStatus ? (
              <p role="status" className="mt-3 text-sm">正在重新讀取問卷狀態…</p>
            ) : statusError || needsRecheck ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                <span role="alert">{statusError ? '無法確認最新問卷狀態。' : '操作可能仍在處理，請稍後再確認狀態。'}</span>
                <button type="button" onClick={() => void refreshStatus()} className="min-h-11 px-2 underline">重新讀取問卷狀態</button>
              </div>
            ) : status === 'closed' && (
              <p role="status" className="mt-3 text-sm">問卷已結案，已停止收答。</p>
            )}
            {status === 'paused' && (
              <div className="mt-3 inline-flex items-center gap-2 rounded-full bg-yellow-400/20 px-3 py-1 text-xs font-semibold text-yellow-200">
                <InlineIcon icon={Pause} /> 問卷已暫停，填答者目前無法作答
              </div>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                onClick={copyPublicLink}
                className="rounded-md border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20"
              >
                <Link2 aria-hidden="true" className="inline-block size-3.5 align-text-bottom" /> {linkCopied ? '已複製' : '複製公開連結'}
              </button>
              {status === 'published' && (
                <>
                  <a
                    href={`/s/${id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-md border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20"
                  >
                    開啟填答頁 <InlineIcon icon={ArrowUpRight} size={14} />
                  </a>
                  <Link
                    href={`/dashboard/surveys/${id}?edit=1`}
                    className="rounded-md border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20"
                    title="可修改標題、說明、圖片、樣式、感謝頁與受眾條件；題目與獎勵已鎖定"
                  >
                    <InlineIcon icon={PencilLine} /> 編輯問卷資訊
                  </Link>
                </>
              )}
              {status === 'paused' && (
                <button
                  type="button"
                  onClick={handleRepublish}
                  disabled={statusPending}
                  className="rounded-md border border-green-300/60 bg-green-400/20 px-3 py-1.5 text-xs font-medium text-green-100 hover:bg-green-400/30 disabled:opacity-60"
                >
                  {republishSurvey.isPending ? '上架中…' : '重新上架'}
                </button>
              )}
              {status === 'published' && (
                <button
                  type="button"
                  onClick={() => setShowPauseConfirm(true)}
                  disabled={statusPending}
                  className="rounded-md border border-yellow-300/60 bg-yellow-400/20 px-3 py-1.5 text-xs font-medium text-yellow-100 hover:bg-yellow-400/30 disabled:opacity-60"
                >
                  <InlineIcon icon={Pause} /> 下架/暫停
                </button>
              )}
              {(status === 'published' || status === 'paused') && (
                <button
                  type="button"
                  onClick={() => setShowCloseConfirm(true)}
                  disabled={statusPending}
                  className="rounded-md border border-red-300/60 bg-red-400/20 px-3 py-1.5 text-xs font-medium text-red-100 hover:bg-red-400/30 disabled:opacity-60"
                >
                  <LockKeyhole aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 結案
                </button>
              )}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:w-[520px]">
            <HeroMetric icon={Users} label="有效樣本" value={`${stats.totalResponses}`} suffix="份" />
            <HeroMetric icon={BarChart3} label="題目數" value={`${stats.questionStats.length}`} suffix="題" />
            <HeroMetric icon={ShieldCheck} label="平均品質" value={qualityScore == null ? '—' : `${qualityScore}`} suffix={qualityScore == null ? '' : '分'} />
            <HeroMetric icon={CheckCircle2} label="收到答卷" value={`${received}`} suffix="份" />
          </div>
        </div>
        {received > 0 && (
          <p className="relative mt-4 border-t border-white/30 pt-3 text-sm leading-relaxed text-white">
            {stats.pendingReview != null && stats.excluded != null && (
              <span className="mb-1 block font-semibold">待複核 {stats.pendingReview} 份 · 未通過 {stats.excluded} 份</span>
            )}
            逐題統計與答卷匯出只計有效樣本。平均品質涵蓋所有已有評分的答卷。
          </p>
        )}
      </section>

      {isolated && <LocalInsight id={id}/>}
      {isolated && <Lounge id={id}/>}
      {status && <Lifecycle id={id} status={status} />}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-3">
          <p className="text-sm font-bold text-slate-900">分析工具列</p>
          <p className="mt-0.5 text-xs text-slate-500">可匯出全部有效樣本，或只下載品質達 70 分的有效樣本。</p>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-4">
          {/* 原始資料 */}
          <div className="flex flex-col gap-1.5">
            <p className="text-xs font-semibold uppercase tracking-widest text-slate-600">原始資料</p>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => handleExportCsv(false)}
                className="flex flex-col items-start rounded-lg border border-border px-3 py-2 text-left text-xs font-medium hover:bg-muted"
                aria-label="下載 CSV：有效樣本，程式用"
              >
                <span className="inline-flex items-center gap-1.5"><Download className="h-3.5 w-3.5" /> CSV</span>
                <span className="mt-0.5 text-xs font-normal text-slate-600">有效樣本 · 程式用</span>
              </button>
              <button
                onClick={() => handleExportCsv(true)}
                className="flex flex-col items-start rounded-lg border border-[#126b8a]/40 bg-[#126b8a]/5 px-3 py-2 text-left text-xs font-medium text-[#126b8a] hover:bg-[#126b8a]/10"
                aria-label="下載乾淨 CSV：僅品質分數 70 分以上"
              >
                <span className="inline-flex items-center gap-1.5"><Funnel aria-hidden="true" className="h-3.5 w-3.5" /> 乾淨 CSV</span>
                <span className="mt-0.5 text-xs font-normal text-[#0f5d78]">僅品質 ≥ 70</span>
              </button>
              <button
                onClick={handleExportJson}
                className="flex flex-col items-start rounded-lg border border-border px-3 py-2 text-left text-xs font-medium hover:bg-muted"
                aria-label="下載 JSON：結構化格式，程式 / 資料分析用"
              >
                <span>{'{ } JSON'}</span>
                <span className="mt-0.5 text-xs font-normal text-slate-600">有效樣本 · 程式用</span>
              </button>
            </div>
          </div>

          {/* 給人看（原始文字 Excel） */}
          <div className="flex flex-col gap-1.5">
            <p className="text-xs font-semibold uppercase tracking-widest text-slate-600">給人看（原始文字）</p>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => handleExportXlsx(false)}
                className="flex flex-col items-start rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-left text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                aria-label="下載 Excel：有效樣本，含填答資料與摘要兩個工作表"
              >
                <span className="inline-flex items-center gap-1.5"><FileSpreadsheet className="h-3.5 w-3.5" /> Excel</span>
                <span className="mt-0.5 text-xs font-normal text-emerald-800">有效樣本 · 含摘要</span>
              </button>
              <button
                onClick={() => handleExportXlsx(true)}
                className="flex flex-col items-start rounded-lg border border-[#126b8a] bg-[#126b8a] px-3 py-2 text-left text-xs font-semibold text-white hover:bg-[#0f5d78]"
                aria-label="下載乾淨 Excel：僅品質分數 70 分以上的高品質樣本"
              >
                <span className="inline-flex items-center gap-1.5"><Funnel aria-hidden="true" className="h-3.5 w-3.5" /> 乾淨 Excel</span>
                <span className="mt-0.5 text-xs font-normal text-white">僅品質 ≥ 70</span>
              </button>
            </div>
          </div>

          {/* 統計軟體（數值編碼） */}
          <div className="flex flex-col gap-1.5">
            <p className="text-xs font-semibold uppercase tracking-widest text-slate-600">統計軟體（數值編碼）</p>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => handleExportStatsXlsx(false)}
                className="flex flex-col items-start rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-2 text-left text-xs font-medium text-indigo-800 hover:bg-indigo-100"
                aria-label="下載 JASP/SPSS 格式 Excel：數值編碼、Value Labels、多選題 0/1 拆欄，有效樣本"
              >
                <span className="inline-flex items-center gap-1.5"><FileSpreadsheet className="h-3.5 w-3.5" /> JASP / SPSS</span>
                <span className="mt-0.5 text-xs font-normal text-indigo-800">有效樣本 · 0/1 拆欄</span>
              </button>
              <button
                onClick={() => handleExportStatsXlsx(true)}
                className="flex flex-col items-start rounded-lg border border-indigo-500 bg-indigo-600 px-3 py-2 text-left text-xs font-semibold text-white hover:bg-indigo-700"
                aria-label="下載乾淨 JASP/SPSS 格式 Excel：僅品質分數 70 分以上，數值編碼、Value Labels、0/1 拆欄"
              >
                <span className="inline-flex items-center gap-1.5"><Funnel aria-hidden="true" className="h-3.5 w-3.5" /> 乾淨 JASP/SPSS</span>
                <span className="mt-0.5 text-xs font-normal text-white">僅品質 ≥ 70</span>
              </button>
            </div>
          </div>

          {/* 報表 */}
          <div className="flex flex-col gap-1.5">
            <p className="text-xs font-semibold uppercase tracking-widest text-slate-600">報表</p>
            <button
              onClick={handleExportPdf}
              className="flex flex-col items-start rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-left text-xs font-medium text-rose-800 hover:bg-rose-100"
              aria-label="下載 PDF 統計總覽報表，閱讀用"
            >
              <span>PDF 報表</span>
              <span className="mt-0.5 text-[10px] font-normal text-rose-600/80">統計總覽（閱讀用）</span>
            </button>
          </div>
        </div>
      </section>

      <nav className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2 text-xs font-semibold text-slate-600">
        <a href="#ai-insights" className="rounded-lg px-3 py-2 hover:bg-white hover:text-[#126b8a]">{isolated ? '回覆摘要' : 'AI 洞察簡報'}</a>
        <a href="#quality" className="rounded-lg px-3 py-2 hover:bg-white hover:text-[#126b8a]">樣本品質</a>
        <a href="#trend" className="rounded-lg px-3 py-2 hover:bg-white hover:text-[#126b8a]">回收趨勢</a>
        <a href="#advanced" className="rounded-lg px-3 py-2 hover:bg-white hover:text-[#126b8a]">進階統計</a>
        <a href="#questions" className="rounded-lg px-3 py-2 hover:bg-white hover:text-[#126b8a]">逐題圖表</a>
      </nav>

      {stats.rewardMode === 'lottery' && (
        <LotteryPanel surveyId={id} stats={stats} />
      )}

      {/* Quality Distribution（品質審核分布）*/}
      {stats.qualityDistribution && stats.qualityDistribution.total > 0 && (
        <div id="quality"><QualityDistributionPanel data={stats.qualityDistribution} /></div>
      )}

      {/* AI 洞察 */}
      <div id="ai-insights" className="space-y-3">
        <EvidenceBrief items={stats.questionStats} total={stats.totalResponses} />
        {!isolated && <>
        <AiInsightsPanel surveyId={id} surveyTitle={stats.title} totalResponses={stats.totalResponses} />
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setBatchOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#126b8a]/40 bg-[#126b8a]/5 px-4 py-2 text-xs font-semibold text-[#126b8a] hover:bg-[#126b8a]/10"
          >
            <InlineIcon icon={Zap} /> 批次統計分析
          </button>
        </div>
        {batchResults && (
          <BatchResultsSummary results={batchResults} />
        )}
        <BatchAnalysisModal
          surveyId={id}
          questionStats={stats.questionStats}
          aiRemaining={aiUsage?.remaining.analyzeResponses ?? 0}
          pointsBalance={pointsSummary?.balance ?? 0}
          open={batchOpen}
          onClose={(results) => {
            setBatchOpen(false);
            if (results) setBatchResults(results);
          }}
        />
        </>}
      </div>

      {/* 趨勢圖 */}
      <div id="trend"><TrendChart surveyId={id} stats={stats} active={status === 'published'} /></div>

      {survey && !survey.externalUrl && (
        <RecruitmentPanel key={id} id={id} items={stats.questionStats} total={stats.totalResponses}
          target={stats.targetCount} minutes={survey.estimatedMinutes}
          fixed={stats.rewardMode === 'fixed' && !survey.isBrandSurvey} />
      )}

      {/* 交叉分析 */}
      <div id="advanced" className="space-y-6">
        <ResearchGuide surveyId={id} data={stats.questionStats} total={stats.totalResponses}
          download={format=>downloadBinary(`/surveys/${id}/${format}`, `survey_${id}_${format}`)} />
        <div id="cross" className="scroll-mt-20"><CrossTabSection questionStats={stats.questionStats} surveyId={id} /></div>

        <div id="scale" className="scroll-mt-20"><ScaleReliabilityPanel surveyId={id} /></div>

        {/* NPS 淨推薦值 */}
        <div id="nps" className="scroll-mt-20"><NpsSection questionStats={stats.questionStats} surveyId={id} /></div>

        {/* 相關性分析 */}
        <div id="correlation" className="scroll-mt-20"><CorrelationSection questionStats={stats.questionStats} surveyId={id} /></div>

        {/* 差異性分析（t 檢定 / ANOVA） */}
        <div id="difference" className="scroll-mt-20"><GroupComparisonSection questionStats={stats.questionStats} surveyId={id} /></div>

        {/* 迴歸分析 */}
        <div id="regression" className="scroll-mt-20"><RegressionSection questionStats={stats.questionStats} surveyId={id} /></div>

        {/* 分群分析 */}
        <SegmentationSection surveyId={id} questionStats={stats.questionStats} />

        {/* AI 品質建議（純建議，不影響上架） */}
        <AiQualityAdviceSection surveyId={id} />
      </div>

      {/* 受訪者清單（匿名化 token） */}
      <RespondentsPanel surveyId={id} totalResponses={stats.totalResponses} />

      {/* 題目統計 */}
      <div id="questions" className="space-y-4">
      <div>
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#126b8a]">逐題量化圖表</p>
        <h2 className="mt-1 text-xl font-bold text-slate-900">每一題的回答分布</h2>
      </div>
      {stats.questionStats.length === 0 && (
        <div className="rounded-lg border-2 border-dashed border-border p-8 text-center">
          <p className="text-sm text-muted-foreground">尚無題目可統計。請先在問卷中加入題目並收集填答。</p>
        </div>
      )}
      {stats.questionStats.length>0 && <p className="text-sm leading-6 text-slate-600">
        共 {stats.totalResponses} 份有效答卷，只計入已提交或已領獎的答卷。待複核及退件只列入品質分布。作答率以適用該題的答卷為分母，排除跳題及無法判定是否顯示的答卷。選項比例與平均只計有效回答。
        {stats.totalResponses < 30 && <span className="block font-medium text-amber-900">有效樣本少於 30 份，結果僅供探索，請勿推論至全體。</span>}
      </p>}
      {stats.questionStats.map((q, i) => (
        <section key={q.questionId} className="min-w-0 rounded-lg border border-border p-4 space-y-3 sm:p-5">
          <div>
            <p className="text-xs text-muted-foreground">Q{i + 1} · {q.typeLabel ?? QUESTION_TYPE_LABELS[q.variant ?? ''] ?? QUESTION_TYPE_LABELS[q.type] ?? q.type}</p>
            <p className="font-medium mt-0.5 break-words">{q.title}</p>
            <p className="text-xs text-muted-foreground mt-1">{q.totalAnswers} 人回答 · {q.blankCount ?? Math.max(0,stats.totalResponses-q.totalAnswers)} 份未作答 · 作答率 {percentage(q.totalAnswers,q.eligibleCount ?? stats.totalResponses)}</p>
            {q.eligibleCount != null && (
              <p className="mt-1 text-xs leading-5 text-slate-600">
                適用 {q.eligibleCount} 份 · 跳題 {q.skippedCount} 份 · 無效回答 {q.invalidCount} 份
                {!!q.unknownCount && <> · 無法判定是否顯示 {q.unknownCount} 份</>}
                {q.npsScore != null && <strong> · NPS {q.npsScore}</strong>}
              </p>
            )}
          </div>

          {q.totalAnswers === 0 && (
            <p className="text-sm italic text-muted-foreground">尚無回答資料</p>
          )}

          {q.npsGroups && q.totalAnswers > 0 && (
            <p className="text-sm tabular-nums">推薦者 {q.npsGroups.promoters} 人 · 被動者 {q.npsGroups.passives} 人 · 貶損者 {q.npsGroups.detractors} 人</p>
          )}
          {q.priceSensitivity && <PriceSummary data={q.priceSensitivity} answered={q.totalAnswers} />}
          {q.descriptive && <NumberSummary summary={q.descriptive} />}
          {q.variant==='attachment' && q.totalAnswers>0 && <UploadedImages surveyId={id} questionId={q.questionId}/>}
          {!!q.metrics?.length && <div className="space-y-3 text-sm">
            <p className="text-muted-foreground">{q.variant==='price'?'各價格門檻分開統計，中位數不代表最佳售價。':'每個項目均納入分配為零的回答。'}</p>
            {q.metrics.map((m,i)=><div key={i} className="grid gap-1 rounded-lg border p-3">
              <strong>{m.label}</strong>
              <span className="tabular-nums">平均 {m.mean.toFixed(2)} · 中位數 {m.median} · 範圍 {m.min} 至 {m.max}</span>
            </div>)}
          </div>}
          {q.optionCounts && q.optionCounts.length > 0 && (
            <ChoiceSummary data={q.optionCounts} answered={q.totalAnswers} multiple={q.type==='multiple_choice' && q.variant!=='ranking'} />
          )}

          {q.matrixRows && q.matrixRows.length > 0 && (
            <div className="min-w-0 space-y-3">
              <p className="text-xs text-slate-600">
                {q.multiple ? '複選矩陣，每列可選多項，合計可能超過 100%。' : '單選矩陣。'}比例以該列實際回答人數計算。
              </p>
              {q.matrixRows.map((row, idx) => (
                <div className="space-y-1.5 rounded-lg bg-slate-50 p-3" key={idx}>
                  <h4 className="break-words text-sm font-semibold">{row.label} · {row.answered} 人</h4>
                  {row.cells.map((cell, j) => {
                    const percent = row.answered ? cell.count * 100 / row.answered : 0;
                    return <div key={j} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-3 text-xs">
                      <span className="break-words">{cell.label}</span>
                      <span aria-hidden className="h-2 overflow-hidden rounded-full bg-slate-200"><span className="block h-full rounded-full bg-[#126b8a]" style={{ width: (percent ?? 0) + '%' }} /></span>
                      <span className="tabular-nums">{cell.count} 人 · {percentage(cell.count,row.answered)}</span>
                    </div>;
                  })}
                </div>
              ))}
            </div>
          )}

          {/* 評分 */}
          {!q.descriptive && q.averageRating !== undefined && q.totalAnswers > 0 && (
            <div className="flex items-baseline gap-2">
              <p className="text-3xl font-bold">
                {q.averageRating != null ? q.averageRating.toFixed(1) : '—'}
              </p>
              <span className="text-sm text-muted-foreground">平均分（滿 {q.ratingMax ?? 5} 分）</span>
            </div>
          )}
          {q.ratingBuckets && q.ratingBuckets.length > 0 && q.totalAnswers > 0 && (
            <RatingDistribution buckets={q.ratingBuckets} />
          )}

          {/* 文字／開放式回答（API 對非選擇／評分題回傳 sampleTexts） */}
          {q.sampleTexts && q.sampleTexts.length > 0 && (
            <>
              <ul className="space-y-1.5 max-h-48 overflow-y-auto">
                {q.sampleTexts.map((sample, j) => (
                  <li key={j} className="text-sm text-muted-foreground border-l-2 border-muted pl-3">
                    {sample}
                  </li>
                ))}
              </ul>
              {(q.sentimentEligible ?? (q.type === 'text' && (!q.typeLabel || ['簡答','長答'].includes(q.typeLabel)))) && (
                <SentimentPanel surveyId={id} questionId={q.questionId} />
              )}
            </>
          )}
        </section>
      ))}
      </div>

      {/* 下架/暫停確認 modal */}
      {showPauseConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => { if (!statusPending) setShowPauseConfirm(false); }}
        >
          <div
            className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-semibold text-foreground">確認下架/暫停問卷</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              暫停後填答者<strong>無法作答</strong>，問卷從任務列表移除。已鎖定的問幣將保留，截止前且尚未收滿才能重新上架。
              {survey?.deadlineTier === 'critical' && survey.rewardPoints > 0 && '超急方案暫停後只退未用預算，重新上架也不會恢復全額退款保障。'}
            </p>
            {statusPending && (
              <p role="status" className="mt-3 text-sm text-foreground">請求已送出，隱藏視窗後仍會繼續處理。</p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPauseConfirm(false)}
                className="rounded-md border border-input px-4 py-2 text-sm text-muted-foreground hover:bg-muted"
              >
                {statusPending ? '隱藏進度' : '取消'}
              </button>
              <button
                type="button"
                onClick={handlePause}
                disabled={pauseSurvey.isPending}
                className="rounded-md bg-yellow-500 px-4 py-2 text-sm font-medium text-white hover:bg-yellow-600 disabled:opacity-60"
              >
                {pauseSurvey.isPending ? '處理中…' : '確認下架'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 結案確認 modal */}
      {showCloseConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => { if (!statusPending) setShowCloseConfirm(false); }}
        >
          <div
            className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-semibold text-foreground">確認結案</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              結案後<strong>永久無法再收答</strong>，問卷將進入統計分析模式。待審核的獎勵會先保留，未用問幣核對後才會退回錢包。
              {survey?.deadlineTier === 'critical' && survey.rewardPoints > 0 && '超急方案提前結案只退未用預算。'}
            </p>
            <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
              <CircleAlert aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 此操作<strong>不可撤銷</strong>，結案後無法重新上架。
            </div>
            {statusPending && (
              <p role="status" className="mt-3 text-sm text-foreground">請求已送出，隱藏視窗後仍會繼續處理。</p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCloseConfirm(false)}
                className="rounded-md border border-input px-4 py-2 text-sm text-muted-foreground hover:bg-muted"
              >
                {statusPending ? '隱藏進度' : '取消'}
              </button>
              <button
                type="button"
                onClick={handleClose}
                disabled={closeSurvey.isPending}
                className="rounded-md bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground hover:bg-destructive/90 disabled:opacity-60"
              >
                {closeSurvey.isPending ? '結案中…' : '確認結案'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function LotteryPanel({ surveyId, stats }: { surveyId: string; stats: SurveyStats }) {
  const [fulfillmentNote, setFulfillmentNote] = useState('');
  const [winnerNotes, setWinnerNotes] = useState<Record<string, string>>({});
  const { data } = useSurveyLottery(surveyId);
  const draw = useDrawSurveyLottery(surveyId);
  const fulfill = useFulfillSurveyLottery(surveyId);
  const fulfillWinner = useFulfillSurveyLotteryWinner(surveyId);
  const drawnAt = data?.drawnAt ?? stats.lotteryDrawnAt;
  const canDraw = stats.lotteryDrawMode === 'manual' && stats.totalResponses >= stats.targetCount && !drawnAt;
  const drawModeLabel = stats.lotteryDrawMode === 'scheduled'
    ? `指定日期：${stats.lotteryDrawAt ? formatDateTime(stats.lotteryDrawAt) : '尚未設定'}`
    : stats.lotteryDrawMode === 'manual'
      ? '收滿後由建立者手動開獎'
      : '收滿後自動開獎';
  if(data?.pool) return <section className="space-y-3 rounded-2xl border border-teal-200 bg-teal-50 p-5 text-teal-950">
    <h2 className="text-lg font-bold">託管獎池 · {data.pool.total.toLocaleString()} 問幣</h2>
    <p className="text-sm">{stats.lotteryWinnerCount} 個名額，每名 {stats.lotteryPrize} · {drawModeLabel}</p>
    <p className="text-sm">{data.pool.settledAt
      ? `已開獎，${data.participantCount} 位有效參與者。發出 ${data.pool.paid} 問幣，退回 ${data.pool.refunded} 問幣。`
      : `已預留全額，目前收集 ${stats.totalResponses} / ${stats.targetCount} 份。複核後自動開獎。`}</p>
    <a className="inline-block py-2 text-sm font-semibold underline" href={'/lottery/'+surveyId}>查看開獎承諾與驗證紀錄</a>
  </section>;
  const pendingFulfillment = data?.winners.some((winner) => winner.fulfillmentStatus === 'pending') ?? false;
  const verifiedCount = data?.winners.filter((winner) => winner.fulfillmentStatus === 'verified').length ?? 0;

  return (
    <section className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50 to-orange-50 p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-amber-700">Lottery Reward</p>
          <h2 className="mt-1 text-xl font-bold text-slate-900">抽獎回饋：{stats.lotteryPrize}</h2>
          <p className="mt-1 text-sm text-slate-600">
            {stats.lotteryWinnerCount} 個中獎名額 · {drawModeLabel}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            {drawnAt
              ? `已於 ${formatDateTime(drawnAt)} 完成開獎。結果通知已送達 ${data?.notifiedParticipantCount ?? 0} / ${data?.participantCount ?? stats.totalResponses} 位有效填答者。`
              : `目前收集 ${stats.totalResponses} / ${stats.targetCount} 份，開獎後系統會通知所有有效填答者結果。`}
          </p>
          {drawnAt && (
            <p className="mt-2 text-xs font-medium text-amber-800">
              建立者有義務完成獎品交付。平台保留通知與核驗紀錄，履約期限：
              {data?.fulfillmentDueAt ? formatDateTime(data.fulfillmentDueAt) : '開獎後七日內'}。
              義務通知：{data?.creatorObligationNotifiedAt ? '已送達' : '等待系統補送'}。
            </p>
          )}
          {data?.drawSeed && data.eligibleDigest && (
            <div className="mt-3 rounded-lg border border-amber-200 bg-white/70 p-3 text-[11px] text-slate-600">
              <p className="font-semibold text-amber-800">
                可重播抽獎稽核證明 · {data.drawAuditVerified ? '核對通過' : '核對異常'}
              </p>
              <p className="mt-1 break-all font-mono">候選摘要：{data.eligibleDigest}</p>
              <p className="mt-1 break-all font-mono">抽獎種子：{data.drawSeed}</p>
            </div>
          )}
        </div>
        {stats.lotteryDrawMode === 'manual' && !drawnAt && (
          <button
            type="button"
            disabled={!canDraw || draw.isPending}
            onClick={() => draw.mutate()}
            className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {draw.isPending ? '開獎中…' : canDraw ? '立即開獎並通知' : '收滿後可開獎'}
          </button>
        )}
      </div>
      {drawnAt && data && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-white/70 p-4">
          <p className="text-sm font-semibold text-slate-900">中獎履約進度</p>
          <p className="mt-1 text-xs text-slate-600">
            共 {data.actualWinnerCount} 位中獎者，平台已核驗 {verifiedCount} 位。
          </p>
          {pendingFulfillment && (
            <div className="mt-3 space-y-2">
              <p className="text-xs text-slate-600">
                官方送達通道是平台站內通知。電子券可在逐筆說明填入各自兌換碼；實體獎品請填寫領取、寄送或客服聯絡流程，平台會保存這段履約證據。
              </p>
              <textarea
                aria-label="所有待履約中獎者的兌獎通知"
                value={fulfillmentNote}
                onChange={(event) => setFulfillmentNote(event.target.value)}
                placeholder="可選：套用給所有待履約中獎者。例如：請於七日內依通知內容回覆領取資訊，客服將協助安排餐券寄送。"
                className="min-h-20 w-full rounded-lg border border-amber-200 bg-white px-3 py-2 text-sm"
              />
              <button
                type="button"
                disabled={fulfillmentNote.trim().length < 5 || fulfill.isPending}
                onClick={() => fulfill.mutate(fulfillmentNote, { onSuccess: () => setFulfillmentNote('') })}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {fulfill.isPending ? '送出中…' : '套用並通知所有待履約者'}
              </button>
            </div>
          )}
          {!pendingFulfillment && (
            <p className="mt-3 text-xs text-emerald-700">
              已送出兌獎說明，通知已送達 {data.winners.filter((winner) => winner.fulfillmentNotifiedAt).length} / {data.actualWinnerCount} 位中獎者，等待平台逐筆核驗。
            </p>
          )}
          <div className="mt-4 space-y-2">
            {data.winners.map((winner, index) => (
              <div key={winner.id} className="rounded-lg border border-amber-100 bg-white p-3 text-xs text-slate-700">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-slate-900">匿名中獎者 #{index + 1}</p>
                  <span className={`rounded-full px-2 py-0.5 font-semibold ${
                    winner.platformVerifiedAt
                      ? 'bg-emerald-100 text-emerald-800'
                      : winner.recipientStatus === 'issue_reported'
                        ? 'bg-red-100 text-red-700'
                        : winner.recipientStatus === 'received'
                          ? 'bg-sky-100 text-sky-800'
                          : 'bg-amber-100 text-amber-800'
                  }`}>
                    {winner.platformVerifiedAt
                      ? '平台已核驗'
                      : winner.recipientStatus === 'issue_reported'
                        ? '中獎者已回報問題'
                        : winner.recipientStatus === 'received'
                          ? '中獎者已確認收到'
                          : winner.fulfillmentStatus === 'pending'
                            ? '等待送出兌獎說明'
                            : '等待中獎者確認'}
                  </span>
                </div>
                {winner.recipientIssueNote && (
                  <p className="mt-2 whitespace-pre-wrap rounded-md bg-red-50 p-2 font-semibold text-red-700">
                    中獎者回報：{winner.recipientIssueNote}
                  </p>
                )}
                {(!!winner.platformInterventionHistory?.length || !!winner.platformInterventionNote) && (
                  <div className="mt-2 rounded-md bg-sky-50 p-2 text-sky-800">
                    <p className="font-semibold">平台介入歷程</p>
                    {(winner.platformInterventionHistory?.length
                      ? winner.platformInterventionHistory
                      : [{
                          intervenedAt: winner.platformIntervenedAt ?? '',
                          adminId: '',
                          reason: 'winner_issue' as const,
                          note: winner.platformInterventionNote ?? '',
                        }]
                    ).map((entry, entryIndex) => (
                      <p key={`${entry.intervenedAt}-${entryIndex}`} className="mt-1 whitespace-pre-wrap">
                        {entry.note}
                        <span className="ml-1 text-sky-600">
                          · {entry.reason === 'fulfillment_overdue' ? '逾期主動介入' : '問題回報介入'}
                          {entry.intervenedAt ? ` · ${formatDateTime(entry.intervenedAt)}` : ''}
                        </span>
                      </p>
                    ))}
                  </div>
                )}
                {winner.fulfillmentStatus === 'pending' && (
                  <div className="mt-3 space-y-2 rounded-md bg-amber-50 p-2">
                    <p className="font-semibold text-amber-900">逐筆兌獎通知</p>
                    <textarea
                      aria-label={`第 ${index + 1} 位中獎者的兌獎通知`}
                      value={winnerNotes[winner.id] ?? ''}
                      onChange={(event) => setWinnerNotes((notes) => ({ ...notes, [winner.id]: event.target.value }))}
                      placeholder="例如：電子餐券序號 ABCD-1234，請於 2026/07/31 前至饗食天堂門市兌換。"
                      className="min-h-20 w-full rounded-lg border border-amber-200 bg-white px-3 py-2 text-sm"
                    />
                    <button
                      type="button"
                      disabled={(winnerNotes[winner.id]?.trim().length ?? 0) < 5 || fulfillWinner.isPending}
                      onClick={() => fulfillWinner.mutate({
                        resultId: winner.id,
                        note: winnerNotes[winner.id] ?? '',
                      }, {
                        onSuccess: () => setWinnerNotes((notes) => ({ ...notes, [winner.id]: '' })),
                      })}
                      className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {fulfillWinner.isPending ? '送出中…' : '通知這位中獎者'}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      {draw.isError && <p className="mt-3 text-xs text-red-600">開獎失敗，請稍後再試。</p>}
      {fulfill.isError && <p className="mt-3 text-xs text-red-600">兌獎說明送出失敗，請稍後再試。</p>}
      {fulfillWinner.isError && <p className="mt-3 text-xs text-red-600">逐筆兌獎通知送出失敗，請稍後再試。</p>}
    </section>
  );
}

function ScaleReliabilityPanel({ surveyId }: { surveyId: string }) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [reverseIds, setReverseIds] = useState<string[]>([]);
  const [selectionInitialized, setSelectionInitialized] = useState(false);
  const [showAlpha, setShowAlpha] = useState(true);
  const [showOmega, setShowOmega] = useState(true);
  const [showAlphaIfDeleted, setShowAlphaIfDeleted] = useState(true);

  const debouncedSelectedIds = useDebouncedValue(selectedIds, 500);
  const debouncedReverseIds = useDebouncedValue(reverseIds, 500);

  const { data: allData, isLoading } = useScaleReliability(surveyId);
  const saveSettings = useSaveScaleSettings(surveyId);
  const availableItems = allData?.availableItems ?? [];

  const canCalculate = debouncedSelectedIds.length >= 2;
  const { data: liveData, isFetching } = useScaleReliability(
    surveyId,
    debouncedSelectedIds,
    debouncedReverseIds,
    canCalculate,
  );
  const updating = isFetching || selectedIds !== debouncedSelectedIds || reverseIds !== debouncedReverseIds;
  const displayData = canCalculate && !updating ? liveData : undefined;

  useEffect(() => {
    if (!allData || selectionInitialized) return;
    setSelectedIds(allData.availableItems.filter((item) => item.selectedForScale).map((item) => item.questionId));
    setReverseIds(allData.availableItems.filter((item) => item.reverseScored).map((item) => item.questionId));
    setSelectionInitialized(true);
  }, [allData, selectionInitialized]);

  if (isLoading) return <StatsPanelSkeleton minHeight={200} label="量表信度統計" />;
  if (!allData || availableItems.length < 2) {
    return (
      <EmptyCapabilityCard
        title="量表信度統計"
        description="需要一個多題量表題組（至少 2 題評分題）才能計算 Cronbach's α 與 McDonald's ω。"
      />
    );
  }

  const poolItems = availableItems;
  const isSelected = (id: string) => selectedIds.includes(id);
  const isReversed = (id: string) => reverseIds.includes(id);

  const toggleItem = (id: string) => {
    if (isSelected(id)) {
      setSelectedIds((ids) => ids.filter((i) => i !== id));
      setReverseIds((ids) => ids.filter((i) => i !== id));
    } else {
      setSelectedIds((ids) => [...ids, id]);
    }
  };

  const toggleReverse = (id: string, checked: boolean) => {
    setReverseIds((ids) => (checked ? [...ids, id] : ids.filter((i) => i !== id)));
  };

  return (
    <section className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-5">
      <p className="text-xs font-bold uppercase tracking-[0.16em] text-indigo-700">量表信度統計</p>
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">

        {/* ── 左柱：變數池 ── */}
        <div className="rounded-xl border border-indigo-100 bg-white p-3">
          <p className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400">變數池</p>
          <div className="space-y-1.5">
            {poolItems.map((item) => (
              <div
                key={item.questionId}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-2"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 text-sm text-slate-400" title="評分量表題"><BarChart3 aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /></span>
                  <span className="truncate text-xs text-slate-700">{item.title}</span>
                </div>
                <button
                  type="button"
                  onClick={() => toggleItem(item.questionId)}
                  className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    isSelected(item.questionId)
                      ? 'bg-indigo-100 text-indigo-700 hover:bg-indigo-200'
                      : 'bg-slate-200 text-slate-600 hover:bg-indigo-50 hover:text-indigo-600'
                  }`}
                >
                  {isSelected(item.questionId) ? '已選' : '加入'}
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* ── 中柱：分析設定 ── */}
        <div className="flex flex-col rounded-xl border border-indigo-100 bg-white p-3">
          <p className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400">分析設定</p>

          {/* 已選變數 */}
          <p className="mb-1.5 text-[11px] font-medium text-slate-500">已選變數</p>
          {selectedIds.length === 0 ? (
            <p className="mb-3 text-xs text-slate-400">從左側點選「加入」以新增變數</p>
          ) : (
            <div className="mb-3 space-y-1.5">
              {selectedIds.map((id) => {
                const item = availableItems.find((it) => it.questionId === id);
                if (!item) return null;
                return (
                  <div key={id} className="rounded-lg border border-indigo-100 bg-indigo-50/40 px-2.5 py-2">
                    <div className="flex items-center justify-between gap-1">
                      <span className="min-w-0 truncate text-xs text-slate-700">{item.title}</span>
                      <button
                        type="button"
                        aria-label={`移除 ${item.title}`}
                        onClick={() => toggleItem(id)}
                        className="shrink-0 rounded p-0.5 text-slate-400 hover:text-red-500"
                      >
                        <InlineIcon icon={X} size={15} />
                      </button>
                    </div>
                    <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-500">
                      <input
                        type="checkbox"
                        aria-label={`反向題 ${item.title}`}
                        checked={isReversed(id)}
                        onChange={(e) => toggleReverse(id, e.target.checked)}
                      />
                      反向題
                    </label>
                  </div>
                );
              })}
            </div>
          )}

          {/* 顯示指標 */}
          <div className="border-t border-indigo-100 pt-3">
            <p className="mb-1.5 text-[11px] font-medium text-slate-500">顯示指標</p>
            <div className="space-y-1.5 text-xs text-slate-700">
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" aria-label="Cronbach's α" checked={showAlpha} onChange={(e) => setShowAlpha(e.target.checked)} />
                Cronbach&apos;s α
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" aria-label="McDonald's ω" checked={showOmega} onChange={(e) => setShowOmega(e.target.checked)} />
                McDonald&apos;s ω
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" aria-label="刪題後信度" checked={showAlphaIfDeleted} onChange={(e) => setShowAlphaIfDeleted(e.target.checked)} />
                刪題後信度
              </label>
            </div>
          </div>

          {/* 儲存設定 */}
          <div className="mt-auto border-t border-indigo-100 pt-3">
            <button
              type="button"
              disabled={selectedIds.length < 2 || saveSettings.isPending}
              onClick={() => saveSettings.mutate({ questionIds: selectedIds, reverseQuestionIds: reverseIds })}
              className="w-full rounded-lg bg-indigo-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
            >
              {saveSettings.isPending ? '儲存中…' : '儲存量表設定'}
            </button>
            {saveSettings.isSuccess && <p className="mt-1.5 text-[11px] text-emerald-700">量表設定已保存。</p>}
            {saveSettings.isError && <p className="mt-1.5 text-[11px] text-red-700">儲存失敗，請稍後再試。</p>}
          </div>
        </div>

        {/* ── 右柱：動態報表 ── */}
        <div className="rounded-xl border border-indigo-100 bg-white p-3">
          <p className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400">動態報表</p>

          {selectedIds.length < 2 ? (
            <div className="flex h-28 items-center justify-center">
              <p className="text-center text-xs text-slate-400">請選擇至少兩個變數</p>
            </div>
          ) : updating ? (
            <div className="animate-pulse space-y-3">
              <div className="h-10 rounded-lg bg-slate-200" />
              <div className="h-10 rounded-lg bg-slate-200" />
              <div className="h-24 rounded-lg bg-slate-200" />
            </div>
          ) : displayData ? (
            <div className="space-y-4">
              {displayData.construct && <div className="rounded-lg bg-[#edf3ef] p-3 text-sm text-[#254b41]">
                <p className="font-semibold">構面平均 {displayData.construct.mean.toFixed(2)} / 100</p>
                <p>95% 信賴區間 {displayData.construct.ci95?.map(v=>v.toFixed(2)).join(' – ') ?? '無法估算'}</p>
                <p className="mt-1 text-xs leading-5">僅納入所選題目皆有作答者，依反向設定換算各題至 0–100 分後等權平均。</p>
              </div>}
              <FactorPanel data={displayData} />
              {/* α / ω metrics */}
              <div className="flex flex-wrap gap-4">
                {showAlpha && (
                  <div>
                    <p className="text-[11px] text-slate-500">Cronbach&apos;s α</p>
                    <p className="text-2xl font-bold text-slate-900">{displayData.cronbachAlpha ?? '—'}</p>
                  </div>
                )}
                {showOmega && (
                  <div>
                    <p className="text-[11px] text-slate-500">McDonald&apos;s ω</p>
                    <p className="text-2xl font-bold text-slate-900">{displayData.mcdonaldsOmega ?? '—'}</p>
                  </div>
                )}
              </div>

              {/* Interpretation */}
              <p className="text-xs text-slate-600">{displayData.interpretation}</p>
              <p className="text-[11px] text-slate-400">
                {displayData.completeResponseCount} 份完整樣本
                {displayData.excludedIncompleteResponseCount > 0 && (
                  <span className="text-amber-600">・已排除 {displayData.excludedIncompleteResponseCount} 份不完整</span>
                )}
              </p>

              {/* 刪題後信度 */}
              {showAlphaIfDeleted && displayData.items.length > 0 && (
                <div>
                  <p className="mb-1.5 text-[11px] font-medium text-slate-500">刪題後信度</p>
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr className="border-b border-slate-100">
                        <th className="py-1 text-left font-medium text-slate-400">題目</th>
                        <th className="py-1 text-right font-medium text-slate-400">α（刪除後）</th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayData.items.map((item) => (
                        <tr key={item.questionId} className="border-b border-slate-50">
                          <td className="py-1 pr-2 text-slate-700">{item.title}</td>
                          <td className="py-1 text-right font-mono text-slate-900">
                            {item.alphaIfDeleted ?? '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>

      {displayData?.normalizedToCommonScale && (
        <p className="mt-3 text-[11px] text-slate-500">
          信度指標均先將各題標準化至共同 0-1 尺度，避免混合量尺扭曲結果；逐題平均保留原量尺，反向題已換算。
        </p>
      )}
    </section>
  );
}

function HeroMetric({
  icon: Icon,
  label,
  value,
  suffix,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  suffix: string;
}) {
  return (
    <div className="rounded-2xl border border-white/15 bg-white/10 p-3 backdrop-blur-sm">
      <Icon className="h-4 w-4 text-cyan-100" />
      <p className="mt-3 text-xs font-semibold tracking-wide text-white">{label}</p>
      <p className="mt-1 text-2xl font-bold">
        {value}
        {suffix && <span className="ml-1 text-xs font-medium text-white">{suffix}</span>}
      </p>
    </div>
  );
}

// ─── Sentiment Panel ─────────────────────────────────────────────────────────

function SentimentPanel({ surveyId, questionId }: { surveyId: string; questionId: string }) {
  const [enabled, setEnabled] = useState(false);
  const { data, isLoading, isFetching, error } = useQuestionSentiment(surveyId, questionId, enabled);

  if (!enabled) {
    return (
      <button
        onClick={() => setEnabled(true)}
        className="mt-3 inline-flex items-center gap-1 rounded-md border border-[#126b8a]/30 bg-[#126b8a]/5 px-3 py-1.5 text-xs font-medium text-[#126b8a] hover:bg-[#126b8a]/10"
      >
        <MessageSquareText aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> AI 情緒分類
      </button>
    );
  }

  return (
    <div className="mt-3 qw-analysis-note p-4">
      {(isLoading || isFetching) && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#126b8a]">
            <MessageSquareText aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 情緒分析中…
          </p>
          <div className="h-2 animate-pulse rounded bg-slate-200" />
        </div>
      )}
      {error && <p className="text-xs text-red-600">AI 服務暫時無法使用</p>}
      {data && !isLoading && !isFetching && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#126b8a]">
              <MessageSquareText aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 情緒分析（{data.sampleSize} 則回答）
            </p>
          </div>

          {/* Sentiment bar */}
          <SentimentBar pos={data.positive} neu={data.neutral} neg={data.negative} />

          {/* Themes */}
          {data.themes.length > 0 && (
            <div className="space-y-2">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">主題</p>
              <ul className="space-y-1.5">
                {data.themes.map((t, i) => (
                  <li key={i} className="rounded bg-white p-2 border border-[#126b8a]/15">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-slate-800">{t.label}</span>
                      <FreqBadge freq={t.frequency} />
                    </div>
                    {t.examples.length > 0 && (
                      <ul className="mt-1 space-y-0.5">
                        {t.examples.map((ex, j) => (
                          <li key={j} className="text-xs text-slate-500 italic">
                            「{ex}」
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SentimentBar({ pos, neu, neg }: { pos: number; neu: number; neg: number }) {
  const total = pos + neu + neg || 1;
  const posPct = (pos / total) * 100;
  const neuPct = (neu / total) * 100;
  const negPct = (neg / total) * 100;
  return (
    <div>
      <div className="flex h-4 w-full overflow-hidden rounded-full border border-slate-200">
        {posPct > 0 && <div className="bg-green-400" style={{ width: `${posPct}%` }} title={`正向 ${pos}`} />}
        {neuPct > 0 && <div className="bg-slate-300" style={{ width: `${neuPct}%` }} title={`中性 ${neu}`} />}
        {negPct > 0 && <div className="bg-red-400" style={{ width: `${negPct}%` }} title={`負向 ${neg}`} />}
      </div>
      <div className="mt-1.5 flex justify-between text-xs">
        <span className="text-green-700">正向 {pos}</span>
        <span className="text-slate-600">中性 {neu}</span>
        <span className="text-red-700">負向 {neg}</span>
      </div>
    </div>
  );
}

function FreqBadge({ freq }: { freq: 'high' | 'medium' | 'low' }) {
  const cfg = {
    high: { label: '高頻', cls: 'bg-[#126b8a] text-white' },
    medium: { label: '中頻', cls: 'bg-amber-400 text-amber-900' },
    low: { label: '低頻', cls: 'bg-slate-200 text-slate-700' },
  }[freq];
  return (
    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${cfg.cls}`}>
      {cfg.label}
    </span>
  );
}

// ─── AI Insights Panel ──────────────────────────────────────────────────────

/** AiQuotaGuard 額度用盡回 403 + message='AI feature limit reached' */
function isQuotaError(err: unknown): boolean {
  const resp = (err as { response?: { status?: number; data?: { message?: string } } })?.response;
  return resp?.status === 403 && resp?.data?.message === 'AI feature limit reached';
}

const subscribeOnline = (notify: () => void) => onlineManager.subscribe(notify);
const isOnline = () => onlineManager.isOnline();

function AiInsightsPanel({
  surveyId,
  surveyTitle,
  totalResponses,
}: {
  surveyId: string;
  surveyTitle: string;
  totalResponses: number;
}) {
  const [model, setModel] = useTaskModel('analysis');
  const [reportType, setReportType] = useState<ReportType>('simple');
  const [presentationOpen, setPresentationOpen] = useState(false);
  // 已保存報告(DB 持久化,免費讀取);生成/重新生成才耗額度
  const savedQuery = useSavedAiInsights(surveyId, { reportType, model });
  // Failed background reads retain the old query data, even after a report was superseded.
  const readFailed = savedQuery.isError || savedQuery.fetchStatus === 'paused';
  const saved = readFailed ? undefined : savedQuery.data;
  const generate = useGenerateAiInsights(surveyId);
  const usageQuery = useAiUsage();

  const online = useSyncExternalStore(subscribeOnline, isOnline, () => true);
  const handleGenerate = () => {
    // React Query resumes paused mutations on reconnect. Only queue free reads.
    if (!isOnline()) return;
    // A late task recommendation must not switch away from the submitted report.
    setModel(model);
    generate.mutate({ reportType, model });
  };

  // 切換報告類型:讀取該類型已保存的報告(沒有就顯示「生成報告」提示),不自動耗額度
  const handleSwitchType = (t: ReportType) => {
    if (t === reportType) return;
    generate.reset();
    setReportType(t);
  };

  const temporary = generate.data?.persisted === false ? generate.data : undefined;
  const noData = temporary?.fallbackReason === 'no_data';
  const unavailable = temporary?.fallbackReason === 'unavailable';
  const keepPrevious = unavailable && !!saved?.report && !saved.report.fallbackReason;
  // Keep the preference and previous report intact when the backup supplied this result.
  const switched = generate.data?.requestedModel && generate.data.persisted ? generate.data : undefined;
  const data = noData ? undefined : keepPrevious ? saved.report : temporary ?? switched ?? saved?.report;
  const generatedAt = temporary && !keepPrevious ? undefined : switched?.generatedAt ?? saved?.generatedAt;
  const enabled = Boolean(data);
  const error = generate.error;
  const needsRead = readFailed && !temporary && !switched;
  const conflict = (error as { response?: { status?: number } } | null)?.response?.status === 409;
  const uncertain = isMutationOutcomeUnknown(error);
  // A 4.7 request may have saved its result in the 4.5 slot. The timestamp alone
  // cannot prove which request produced it, so let the author inspect it separately.
  const checkBackup = uncertain && model === 'glm-4.7-flash';
  const backupQuery = useSavedAiInsights(surveyId, { reportType, model: 'glm-4.5-flash' }, checkBackup);
  const backup = checkBackup && backupQuery.isSuccess && backupQuery.fetchStatus === 'idle'
    ? backupQuery.data.report : null;
  const usage = uncertain && (usageQuery.isError || usageQuery.fetchStatus !== 'idle')
    ? undefined : usageQuery.data;
  const canRecheck = needsRead || uncertain;
  const savedLoading = savedQuery.isLoading || (canRecheck && savedQuery.isFetching)
    || (checkBackup && backupQuery.isFetching);
  const busy = generate.isPending || savedLoading;
  const isLoading = generate.isPending;
  const reportSource = data?.model ? `由 ${MODEL_NAMES[data.model]} 生成` : '舊版報告未記錄模型';

  return (
    <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 sm:p-5">

      <div className="relative flex items-start justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#126b8a]/10 text-[#126b8a]">
            <ChartNoAxesCombined size={20} aria-hidden="true" />
          </div>
          <div>
            <h2 className="font-bold text-slate-900">{data?.fallbackReason ? '基本統計摘要' : 'AI 數據分析報告'}</h2>
            <p className="text-[11px] text-slate-500">{data?.fallbackReason ? '本次未產生 AI 洞察，未扣除 AI 額度' : data ? reportSource : '切換模型與讀取報告不扣額度'}</p>
          </div>
        </div>
        <button
          onClick={handleGenerate}
          disabled={busy || !online}
          className="shrink-0 rounded-md bg-[#126b8a] px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition-all hover:-translate-y-0.5 hover:bg-[#0f5d78] disabled:opacity-60 disabled:hover:translate-y-0"
        >
          {isLoading ? '分析中…' : savedLoading ? '讀取中…' : enabled ? '重新生成' : '生成報告'}
        </button>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <SurveyModelSelect
          label="分析模型"
          value={model}
          disabled={isLoading}
          onChange={next => { generate.reset(); setModel(next); }}
        />
        <p className="text-xs text-slate-600">兩款模型皆免費，成功生成共用每日額度。</p>
      </div>

      {usage && (
        <p className="relative mb-3 text-xs text-slate-600">
          {usage.tier.toUpperCase()} 方案 · 今日 AI 分析剩餘{' '}
          {Number.isFinite(usage.remaining.analyzeResponses) ? usage.remaining.analyzeResponses : '∞'}/
          {Number.isFinite(usage.limits.analyzeResponses) ? usage.limits.analyzeResponses : '∞'} 次
          {generatedAt && (
            <> · 本報告生成於 {formatDateTime(generatedAt)}（已自動保存）</>
          )}
        </p>
      )}

      <p className="mb-3 text-xs leading-5 text-slate-600">{FREE_MODEL_HINT}</p>
      {data?.requestedModel && (
        <p role="status" className="mb-3 rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900">
          {modelSwitchNote(data)}{!temporary && (data.model === 'glm-4.5-flash' ? '已存入 4.5 的報告清單。' : '僅提供彙總數據，已存入首選模型的報告清單。')}
        </p>
      )}
      {/* 簡單 / 詳細 報告切換 */}
      <div className="relative mb-3 inline-flex rounded-lg border border-[#126b8a]/20 bg-white/60 p-0.5 text-xs">
        {([
          { key: 'simple' as const, label: '簡單報告', hint: '重點摘要' },
          { key: 'detailed' as const, label: '詳細報告', hint: '逐題 + 交叉 + 方法' },
        ]).map((opt) => (
          <button
            key={opt.key}
            onClick={() => handleSwitchType(opt.key)}
            disabled={isLoading}
            aria-pressed={reportType === opt.key}
            title={opt.hint}
            className={`rounded-md px-3 py-1.5 font-semibold transition-all disabled:opacity-60 ${
              reportType === opt.key
                ? 'bg-[#126b8a] text-white shadow-sm'
                : 'text-slate-600 hover:bg-[#126b8a]/10'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <ReportHistory key={surveyId + reportType + model} surveyId={surveyId} surveyTitle={surveyTitle} reportType={reportType} model={model} />
      {noData && (
        <p role="status" className="mb-3 rounded-md bg-white p-3 text-sm text-slate-700">
          {temporary.summary}本次未扣除 AI 額度。
        </p>
      )}

      {temporary && !noData && (
        <p role="status" className="mb-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          {unavailable
            ? `${SURVEY_MODELS[model]} 暫時無法完成分析，未扣額度。${keepPrevious ? '下方保留上次的報告。' : ''}可稍後重試或選擇另一款模型。`
            : '這次的報告未能儲存，請先匯出再離開或切換模型。'}
        </p>
      )}

      {!online && !isLoading && !uncertain && (
        <p role="status" className="mb-3 text-sm text-amber-900">
          目前離線，請在恢復連線後手動生成報告。
        </p>
      )}

      {canRecheck && !isLoading && (
        <div role="alert" className="mb-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {uncertain && (
            <p>無法確認這次分析是否完成。請先查看已儲存的報告和剩餘額度，避免重複生成。</p>
          )}
          {checkBackup && backupQuery.isError && <p>暫時無法確認備援報告，請稍後重新讀取。</p>}
          {backup?.requestedModel === model && backup.model === 'glm-4.5-flash' && backup.reportType === reportType && (
            <button
              type="button"
              className="block min-h-11 text-left font-semibold underline"
              onClick={() => { generate.reset(); setModel('glm-4.5-flash'); }}
            >
              查看 GLM-4.5-Flash 備援報告（{formatDateTime(backupQuery.data?.generatedAt ?? backup.generatedAt)}）
            </button>
          )}
          <p>{needsRead && '無法讀取最新報告。'}重新讀取不會扣除 AI 額度。</p>
          <button
            type="button"
            disabled={savedLoading}
            onClick={() => {
              if (conflict) generate.reset();
              if (uncertain) void usageQuery.refetch();
              if (checkBackup) void backupQuery.refetch();
              void savedQuery.refetch();
            }}
            className="mt-1 min-h-11 font-semibold underline disabled:opacity-60"
          >
            {savedLoading ? '讀取中…' : '重新讀取報告'}
          </button>
        </div>
      )}

      {online && !enabled && !busy && !noData && !canRecheck && (
        <div className="relative rounded-md border border-dashed border-[#126b8a]/30 bg-white/40 p-4 text-center">
          <p className="text-sm text-slate-600">
            選擇「簡單 / 詳細」後點「生成報告」，由 AI 分析這 {totalResponses} 份填答
          </p>
          <p className="mt-1 text-xs text-slate-400">詳細報告含逐題洞察、交叉發現與方法/信賴度說明</p>
        </div>
      )}

      {isLoading && (
        <div className="relative space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-3 animate-pulse rounded bg-slate-200" style={{ width: `${100 - i * 8}%` }} />
          ))}
          <p className="text-xs text-slate-500 mt-2">
            AI 正在分析，請稍候…
          </p>
        </div>
      )}

      {error && !uncertain && !(conflict && needsRead) && (
        <div className="relative rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {isQuotaError(error) ? (
            <>
              今日 AI 分析次數已用完（{usage ? `${usage.tier.toUpperCase()} 方案每日 ${
                Number.isFinite(usage.limits.analyzeResponses) ? usage.limits.analyzeResponses : '∞'
              } 次` : '已達方案上限'}）。明天會自動重置，或{' '}
              <Link href="/dashboard/shop" className="font-semibold underline">
                升級方案
              </Link>{' '}
              取得更多次數。
            </>
          ) : conflict ? (
            '報告已更新，本次未扣除 AI 額度。請查看已儲存的報告。'
          ) : (
            '產生洞察失敗，請稍後再試'
          )}
        </div>
      )}

      {data && !isLoading && (
        <div className="relative space-y-4">
          {/* Summary */}
          <div className="rounded-lg bg-white p-4 shadow-sm">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">總體洞察</p>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-800">{data.summary}</p>
          </div>

          {/* Findings */}
          {data.keyFindings.length > 0 && (
            <InsightList
              label="主要發現"
              icon={BarChart3}
              items={data.keyFindings}
              accent="green"
            />
          )}

          {/* 詳細報告：逐題洞察 */}
          {data.questionBreakdown && data.questionBreakdown.length > 0 && (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1.5">
                <Search aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 逐題洞察
              </p>
              <ul className="space-y-2">
                {data.questionBreakdown.map((b, i) => (
                  <li key={i} className="rounded-lg border border-slate-200 bg-white p-3">
                    <p className="text-sm font-semibold text-slate-800">{b.question}</p>
                    <p className="mt-0.5 text-sm text-slate-600">{b.insight}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* 詳細報告：交叉發現 */}
          {data.crossFindings && data.crossFindings.length > 0 && (
            <InsightList label="交叉關聯發現" icon={Link2} items={data.crossFindings} accent="blue" />
          )}

          {/* Concerns */}
          {data.concerns.length > 0 && (
            <InsightList
              label="注意事項"
              icon={TriangleAlert}
              items={data.concerns}
              accent="amber"
            />
          )}

          {/* Recommendations */}
          {data.recommendations.length > 0 && (
            <InsightList
              label="建議下一步"
              icon={Target}
              items={data.recommendations}
              accent="blue"
            />
          )}

          {/* 詳細報告：方法與信賴度 */}
          {data.methodology && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                方法與信賴度
              </p>
              <p className="text-sm leading-relaxed text-slate-600">{data.methodology}</p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#126b8a]/15 pt-3">
            <p className="text-[10px] text-slate-400">
              {data.reportType === 'detailed' ? '詳細報告' : '簡單報告'} · 樣本 {data.sampleSize} 份 · 生成於 {formatDateTime(data.generatedAt)}
            </p>
            <div className="flex flex-wrap gap-2">
              <AiReportExport insights={data} surveyTitle={surveyTitle} />
              <button
                type="button"
                onClick={() => setPresentationOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-white transition hover:opacity-90"
              >
                <Presentation className="h-3.5 w-3.5" />
                摘要簡報
              </button>
            </div>
          </div>
        </div>
      )}
      {data && presentationOpen && (
        <AiPresentation
          insights={data}
          surveyTitle={surveyTitle}
          onClose={() => setPresentationOpen(false)}
        />
      )}
    </section>
  );
}

function AiPresentation({
  insights,
  surveyTitle,
  onClose,
}: {
  insights: SurveyAiInsights;
  surveyTitle: string;
  onClose: () => void;
}) {
  const [slide, setSlide] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  useEscapeKey(onClose);
  useFocusTrap(dialogRef);
  useLockBodyScroll();
  useEffect(() => {
    const opener = document.activeElement;
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    // The scroll region remounts on each slide and Previous becomes disabled on the first.
    contentRef.current?.focus({ preventScroll: true });
  }, [slide]);

  const basic = Boolean(insights.fallbackReason);
  const slides = [
    {
      eyebrow: basic ? '基本統計摘要' : 'AI EXECUTIVE SUMMARY',
      title: surveyTitle,
      body: insights.summary,
      items: [`有效樣本 ${insights.sampleSize} 份`, `生成時間 ${formatDateTime(insights.generatedAt)}`],
    },
    {
      eyebrow: 'KEY FINDINGS',
      title: '資料告訴我們什麼？',
      body: basic ? '以下是填答資料的基本統計結果。' : '以下是 AI 從填答中整理出的主要發現。',
      items: insights.keyFindings,
    },
    {
      eyebrow: 'CONCERNS',
      title: '需要留意的訊號',
      body: '在採取決策前，先檢查可能影響解讀的風險。',
      items: insights.concerns.length > 0 ? insights.concerns : ['目前沒有特別需要提醒的風險。'],
    },
    {
      eyebrow: 'NEXT ACTIONS',
      title: '建議下一步',
      body: '將洞察轉成具體行動，讓問卷資料真正產生價值。',
      items: insights.recommendations,
    },
  ];
  const current = slides[slide];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-2 backdrop-blur-sm sm:p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="摘要簡報"
        className="relative flex max-h-full w-full max-w-4xl flex-col overflow-hidden qw-report p-4 text-white shadow-2xl sm:p-6 md:p-10"
      >
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-white/10 blur-3xl" />
        <div className="relative mb-2 flex shrink-0 items-center justify-between gap-2">
          <p className="text-xs font-bold tracking-[0.2em] text-cyan-100">{current.eyebrow}</p>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉摘要簡報"
            className="grid size-11 shrink-0 place-items-center rounded-full bg-white/10 text-white/80 transition hover:bg-white/20 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div
          key={slide}
          ref={contentRef}
          role="region"
          aria-label="簡報內容"
          tabIndex={0}
          className="relative min-h-0 overflow-y-auto overscroll-contain [overflow-wrap:anywhere]"
        >
          <div className="md:min-h-[408px]">
            <h3 className="max-w-3xl text-2xl sm:text-3xl font-bold tracking-tight md:text-5xl">{current.title}</h3>
            <p className="mt-5 max-w-3xl text-base leading-7 text-white/75">{current.body}</p>
            <ul className="mt-6 grid grid-cols-1 gap-3 md:grid-cols-2">
              {current.items.map((item, index) => (
                <li key={`${slide}-${index}`} className="rounded-2xl border border-white/15 bg-white/10 p-4 text-sm leading-6 backdrop-blur-sm">
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="relative mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-white/15 pt-3 sm:mt-6 sm:pt-5">
          <p className="text-xs text-white/60">{basic ? '統計摘要簡報' : 'AI 摘要簡報'} · {slide + 1} / {slides.length}</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setSlide((value) => Math.max(0, value - 1))}
              disabled={slide === 0}
              className="min-h-11 rounded-lg border border-white/20 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/10 disabled:opacity-40"
            >
              上一頁
            </button>
            <button
              type="button"
              onClick={() => slide === slides.length - 1 ? onClose() : setSlide((value) => value + 1)}
              className="min-h-11 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-[#0F2A5C] transition hover:bg-cyan-50"
            >
              {slide === slides.length - 1 ? '完成' : '下一頁'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function InsightList({ label, icon: Icon, items, accent }: {
  label: string;
  icon: LucideIcon;
  items: string[];
  accent: 'green' | 'amber' | 'blue';
}) {
  const accentClass = {
    green: 'border-l-green-400 bg-green-50/60',
    amber: 'border-l-amber-400 bg-amber-50/60',
    blue: 'border-l-[#126b8a] bg-[#126b8a]/[0.06]',
  }[accent];
  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1.5">
        <Icon aria-hidden="true" className="inline-block size-3.5 align-text-bottom" /> {label}
      </p>
      <ul className="space-y-1.5">
        {items.map((item, i) => (
          <li key={i} className={`border-l-2 ${accentClass} pl-3 py-1.5 pr-2 text-sm text-slate-700 rounded-r`}>
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ─── Quality Distribution Panel（Phase 3：問券方乾淨樣本透明化）──────────────

function QualityDistributionPanel({ data }: { data: QualityDistribution }) {
  const audited = data.total - data.unaudited;
  const passedPct = data.total > 0 ? (data.passed / data.total) * 100 : 0;
  const suspiciousPct = data.total > 0 ? (data.suspicious / data.total) * 100 : 0;
  const rejectedPct = data.total > 0 ? (data.rejected / data.total) * 100 : 0;
  const unauditedPct = data.total > 0 ? (data.unaudited / data.total) * 100 : 0;

  return (
    <section className="qw-analysis-note p-5">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">樣本品質分布</h2>
          <p className="text-[11px] text-slate-500">依填答行為與檢核題評分，必要時由 AI 協助審核。</p>
        </div>
        {data.avgScore !== null && (
          <div className="text-right">
            <div className={`text-2xl font-extrabold ${
              data.avgScore >= 80 ? 'text-green-600' :
              data.avgScore >= 60 ? 'text-amber-600' :
              'text-red-600'
            }`}>{data.avgScore}</div>
            <div className="text-[10px] uppercase tracking-wide text-slate-400">平均品質分</div>
          </div>
        )}
      </div>

      {/* Phase V: recharts donut + 保留 bar 線型 + legend cells */}
      <div className="grid gap-3 md:grid-cols-[1fr,220px] items-center">
        <div>
          {/* Bar */}
          <div className="flex h-6 w-full overflow-hidden rounded-md border border-slate-200 bg-white">
            {passedPct > 0 && <div className="bg-green-400 transition-all" style={{ width: `${passedPct}%` }} title={`通過 ${data.passed}`} />}
            {suspiciousPct > 0 && <div className="bg-amber-300 transition-all" style={{ width: `${suspiciousPct}%` }} title={`疑似 ${data.suspicious}`} />}
            {rejectedPct > 0 && <div className="bg-red-400 transition-all" style={{ width: `${rejectedPct}%` }} title={`退件 ${data.rejected}`} />}
            {unauditedPct > 0 && <div className="bg-slate-200 transition-all" style={{ width: `${unauditedPct}%` }} title={`未審核 ${data.unaudited}`} />}
          </div>
          {/* Legend */}
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <LegendCell color="bg-green-400" label="通過" count={data.passed} total={data.total} />
            <LegendCell color="bg-amber-300" label="疑似" count={data.suspicious} total={data.total} />
            <LegendCell color="bg-red-400" label="退件" count={data.rejected} total={data.total} />
            <LegendCell color="bg-slate-200" label="未審核" count={data.unaudited} total={data.total} />
          </div>
        </div>
        <QualityDonut
          passed={data.passed}
          suspicious={data.suspicious}
          rejected={data.rejected}
          unaudited={data.unaudited}
        />
      </div>

      {audited === 0 && (
        <p className="mt-3 text-xs text-slate-500">
          <CircleAlert aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 尚無已完成品質審核的樣本。
        </p>
      )}
    </section>
  );
}

function LegendCell({ color, label, count, total }: {
  color: string; label: string; count: number; total: number;
}) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  return (
    <div className="flex items-center gap-1.5">
      <span className={`h-2.5 w-2.5 rounded-sm ${color}`} />
      <span className="text-slate-600">{label}</span>
      <span className="font-semibold text-slate-800">{count}</span>
      <span className="text-slate-400">({pct}%)</span>
    </div>
  );
}

// ─── Batch Results Summary ───────────────────────────────────────────────────

function BatchResultsSummary({ results }: { results: BatchAnalysisResult }) {
  const ANALYSIS_LABELS: Record<string, string> = {
    cross_tab: '交叉分析',
    scale_reliability: '量表信度',
    nps: 'NPS',
    correlation: '相關性',
    group_comparison: '差異性',
    regression: '迴歸分析',
    segmentation: '分群分析',
  };

  return (
    <section className="rounded-xl border border-[#126b8a]/30 bg-[#126b8a]/[0.03] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-900"><InlineIcon icon={Zap} /> 批次 AI 統計分析結果</h2>
        <div className="flex gap-3 text-xs text-slate-500">
          <span>AI 額度：{results.aiUsed} 次</span>
          {results.pointsUsed > 0 && <span>積分：{results.pointsUsed}</span>}
        </div>
      </div>
      <div className="space-y-3">
        {results.results.map((item, i) => (
          <div key={i} className="rounded-lg border border-border bg-white p-4">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="text-xs font-bold text-[#126b8a]">
                {ANALYSIS_LABELS[item.analysisType] ?? item.analysisType}
              </span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                item.costType === 'ai' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-700'
              }`}>
                {item.costType === 'ai' ? 'AI 額度' : '積分'}
              </span>
            </div>
            {item.summary && (
              <p className="text-xs font-semibold text-slate-700 mb-1">{item.summary}</p>
            )}
            <p className="text-sm leading-relaxed text-slate-600">{item.interpretation}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/** AI 品質建議卡片 — 發布後背景品質掃描的結果（純建議，不影響上架狀態） */
function AiQualityAdviceSection({ surveyId }: { surveyId: string }) {
  const { data: survey } = useSurvey(surveyId);
  if (!survey || typeof survey.aiScore !== 'number') return null;

  const score = survey.aiScore;
  const tone = score >= 80
    ? { badge: 'bg-emerald-100 text-emerald-800', label: '品質良好' }
    : score >= 60
      ? { badge: 'bg-amber-100 text-amber-800', label: '尚可，可再優化' }
      : { badge: 'bg-red-100 text-red-700', label: '建議改善' };

  return (
    <section className="rounded-lg border border-border p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <ClipboardCheck aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> AI 品質建議
        </h2>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone.badge}`}>
          {score} 分 · {tone.label}
        </span>
      </div>
      {survey.aiRejectReason ? (
        <p className="text-sm leading-relaxed text-foreground">{survey.aiRejectReason}</p>
      ) : (
        <p className="text-sm text-muted-foreground">AI 掃描未發現需要改善的問題。</p>
      )}
      <p className="mt-3 border-t border-border pt-2 text-[11px] text-muted-foreground">
        此為發布後 AI 自動掃描的參考建議，僅供優化問卷品質，不影響問卷上架與填答。
        修改題目後重新發布可獲得新的評估。
      </p>
    </section>
  );
}
