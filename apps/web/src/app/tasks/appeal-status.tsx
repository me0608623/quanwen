import type { MyAppealRecord, MyResponseRecord } from '@/hooks/use-responses';

export function AppealStatus({ response, appeal, ready, onAppeal }: {
  response: MyResponseRecord;
  appeal?: MyAppealRecord;
  ready: boolean;
  onAppeal: () => void;
}) {
  const rejected = response.status === 'rejected';
  if (!rejected && !appeal && response.status !== 'pending_review') return null;
  const reasons = [...new Set([...(response.suspiciousFlags ?? []), ...(response.qualityBreakdown?.flags ?? [])])];
  const manual = reasons.find(reason => reason.startsWith('人工複核：'));
  const approved = appeal?.status === 'approved';
  return (
    <div className="mt-2 space-y-2 text-xs leading-5 [overflow-wrap:anywhere]">
      {!approved && (manual || reasons.length > 0) && (
        <p className="text-muted-foreground">{manual ?? reasons.slice(0, 3).join('、')}</p>
      )}
      {appeal ? (
        <div className="rounded-lg bg-muted/50 p-3">
          <p className="font-semibold">
            {approved ? '申訴已通過' : appeal.status === 'pending' ? '申訴處理中' : '申訴已駁回'}
          </p>
          <p className="text-muted-foreground">
            {appeal.resolvedAt ? '複核於' : '申訴於'} {new Date(appeal.resolvedAt ?? appeal.createdAt).toLocaleString('zh-TW')}
          </p>
          {appeal.adminNote && <p className="mt-1 whitespace-pre-wrap">複核說明　{appeal.adminNote}</p>}
          {approved && response.rewardStatus === 'pending' && <p>已列入補發清單，入帳後可在錢包查看。</p>}
          <details className="mt-1">
            <summary className="cursor-pointer text-muted-foreground">我的申訴理由</summary>
            <p className="whitespace-pre-wrap">{appeal.reason}</p>
          </details>
        </div>
      ) : rejected && ready && (
        <button type="button" onClick={onAppeal}
          className="min-h-11 rounded-lg border border-[#126b8a] px-4 text-sm font-medium text-[#126b8a] hover:bg-[#126b8a]/5">
          我要申訴
        </button>
      )}
    </div>
  );
}
