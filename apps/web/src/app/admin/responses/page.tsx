'use client';

import { CalibrationPanel } from '@/components/admin/calibration';
import { ReviewEvidence } from '@/components/admin/review-evidence';
import type { SuspiciousResponse } from '@/hooks/use-admin';
import { useState } from 'react';
import {
  useApproveResponse,
  useReviewBatch,
  useReviewOperations,
  useHoldReview,
  useRewardBacklog,
  useRetryReward,
  useReAuditResponse,
  useRejectResponse,
  useResponseAiAnalysis,
  useSuspiciousResponses,
} from '@/hooks/use-admin';
import { extractApiError } from '@/lib/extract-error';
import { useAppToast } from '@/components/ui/app-toast';
import {
  AdminPageHeader,
  CountBadge,
  Pill,
  PrimaryButton,
  DangerButton,
  GhostButton,
  AiToggleButton,
  AiPanel,
  AiPanelLabel,
  AiSkeleton,
  AiError,
  AiPara,
  AiSubLabel,
  FlagList,
  AiDisclaimer,
  RowsSkeleton,
  EmptyState,
} from '@/components/admin/ui';

function canQueue(r: SuspiciousResponse) {
  return r.surveyType !== 'mutual' && !r.manuallyApproved && (r.status === 'pending_review' || r.stalled)
    && (!r.auditState || r.auditState === 'manual' || r.auditState === 'done');
}

function ScoreBadge({ score }: { score: number }) {
  return <Pill tone={score >= 80 ? 'red' : 'amber'}>可疑分 {score}</Pill>;
}

