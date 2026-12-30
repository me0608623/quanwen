'use client';
import {Starter} from '@/components/member-guide';
import {Pace} from '@/components/member-launch';

import { useHydrated } from '@/hooks/use-hydrated';
import { titleFilter } from '@/lib/title-match';
import { goalPercent, surveyOverview } from '@/lib/survey-overview';
import p from '@/components/paper/workspace.module.css';
import { PaperPage, PaperDivider, AssistantHeader, Metric, SurveySearch } from '@/components/paper/workspace';
import { DashboardNav } from './_components/dashboard-nav';
import { InviteLink } from '@/components/growth/common';
import { wenCoins } from '@/lib/rewards';
import { CalendarDays, Copy, Download, Link2, Megaphone, Pencil, Plus, Tag, Trash2, Upload, ChartColumn, Clock3, Gift, Handshake, ListChecks, TriangleAlert, Zap } from 'lucide-react';
import { InlineIcon } from '@/components/icons/inline-icon';
import { useEffect, useState } from 'react';
import gsap from 'gsap';
import { relativeTime } from '@/lib/relative-time';
import { toCsv } from '@/lib/to-csv';
import Link from 'next/link';
import { useMe } from '@/hooks/use-auth';
import { useMySurveys, useDeleteSurvey, useDuplicateSurvey, useSurveyorAssistant, SURVEY_CATEGORY_LABELS } from '@/hooks/use-surveys';

const closed = process.env.NEXT_PUBLIC_CLOSED_BETA === '1';
const PAGE_SIZE = 20;

const STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  pending_review: '審核中',
  published: '上架中',
  paused: '已暫停',
  closed: '已截止',
  rejected: '已退回',
};

const STATUS_BG: Record<string, string> = {
  draft: 'bg-paper-sand text-paper-muted',
  pending_review: 'bg-paper-peach text-paper-brown',
  published: 'bg-paper-leaf text-paper-forest',
  paused: 'bg-paper-peach text-paper-brown',
  closed: 'bg-paper-sand text-paper-muted',
  rejected: 'bg-red-100 text-red-700',
};

