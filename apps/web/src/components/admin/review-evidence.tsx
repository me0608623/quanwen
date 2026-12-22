import type { ReviewSignals } from '@/hooks/use-admin';

export function ReviewEvidence({ review }: { review: ReviewSignals }) {
  const { qualityScore, behaviorScore, attentionCheck, llmScore, llmModel, llmReasoning, llmEvidence, suspiciousFlags } = review;
  return (
    <div className="mt-2 space-y-2 text-xs leading-5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap gap-x-4 text-muted-foreground">
        <span>品質分 {qualityScore ?? '尚無評分'}</span>
        {behaviorScore != null && <span>行為分 {behaviorScore}</span>}
        {attentionCheck != null && <span>檢核題正確率 {attentionCheck}%</span>}
        {llmScore != null && <span>AI 複評 {llmScore} 分 {llmModel}</span>}
      </div>
      {review.secondReview && <p className="rounded-md bg-muted px-3 py-2">
        獨立複核 · {review.secondReview.model}　{{
          confirmed:'同意退件', disagreed:'意見不同，需人工確認', insufficient:'佐證不足，需人工確認',
          unavailable:'未取得第二份判定，需人工確認',
        }[review.secondReview.outcome]}
      </p>}
      {!!suspiciousFlags?.length && (
        <ul className="space-y-1 border-l-2 border-amber-400 pl-3">
          {suspiciousFlags.map((flag, i) => <li key={i}>{flag}</li>)}
        </ul>
      )}
      {(llmReasoning || !!llmEvidence?.length) && (
        <details className="rounded-md bg-muted/50 px-3 py-2">
          <summary className="cursor-pointer font-medium">AI 判斷依據（僅供參考）</summary>
          {llmReasoning && <p className="mt-1">{llmReasoning}</p>}
          <ul className="list-disc pl-4">{llmEvidence?.map((text, i) => <li key={i}>{text}</li>)}</ul>
        </details>
      )}
    </div>
  );
}