function formatDuration(seconds: number | null): string {
  if (seconds === null) return '—';
  if (seconds < 60) return `${seconds} 秒`;
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

export default function AdminResponsesPage() {
  const { data: responses = [], isLoading, isError, refetch } = useSuspiciousResponses();
  const backlog = useRewardBacklog();
  const reviewHold = useHoldReview();
  const operations = useReviewOperations();
  const batch = useReviewBatch();
  const [checked, setChecked] = useState<string[]>([]);
  const selected = responses.filter(r => canQueue(r) && checked.includes(r.id)).map(r => r.id);
  const stats = operations.data;
  const retryReward = useRetryReward();
  const rejectResponse = useRejectResponse();
  const approveResponse = useApproveResponse();
  const reAuditResponse = useReAuditResponse();
  const { showToast, toastNode } = useAppToast();

  const handleReject = async (id: string, reason: string) => {
    try {
      await rejectResponse.mutateAsync({ id, reason });
      showToast('已標記為無效填答', 'success');
    } catch (err) {
      showToast(extractApiError(err, '標記無效失敗'), 'error');
    }
  };

  const handleApprove = async (id: string) => {
    try {
      await approveResponse.mutateAsync(id);
      showToast('已核准為有效填答', 'success');
    } catch (err) {
      showToast(extractApiError(err, '核准失敗'), 'error');
    }
  };

  const handleBatch = async () => {
    try {
      const { queued, skipped } = await batch.mutateAsync(selected);
      setChecked([]);
      showToast(`已排入 ${queued} 筆，略過 ${skipped} 筆`, 'success');
    } catch (err) {
      showToast(extractApiError(err, '排入審核失敗'), 'error');
    }
  };

  const handleReAudit = async (id: string) => {
    try {
      const outcome = await reAuditResponse.mutateAsync(id);
      showToast(outcome.message, 'success');
    } catch (err) {
      showToast(extractApiError(err, '重新審核失敗'), 'error');
    }
  };

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      {toastNode}
      <AdminPageHeader
        title="可疑填答"
        subtitle="待人工審核或反作弊分數 ≥ 60 的填答紀錄，可請 AI 解讀"
        right={<CountBadge n={responses.length} label="筆紀錄" />}
      />

      <CalibrationPanel />
      {operations.isError && <p role="alert">無法取得審核排程。<button className="underline" onClick={() => operations.refetch()}>重試</button></p>}
      {stats?.queue && (
        <section className="mb-6 rounded-xl border border-border bg-card p-4 text-sm">
          <h2 className="text-base font-semibold">審核排程</h2>
          <dl className="my-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {Object.entries({ 等待中: stats.queue.waiting, 審核中: stats.queue.running, 等待重試: stats.queue.retrying, 失敗轉人工: stats.queue.manual })
              .map(([label, count]) => <div key={label} className="rounded-lg bg-muted px-3 py-2">
                <dt className="text-muted-foreground">{label}</dt><dd className="text-xl font-semibold tabular-nums">{count}</dd>
              </div>)}
          </dl>
          <p className="font-medium">近 30 天的 AI 評分</p>
          {stats.models.length === 0 && <p className="text-muted-foreground">尚無模型呼叫紀錄</p>}
          {stats.models.map(m => <p key={m.model} className="mt-1 break-words">
            {m.model} · 呼叫成功 {m.successful}/{m.calls}（{Math.round(m.successful / m.calls * 100)}%）· 平均 {(m.latency / 1000).toFixed(1)} 秒
          </p>)}
          <p className="mt-2 text-muted-foreground">近 30 天申訴改判率 {stats.appeals.resolved
            ? `${Math.round(stats.appeals.overturned / stats.appeals.resolved * 100)}%（${stats.appeals.overturned}/${stats.appeals.resolved}）`
            : '尚無結案'}。只計已結案申訴，無法代表整體 AI 誤判率。</p>
        </section>
      )}

      {backlog.isError && <p role="alert">無法取得待補發清單，請重新整理。</p>}
      {!!backlog.data?.length && (
        <section className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-slate-900">
          <h2 className="text-base font-semibold">問幣待補發</h2>
          <p className="mt-1 text-sm">列出審核已通過、尚未確認入帳的固定獎勵。每次顯示最早的 100 筆。</p>
          {backlog.data.map(item => (
            <div key={item.id} className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-amber-200 pt-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium [overflow-wrap:anywhere]">{item.surveyTitle}</p>
                <p className="text-xs leading-5 text-slate-600">
                  {item.scheduled ? '已排入自動補發' : '待人工核對'} · {item.status === 'pending' ? '待入帳' : item.status === 'failed' ? '發放失敗' : '未連結入帳紀錄'}
                  <br />{item.submittedAt && new Date(item.submittedAt).toLocaleString('zh-TW')} · {item.id.slice(-8)}
                </p>
              </div>
              {item.evidence || (item.status === null && item.evidence === undefined) ? (
                <div className="text-right text-sm">
                  <strong>暫停補發 {item.amount} 問幣</strong>
                  <p className="text-xs">{item.evidence === 'payee_mismatch' ? '收款帳號不符'
                    : item.evidence === 'missing' ? '缺少入帳證據'
                      : item.evidence === undefined ? '等待後端核對' : '請核對交易連結'}</p>
                  {item.review && <p className="text-xs">{item.review.step === 1 ? '核對中' : '待補證，維持暫停'} · {new Date(item.review.at).toLocaleString('zh-TW')}</p>}
                  {item.evidence && item.evidence !== 'linked' && item.review?.step !== 2 && (
                    <button className="mt-2 min-h-11 rounded-lg border border-amber-700 px-3 disabled:opacity-50"
                      disabled={reviewHold.isPending} onClick={async () => {
                        if (!item.evidence || !window.confirm(`確認記錄 ${item.id.slice(-8)} 的核對進度？本操作不會發放問幣。`)) return;
                        try {
                          const result = await reviewHold.mutateAsync({ id: item.id, amount: item.amount,
                            evidence: item.evidence, step: item.review ? 2 : 1 });
                          showToast(result.message, 'success');
                        } catch (error) { showToast(extractApiError(error, '無法記錄核對進度'), 'error'); }
                      }}>{item.review ? '記錄待補證' : '開始核對'}</button>
                  )}
                </div>
              ) : <PrimaryButton disabled={retryReward.isPending} onClick={async () => {
                const reminder = item.scheduled ? '系統已排程，仍要立即處理嗎？' : '請先確認歷史帳務未曾入帳。';
                if (!window.confirm(`${reminder}\n確認為這份填答補發 ${item.amount} 問幣？`)) return;
                try {
                  const result = await retryReward.mutateAsync(item.id);
                  showToast(result.message, 'success');
                } catch (error) { showToast(extractApiError(error, '補發失敗'), 'error'); }
              }}>補發 {item.amount} 問幣</PrimaryButton>}
            </div>
          ))}
        </section>
      )}

      {isLoading && <RowsSkeleton rows={4} />}

      {isError && <p role="alert">無法取得複核清單。<button onClick={() => refetch()} className="underline">重試</button></p>}
      {!isLoading && !isError && responses.length === 0 && <EmptyState>目前沒有可疑填答</EmptyState>}

      {stats?.queue && responses.some(canQueue) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">勾選待複核或逾時的填答，每次最多 20 筆。</span>
          <PrimaryButton disabled={!selected.length || batch.isPending} onClick={handleBatch}>
            排入重新審核（{selected.length}）
          </PrimaryButton>
        </div>
      )}
      <div className="space-y-3">
        {responses.map((r) => (
          <ResponseRow
            key={r.id}
            r={r}
            selection={stats?.queue && canQueue(r) ? (
              <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" className="size-4" checked={selected.includes(r.id)}
                  disabled={batch.isPending || (selected.length >= 20 && !selected.includes(r.id))}
                  onChange={e => setChecked(e.target.checked ? [...selected, r.id] : selected.filter(id => id !== r.id))}
                  aria-label={`選取 ${r.surveyTitle} ${r.id.slice(-6)}`} />選取
              </label>
            ) : null}
            onReject={reason => handleReject(r.id, reason)}
            onApprove={() => handleApprove(r.id)}
            onReAudit={() => handleReAudit(r.id)}
            rejecting={rejectResponse.isPending}
            approving={approveResponse.isPending}
            reAuditing={reAuditResponse.isPending || batch.isPending}
          />
        ))}
      </div>
    </main>
  );
}