export default function DashboardPage() {
  const { data: surveys = [], isLoading, isError, refetch: refetchSurveys } = useMySurveys();
  const { data: me } = useMe();
  const hydrated = useHydrated();
  const deleteSurvey = useDeleteSurvey();
  const duplicateSurvey = useDuplicateSurvey();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'draft' | 'pending_review' | 'published' | 'paused' | 'closed' | 'rejected'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'reward' | 'responses'>('newest');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [surveyLimit, setSurveyLimit] = useState(PAGE_SIZE);

  const copyShareLink = (id: string) => {
    const url = `${window.location.origin}/s/${id}`;
    navigator.clipboard?.writeText(url).then(() => {
      setCopiedId(id);
      setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1500);
    }).catch(() => {});
  };

  useEffect(() => {
    try {
      const raw = localStorage.getItem('qw_dash_prefs');
      if (raw) {
        const prefs = JSON.parse(raw);
        if (['newest', 'reward', 'responses'].includes(prefs.sortBy)) setSortBy(prefs.sortBy);
        if (['all', 'draft', 'pending_review', 'published', 'paused', 'closed', 'rejected'].includes(prefs.statusFilter)) setStatusFilter(prefs.statusFilter);
      }
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem('qw_dash_prefs', JSON.stringify({ sortBy, statusFilter }));
    } catch {
      /* ignore */
    }
  }, [sortBy, statusFilter]);

  // Reset pagination when filters change
  useEffect(() => { setSurveyLimit(PAGE_SIZE); }, [statusFilter, sortBy, query]);

  // KPI 計算（從 surveys list 直接算）
  const totalSurveys = surveys.length;
  const { published: publishedCount, drafts: draftCount, total: totalResponses, progress } = surveyOverview(surveys);
  const matches = titleFilter(query);
  const filteredSurveys = surveys
    .filter((s) => statusFilter === 'all' || s.status === statusFilter)
    .filter((s) => matches(s.title))
    .slice()
    .sort((a, b) => {
      if (sortBy === 'reward') return (b.rewardPoints ?? 0) - (a.rewardPoints ?? 0);
      if (sortBy === 'responses') return (b.completedCount ?? 0) - (a.completedCount ?? 0);
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  // 依上架中固定獎勵問卷估算，不等同實際鎖定餘額。
  const estimatedReward = surveys
    .filter((s) => s.status === 'published' && s.type !== 'mutual' && s.rewardMode !== 'lottery')
    .reduce((sum, s) => sum + (s.rewardPoints ?? 0) * (s.targetCount ?? 0), 0);

  const exportCsv = () => {
    const rows: string[][] = [['標題', '狀態', '完成', '目標', '每份獎勵(問幣)', '建立日期']];
    for (const s of filteredSurveys) {
      rows.push([
        s.title,
        STATUS_LABELS[s.status] ?? s.status,
        String(s.completedCount ?? 0),
        String(s.targetCount ?? 0),
        String(s.rewardPoints ?? 0),
        new Date(s.createdAt).toLocaleDateString('zh-TW'),
      ]);
    }
    const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `我的問卷_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <PaperPage paper="dashboard" title="我的問卷" description="管理你發布的問卷，追蹤回收進度">
      {!closed && <InviteLink pendingOnly />}
      <div className={p.toolbar}>
        <DashboardNav />
        <div className={p.actions}>
          {surveys.length > 0 && (
            <button disabled={!filteredSurveys.length} onClick={exportCsv} className={p.button} title="匯出目前清單為 CSV">
              <Download size={18} aria-hidden />匯出 CSV
            </button>
          )}
          {!closed && hydrated && (me?.role === 'surveyor' || me?.role === 'admin') && (
            <Link href="/dashboard/promotions" className={p.button}>
              <Megaphone size={18} aria-hidden />企業廣告
            </Link>
          )}
          {!closed && <>
          <Link href="/dashboard/external" className={p.button}>
            <Gift size={18} aria-hidden />外部問卷獎勵
          </Link>
          <Link href="/dashboard/surveys/import" className={p.button}>
            <Upload size={18} aria-hidden />匯入問卷
          </Link>
          </>}
          <Link href="/dashboard/surveys/new" className={`${p.primary} ${p.create}`}>
            <Plus size={19} aria-hidden />新增問卷
          </Link>
        </div>
      </div>

      {closed&&!isLoading&&!surveys.length&&<Starter/>}
      {/* KPI cards */}
      {!isLoading && surveys.length > 0 && (
        <div className={p.metrics}>
          <Kpi label="問卷總數" value={totalSurveys} suffix="份" />
          <Kpi
            label="上架中"
            tone="complete"
            value={publishedCount}
            suffix="份"
            extra={estimatedReward > 0 ? `預估總獎勵 ${wenCoins(estimatedReward)}` : undefined}
          />
          <Kpi label="草稿" value={draftCount} suffix="份" />
          <Kpi label="累計回收" tone="review" value={totalResponses} extra={progress === null ? undefined : `非互惠問卷目標達成率 ${progress}%`} />
        </div>
      )}

      {!isLoading && surveys.length > 0 && !closed && <AssistantCard />}

      {isLoading && (
        <div className="space-y-3" aria-hidden>
          {[0, 1, 2].map((i) => (
            <div key={i} className="animate-pulse rounded-xl border border-paper-line bg-background p-4">
              <div className="h-3 w-24 rounded bg-paper-sand" />
              <div className="mt-2 h-4 w-2/3 rounded bg-paper-sand" />
              <div className="mt-2 h-3 w-20 rounded bg-paper-sand" />
            </div>
          ))}
        </div>
      )}

      {isError && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center">
          <p className="text-sm text-destructive">問卷載入失敗。</p>
          <button
            onClick={() => refetchSurveys()}
            className="mt-2 rounded-md border border-destructive/40 px-4 py-1.5 text-sm font-medium text-destructive hover:bg-destructive/10"
          >
            重試
          </button>
        </div>
      )}

      {/* Empty state */}
      {!isLoading && !isError && surveys.length === 0 && (
        <div className={p.empty}>
            <PaperDivider />
          <p className="text-paper-muted mb-4">還沒有任何問卷</p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/dashboard/surveys/new"
              className={p.button}
            >
              建立第一份問卷
            </Link>
            {!closed && <Link
              href="/dashboard/surveys/import"
              className={p.button}
            >
              或匯入現有問卷
            </Link>}
          </div>
        </div>
      )}

      {/* Search + status filter */}
      {!isLoading && surveys.length > 0 && (
        <div className={p.filters}>
          <SurveySearch query={query} onChange={setQuery} />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            aria-label="篩選問卷狀態"
          >
            <option value="all">全部狀態</option>
            <option value="draft">草稿</option>
            <option value="pending_review">審核中</option>
            <option value="published">已發布</option>
            <option value="paused">已暫停</option>
            <option value="rejected">已退回</option>
            <option value="closed">已關閉</option>
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label="排序方式"
          >
            <option value="newest">最新建立</option>
            {!closed && <option value="reward">獎勵高 → 低</option>}
            <option value="responses">回收多 → 少</option>
          </select>
          {(query || statusFilter !== 'all') && (
            <span role="status" className="text-sm text-paper-muted">顯示 {filteredSurveys.length} / {surveys.length} 份</span>
          )}
        </div>
      )}

      {/* No match */}
      {!isLoading && !isError && surveys.length > 0 && filteredSurveys.length === 0 && (
        <div className={p.empty}>
          <p>找不到符合條件的問卷</p>
          <button type="button" className={p.button} onClick={() => {
            setQuery('');
            setStatusFilter('all');
          }}>清除篩選</button>
        </div>
      )}

      {/* Survey list */}
      <div className={filteredSurveys.length ? p.list : undefined}>
        {filteredSurveys.slice(0, surveyLimit).map((survey) => {
          const isEditableDraft = survey.status === 'draft' || survey.status === 'rejected';
          const completion = goalPercent(survey.completedCount, survey.targetCount);
          return (
            <div
              key={survey.id}
              className={p.row}
          >
              <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
                <div className="flex-1 min-w-0">
                  <div className={p.meta}>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_BG[survey.status] ?? ''}`}>
                      {STATUS_LABELS[survey.status] ?? survey.status}
                    </span>
                    {survey.category && (
                      <span><Tag size={15} aria-hidden />
                        {SURVEY_CATEGORY_LABELS[survey.category]}
                      </span>
                    )}
                    {survey.type === 'mutual' ? (
                      <span className="rounded-full bg-paper-peach text-paper-brown px-2 py-0.5 text-xs font-medium">
                        <Handshake aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 互惠
                      </span>
                    ) : (
                      <>
                        {!closed && <span>
                          {survey.rewardMode === 'lottery' ? <><Gift aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 抽 {survey.lotteryPrize ?? '獎品'}</> : <><Gift size={16} aria-hidden />{wenCoins(survey.rewardPoints)}</>}
                        </span>}
                      </>
                    )}
                    {survey.deadlineTier && survey.deadlineTier !== 'standard' && (
                      <span className="rounded-full bg-paper-peach text-paper-brown px-2 py-0.5 text-xs font-medium">
                        <InlineIcon icon={Zap} /> 加急
                      </span>
                    )}
                    {survey.scheduledPublishAt && (
                      <span className="rounded-full bg-paper-leaf text-paper-forest px-2 py-0.5 text-xs font-medium">
                        <Clock3 aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> {new Date(survey.scheduledPublishAt).toLocaleDateString('zh-TW')} 發布
                      </span>
                    )}
                  </div>
                  <h2 className={p.rowTitle}>{survey.title}</h2>
                  <div className={p.progress}>
                    {process.env.NEXT_PUBLIC_CLOSED_BETA==='1' && survey.status==='published' && survey.type==='standard' &&
                     <Pace completed={survey.completedCount??0} target={survey.targetCount} opened={survey.publishedAt}/>}
                    <span><CalendarDays size={16} aria-hidden />建立於 {new Date(survey.createdAt).toLocaleDateString('zh-TW')}</span>
                    {survey.updatedAt && new Date(survey.updatedAt).getTime() - new Date(survey.createdAt).getTime() > 60000 && (
                      <span>更新於 {relativeTime(survey.updatedAt)}</span>
                    )}
                    {survey.type !== 'mutual' && (
                      <span><ChartColumn size={16} aria-hidden />回收進度 {survey.completedCount ?? 0} / {survey.targetCount} 份</span>
                    )}
                    {survey.status === 'published' && survey.type !== 'mutual' && completion !== null && (
                      <div className={p.track} role="progressbar" aria-label={survey.title + ' 回收進度'}
                        aria-valuenow={completion} aria-valuetext={completion + '%'}>
                        <div style={{ width: completion + '%' }} />
                      </div>
                    )}
                  </div>
                </div>
                <div className={p.buttons}>
                  <Link
                    className={isEditableDraft ? undefined : p.analysis}
                    href={
                      survey.status === 'published' || survey.status === 'closed'
                        ? `/dashboard/surveys/${survey.id}/stats`
                        : `/dashboard/surveys/${survey.id}`
                    }
                  >
                    {isEditableDraft ? <><Pencil aria-hidden size={16} />編輯</> : <><ChartColumn aria-hidden size={16} />查看分析</>}
                  </Link>
                  {survey.status === 'published' && (
                    <Link
                      href={`/dashboard/surveys/${survey.id}?edit=1`}
                      title="編輯標題、說明、圖片、樣式、感謝頁與受眾條件（題目與獎勵已鎖定）"
                    >
                      <Pencil size={16} aria-hidden />編輯
                    </Link>
                  )}
                  <button
                    onClick={() => duplicateSurvey.mutate(survey.id)}
                    disabled={duplicateSurvey.isPending}
                    title="複製為新草稿"
                  >
                    <Copy size={16} aria-hidden />{duplicateSurvey.isPending ? '複製中…' : '複製'}
                  </button>
                  {(survey.status === 'published' || survey.status === 'closed') && (
                    <button
                      onClick={() => copyShareLink(survey.id)}
                      title="複製公開填答連結"
                    >
                      <Link2 size={16} aria-hidden />{copiedId === survey.id ? '已複製!' : '複製連結'}
                    </button>
                  )}
                  {!closed && isEditableDraft && (
                    <button
                      onClick={() => {
                        if (confirm('確定刪除？')) deleteSurvey.mutate(survey.id);
                      }}
                      data-delete=""
                    >
                      <Trash2 size={16} aria-hidden />刪除
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {surveyLimit < filteredSurveys.length && (
          <button
            type="button"
            onClick={() => setSurveyLimit((n) => n + PAGE_SIZE)}
            className="w-full rounded-xl border border-dashed border-paper-line py-3 text-sm font-medium text-paper-muted hover:bg-paper-sand transition-colors"
          >
            載入更多（還有 {filteredSurveys.length - surveyLimit} 份）
          </button>
        )}
      </div>
    </PaperPage>
  );
}

// ─── AI Assistant Card ──────────────────────────────────────────────────────

function AssistantCard() {
  const [enabled, setEnabled] = useState(false);
  const { data, isLoading, isFetching, error, refetch } = useSurveyorAssistant(enabled);

  return (
    <section className={p.assistant}>
      <AssistantHeader
        title="AI 助手"
        description="依據問卷與回收狀況，提供下一步建議。"
        action={enabled ? '重新生成' : '取得建議'}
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
          {/* Primary action card */}
          <div className="rounded-lg bg-white p-4 shadow-sm border border-paper-accent/15">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-paper-accent mb-1">
              <ListChecks aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 建議下一步
            </p>
            <p className="text-base font-bold text-paper-ink">{data.primaryAction.label}</p>
            <p className="text-sm text-paper-ink mt-1 leading-relaxed">{data.primaryAction.reason}</p>
            {data.primaryAction.surveyId && data.primaryAction.surveyTitle && (
              <Link
                href={`/dashboard/surveys/${data.primaryAction.surveyId}`}
                className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-paper-accent hover:underline"
              >
                前往「{data.primaryAction.surveyTitle}」 →
              </Link>
            )}
          </div>

          {/* Insights + Alerts */}
          <div className="grid gap-3 md:grid-cols-2">
            {data.insights.length > 0 && (
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-paper-muted mb-1.5">
                  <ChartColumn aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 洞察
                </p>
                <ul className="space-y-1">
                  {data.insights.map((it, i) => (
                    <li key={i} className="border-l-2 border-paper-accent bg-paper-accent/[0.05] pl-2 py-1 text-xs text-paper-ink rounded-r">
                      {it}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {data.alerts.length > 0 && (
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-paper-muted mb-1.5">
                  <InlineIcon icon={TriangleAlert} size={15} /> 提醒
                </p>
                <ul className="space-y-1">
                  {data.alerts.map((a, i) => (
                    <li
                      key={i}
                      className={`border-l-2 pl-2 py-1 text-xs text-paper-ink rounded-r ${
                        a.severity === 'warning'
                          ? 'border-paper-edge bg-paper-peach/60'
                          : 'border-paper-edge bg-paper-tint/60'
                      }`}
                    >
                      {a.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <p className="text-[10px] text-paper-muted text-right">
            生成於 {new Date(data.generatedAt).toLocaleString('zh-TW')}
          </p>
        </div>
      )}
    </section>
  );
}

function Kpi({ label, value, suffix, extra, tone }: {
  tone?: React.ComponentProps<typeof Metric>['tone'];
  label: string;
  value: number;
  suffix?: string;
  extra?: string;
}) {
  // GSAP 數字 count-up（尊重 prefers-reduced-motion）
  const [display, setDisplay] = useState(value);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDisplay(value);
      return;
    }
    const obj = { v: 0 };
    const tw = gsap.to(obj, {
      v: value,
      duration: 0.9,
      ease: 'power2.out',
      onUpdate: () => setDisplay(Math.round(obj.v)),
    });
    return () => { tw.kill(); };
  }, [value]);
  return <Metric tone={tone} label={label} value={display} suffix={suffix} extra={extra} />;
}
