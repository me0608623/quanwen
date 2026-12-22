'use client';

import Link from 'next/link';
import { ReviewEvidence } from '@/components/admin/review-evidence';
import { useState } from 'react';
import {
  useAdminAppeals,
  useApproveAppeal,
  useDismissAppeal,
  AdminAppealRow,
} from '@/hooks/use-admin';
import { extractApiError } from '@/lib/extract-error';
import { useAppToast } from '@/components/ui/app-toast';

type StatusFilter = 'pending' | 'approved' | 'dismissed';

export default function AdminAppealsPage() {
  const [status, setStatus] = useState<StatusFilter>('pending');
  const { data: appeals = [], isLoading, isError, refetch } = useAdminAppeals(status);
  const approve = useApproveAppeal();
  const dismiss = useDismissAppeal();
  const [target, setTarget] = useState<{ row: AdminAppealRow; action: 'approve' | 'dismiss' } | null>(null);
  const [note, setNote] = useState('');
  const { showToast, toastNode } = useAppToast();

  const handleSubmit = async () => {
    if (!target) return;
    try {
      if (target.action === 'approve') {
        const result = await approve.mutateAsync({ id: target.row.id, adminNote: note.trim() || undefined });
        showToast(result.message, 'success');
      } else {
        if (note.trim().length < 5) {
          showToast('駁回需附說明（至少 5 字）', 'error');
          return;
        }
        await dismiss.mutateAsync({ id: target.row.id, adminNote: note.trim() });
        showToast('已駁回申訴', 'success');
      }
      setTarget(null);
      setNote('');
    } catch (err) {
      showToast(extractApiError(err, '處理失敗'), 'error');
    }
  };

  return (
    <main className="mx-auto max-w-5xl px-4 py-10 space-y-6">
      {toastNode}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">申訴管理</h1>
        <Link href="/dashboard/external" className="text-sm font-semibold underline">外部問卷複核與申訴</Link>
        <div className="flex gap-1 rounded-lg border border-border bg-card p-1">
          {(['pending', 'approved', 'dismissed'] as StatusFilter[]).map((s) => (
            <button
              key={s}
              aria-pressed={status === s}
              onClick={() => setStatus(s)}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                status === s
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-muted'
              }`}
            >
              {s === 'pending' ? '待處理' : s === 'approved' ? '已通過' : '已駁回'}
            </button>
          ))}
        </div>
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">載入中…</p>}
      {isError && <p role="alert">無法取得申訴清單。<button className="underline" onClick={() => refetch()}>重試</button></p>}
      {!isLoading && !isError && appeals.length === 0 && (
        <p className="rounded-lg border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          目前沒有{status === 'pending' ? '待處理' : status === 'approved' ? '已通過' : '已駁回'}的申訴
        </p>
      )}

      <div className="space-y-3">
        {appeals.map((a) => (
          <div key={a.id} className="rounded-lg border border-border bg-card p-4 space-y-3 [overflow-wrap:anywhere]">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-base font-semibold">{a.surveyTitle}</p>
                <p className="text-xs text-muted-foreground">
                  申訴於 {new Date(a.createdAt).toLocaleString('zh-TW')}
                  {a.fillDurationSeconds != null && ` · 填答 ${a.fillDurationSeconds} 秒`}
                  {' · '}{a.responseId.slice(0, 8)}
                  {a.rewardMode === 'lottery'
                    ? ` · 抽獎：${a.lotteryPrize ?? '未命名獎品'}`
                    : ` · 獎勵 ${a.rewardPoints} 問幣`}
                </p>
              </div>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${
                a.status === 'approved' ? 'bg-green-100 text-green-700' :
                a.status === 'dismissed' ? 'bg-red-100 text-red-700' :
                'bg-amber-100 text-amber-700'
              }`}>
                {a.status === 'pending' ? '待處理' : a.status === 'approved' ? '已通過' : '已駁回'}
              </span>
            </div>

            <ReviewEvidence review={a} />
            <div className="rounded bg-slate-50 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1">申訴理由</p>
              <p className="text-sm text-slate-700 whitespace-pre-wrap">{a.reason}</p>
            </div>

            {a.adminNote && (
              <div className="rounded bg-blue-50 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-blue-700 mb-1">複核說明</p>
                <p className="text-sm text-slate-700">{a.adminNote}</p>
              </div>
            )}

            {a.resolvedAt && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>複核於 {new Date(a.resolvedAt).toLocaleString('zh-TW')}</span>
                {a.rewardStatus === 'paid' && <strong className="text-emerald-700">{a.rewardPoints} 問幣已入帳</strong>}
                {a.rewardStatus === 'pending' && (
                  <Link href="/admin/responses" className="font-semibold text-amber-800 underline">
                    {a.rewardPoints} 問幣待入帳 · 前往補發清單
                  </Link>
                )}
                {a.status === 'approved' && a.rewardMode === 'lottery' && <strong>已恢復抽獎資格</strong>}
              </div>
            )}

            {a.status === 'pending' && (
              <div className="flex flex-wrap justify-end gap-2 pt-1 [&>button]:min-h-11">
                <button
                  onClick={() => { setTarget({ row: a, action: 'dismiss' }); setNote(''); }}
                  className="rounded border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50"
                >
                  駁回
                </button>
                <button
                  onClick={() => { setTarget({ row: a, action: 'approve' }); setNote(''); }}
                  className="rounded bg-green-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-700"
                >
                  {a.rewardMode === 'lottery'
                    ? '恢復抽獎資格'
                    : a.rewardPoints > 0 ? `通過並補發 ${a.rewardPoints} 問幣` : '通過申訴'}
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      {target && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="appeal-review" className="max-h-[90dvh] w-full max-w-md overflow-auto rounded-xl bg-card p-5 shadow-xl">
            <h3 id="appeal-review" className="text-base font-bold">
              {target.action === 'approve' ? '通過申訴' : '駁回申訴'}
            </h3>
            <p className="mt-1 text-xs text-slate-500 truncate">{target.row.surveyTitle}</p>
            <label htmlFor="review-note" className="mt-3 block text-sm">複核說明（填答者可見）</label>
            <textarea id="review-note" aria-label="複核說明（填答者可見）"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={target.action === 'approve' ? '備註（可選，留空也可）' : '請說明駁回原因（至少 5 字）'}
              rows={3}
              maxLength={500}
              className="mt-1 w-full resize-none rounded border border-input bg-background px-3 py-2 text-base focus:outline-none focus:ring-2 focus:ring-primary"
            />
            {target.action === 'approve' && (
              <p className="mt-1 text-sm text-muted-foreground">
                {target.row.rewardMode === 'lottery'
                  ? '通過後將恢復抽獎資格。'
                  : target.row.rewardPoints > 0
                    ? `通過後將補發 ${target.row.rewardPoints} 問幣。若預算不足，會列入待補發清單。`
                    : '通過後將恢復填答資格。'}
              </p>
            )}
            <div className="mt-3 flex justify-end gap-2 [&>button]:min-h-11">
              <button
                disabled={approve.isPending || dismiss.isPending}
                onClick={() => { setTarget(null); setNote(''); }}
                className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                onClick={handleSubmit}
                disabled={approve.isPending || dismiss.isPending || (target.action === 'dismiss' && note.trim().length < 5)}
                className={`rounded px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 ${
                  target.action === 'approve' ? 'bg-green-600 hover:bg-green-700' : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {(approve.isPending || dismiss.isPending) ? '處理中…' : '確認'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