// ─── Response Row ────────────────────────────────────────────────────────────

function ResponseRow({
  r, selection, onReject, onApprove, onReAudit, rejecting, approving, reAuditing,
}: {
  r: SuspiciousResponse;
  selection: React.ReactNode;
  onReject: (reason: string) => void;
  onApprove: () => void;
  onReAudit: () => void;
  rejecting: boolean;
  approving: boolean;
  reAuditing: boolean;
}) {
  const [confirmReject, setConfirmReject] = useState(false);
  const [reason, setReason] = useState('');
  const busy = rejecting || approving || reAuditing;
  const canReview = !r.manuallyApproved && (r.status === 'pending_review' || (r.surveyType !== 'mutual' && r.status === 'submitted'));
  const [aiOpen, setAiOpen] = useState(false);
  const { data: ai, isLoading: aiLoading, error: aiError } = useResponseAiAnalysis(r.id, aiOpen);

  return (
    <div role="group" aria-label={r.surveyTitle} className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0 md:flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {selection}
            {r.surveyType === 'mutual' && <Pill tone="neutral">互惠配對</Pill>}
            {r.auditState === 'running' && <Pill tone="neutral">審核中</Pill>}
            {r.auditState === 'ready' && <Pill tone="neutral">等待審核</Pill>}
            {r.auditState === 'retry' && <Pill tone="amber">等待重試</Pill>}
            {r.auditState === 'manual' && r.status === 'pending_review' && <Pill tone="amber">重試已達上限</Pill>}
            <p className="w-full text-sm font-medium [overflow-wrap:anywhere] md:w-auto">{r.surveyTitle}</p>
            {r.stalled && !r.auditState ? <Pill tone="amber">審核逾時</Pill> : <ScoreBadge score={r.antiCheatScore} />}
            {(r.manuallyApproved || r.status === 'rewarded') && <Pill tone="neutral">已複核通過</Pill>}
            {r.status === 'rejected' && <Pill tone="neutral">已拒絕</Pill>}
            {r.status === 'pending_review' && <Pill tone="amber">待人工審核</Pill>}
          </div>

          <ReviewEvidence review={r} />
          {r.surveyType === 'mutual' && r.status === 'pending_review' && (
            <p className="mt-2 text-sm text-muted-foreground">核准後更新互惠進度，退件會取消配對。已結束的配對僅記錄複核結果。</p>
          )}

          <p className="mt-2 text-xs text-muted-foreground">
            填答時長 {formatDuration(r.fillDurationSeconds)} · 提交於 {new Date(r.submittedAt).toLocaleString('zh-TW')}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 [&>button]:min-h-11 md:flex md:shrink-0 md:items-center md:[&>button]:min-h-9">
          <AiToggleButton open={aiOpen} onClick={() => setAiOpen((v) => !v)} label="AI 分析" />
          {canQueue(r) && !confirmReject && (
            <GhostButton onClick={onReAudit} disabled={busy}>重新審核</GhostButton>
          )}
          {canReview && !confirmReject && (
            <DangerButton onClick={() => setConfirmReject(true)} disabled={busy}>標記無效</DangerButton>
          )}
          {r.status === 'pending_review' && !confirmReject && (
            <PrimaryButton onClick={onApprove} disabled={busy}>核准有效</PrimaryButton>
          )}
        </div>
      </div>

      {canReview && confirmReject && (
        <div className="mt-4 space-y-2 border-t border-border pt-3">
          <label className="block text-sm font-medium">
            退件原因（填答者可見）
            <textarea aria-label="退件原因（填答者可見）"
              className="mt-2 block w-full rounded-lg border border-input bg-background p-3 text-base"
              value={reason} onChange={event => setReason(event.target.value)}
              maxLength={500} rows={3} placeholder="請說明具體依據，至少 5 字，請勿填寫個資"
            />
          </label>
          <div className="flex flex-wrap items-center justify-end gap-2 [&>button]:min-h-11">
            <span className="mr-auto text-xs text-muted-foreground">{reason.trim().length} / 500</span>
            <GhostButton disabled={busy} onClick={() => { setConfirmReject(false); setReason(''); }}>取消</GhostButton>
            <DangerButton disabled={busy || reason.trim().length < 5} onClick={() => onReject(reason.trim())}>
              {rejecting ? '處理中…' : '確認退件'}
            </DangerButton>
          </div>
        </div>
      )}

      {aiOpen && (
        <AiPanel>
          {aiLoading && <AiSkeleton label="AI 分析中…（通常 15-30 秒）" />}
          {aiError && <AiError />}
          {ai && (
            <div className="space-y-3 [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-center gap-3">
                <AiPanelLabel>AI 分析 {ai.model?.toUpperCase()}</AiPanelLabel>
                <SeverityBadge severity={ai.severity} />
                <RecommendationBadge recommendation={ai.recommendation} />
              </div>

              <AiPara>{ai.reasoning}</AiPara>

              {ai.signals.length > 0 && (
                <div>
                  <AiSubLabel>具體訊號</AiSubLabel>
                  <FlagList items={ai.signals} tone="amber" />
                </div>
              )}

              {ai.recommendationReason && (
                <div>
                  <AiSubLabel>處置建議</AiSubLabel>
                  <AiPara>{ai.recommendationReason}</AiPara>
                </div>
              )}

              <AiDisclaimer />
            </div>
          )}
        </AiPanel>
      )}
    </div>
  );
}

function SeverityBadge({ severity }: { severity: 'low' | 'medium' | 'high' }) {
  const cfg = {
    low: { label: '輕度可疑', tone: 'neutral' as const },
    medium: { label: '中度可疑', tone: 'amber' as const },
    high: { label: '嚴重可疑', tone: 'red' as const },
  }[severity];
  return <Pill tone={cfg.tone}>{cfg.label}</Pill>;
}

function RecommendationBadge({ recommendation }: { recommendation: 'reject' | 'review_more' | 'accept' }) {
  const cfg = {
    reject: { label: '建議拒絕', tone: 'red' as const },
    review_more: { label: '需查更多', tone: 'amber' as const },
    accept: { label: '可接受', tone: 'green' as const },
  }[recommendation];
  return <Pill tone={cfg.tone}>→ {cfg.label}</Pill>;
}
