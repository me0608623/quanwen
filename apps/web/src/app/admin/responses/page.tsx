'use client';

import { ReviewEvidence } from '@/components/admin/review-evidence';
import type { SuspiciousResponse } from '@/hooks/use-admin';
import { useState } from 'react';
import {
  useApproveResponse,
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

      {backlog.isError && <p role="alert">無法取得待補發清單，請重新整理。</p>}
      {!!backlog.data?.length && (
        <section className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-slate-900">
          <h2 className="text-base font-semibold">問幣待補發</h2>
          <p className="mt-1 text-sm">僅列出審核已通過、尚未入帳的固定獎勵。每次顯示最早的 100 筆。</p>
          {backlog.data.map(item => (
            <div key={item.id} className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-amber-200 pt-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium [overflow-wrap:anywhere]">{item.surveyTitle}</p>
                <p className="text-xs leading-5 text-slate-600">
                  {item.status === 'pending' ? '待入帳' : item.status === 'failed' ? '發放失敗' : '尚無入帳紀錄'}
                  {' · '}{item.submittedAt && new Date(item.submittedAt).toLocaleString('zh-TW')} · {item.id.slice(0, 8)}
                </p>
              </div>
              <PrimaryButton disabled={retryReward.isPending} onClick={async () => {
                if (!window.confirm(`確認為這份填答補發 ${item.amount} 問幣？`)) return;
                try {
                  const result = await retryReward.mutateAsync(item.id);
                  showToast(result.message, 'success');
                } catch (error) { showToast(extractApiError(error, '補發失敗'), 'error'); }
              }}>補發 {item.amount} 問幣</PrimaryButton>
            </div>
          ))}
        </section>
      )}

      {isLoading && <RowsSkeleton rows={4} />}

      {isError && <p role="alert">無法取得複核清單。<button onClick={() => refetch()} className="underline">重試</button></p>}
      {!isLoading && !isError && responses.length === 0 && <EmptyState>目前沒有可疑填答</EmptyState>}

      <div className="space-y-3">
        {responses.map((r) => (
          <ResponseRow
            key={r.id}
            r={r}
            onReject={reason => handleReject(r.id, reason)}
            onApprove={() => handleApprove(r.id)}
            onReAudit={() => handleReAudit(r.id)}
            rejecting={rejectResponse.isPending}
            approving={approveResponse.isPending}
            reAuditing={reAuditResponse.isPending}
          />
        ))}
      </div>
    </main>
  );
}

// ─── Response Row ────────────────────────────────────────────────────────────

function ResponseRow({
  r, onReject, onApprove, onReAudit, rejecting, approving, reAuditing,
}: {
  r: SuspiciousResponse;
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
  const canReview = !r.manuallyApproved && (r.status === 'pending_review' || r.status === 'submitted');
  const [aiOpen, setAiOpen] = useState(false);
  const { data: ai, isLoading: aiLoading, error: aiError } = useResponseAiAnalysis(r.id, aiOpen);

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0 md:flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="w-full text-sm font-medium [overflow-wrap:anywhere] md:w-auto">{r.surveyTitle}</p>
            {r.stalled ? <Pill tone="amber">審核逾時</Pill> : <ScoreBadge score={r.antiCheatScore} />}
            {(r.manuallyApproved || r.status === 'rewarded') && <Pill tone="neutral">已複核通過</Pill>}
            {r.status === 'rejected' && <Pill tone="neutral">已拒絕</Pill>}
            {r.status === 'pending_review' && <Pill tone="amber">待人工審核</Pill>}
          </div>

          <ReviewEvidence review={r} />

          <p className="mt-2 text-xs text-muted-foreground">
            填答時長 {formatDuration(r.fillDurationSeconds)} · 提交於 {new Date(r.submittedAt).toLocaleString('zh-TW')}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 [&>button]:min-h-11 md:flex md:shrink-0 md:items-center md:[&>button]:min-h-9">
          <AiToggleButton open={aiOpen} onClick={() => setAiOpen((v) => !v)} label="AI 分析" />
          {canReview && !confirmReject && (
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
