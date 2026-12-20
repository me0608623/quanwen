import type { MyResponseRecord } from '@/hooks/use-responses';
import { SURVEY_MODELS } from '@/lib/survey-models';

/** 品質審核扣分明細（被拒/可疑填答的透明化說明） */
export function QualityBreakdownDetail({ breakdown, status, statusLabel, hasAppeal }: {
  breakdown: MyResponseRecord['qualityBreakdown'];
  hasAppeal?: boolean;
  status: string;
  statusLabel: string;
}) {
  if (!breakdown) return null;
  const s = breakdown.signalScores;
  const { behaviorScore, llmScore, llmModel } = breakdown;
  const model = llmModel === 'glm-4.7-flash' || llmModel === 'glm-4.5-flash' ? SURVEY_MODELS[llmModel] : null;
  const rows: Array<{ label: string; score: number | null | undefined; hint: string }> = [
    { label: '填答時間', score: s?.timing, hint: '過快或過慢都會扣分' },
    { label: '注意力檢核', score: s?.attentionCheck, hint: '檢核題答錯會大幅扣分' },
    { label: '前後一致性', score: s?.reverseConsistency, hint: '相似題答案互相矛盾會扣分' },
    { label: '文字回答品質', score: s?.textQuality, hint: '開放題太短、無關或像複製貼上會扣分' },
    { label: '選項作答模式', score: s?.choicePattern, hint: '全選同一選項、規律亂點會扣分' },
  ];
  return (
    <div className="mt-2 rounded-lg border border-border bg-muted/30 p-3 text-xs space-y-1.5">
      {rows.map((row) => (
        <div key={row.label} className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground" title={row.hint}>{row.label}</span>
          {row.score === null || row.score === undefined ? (
            <span className="text-muted-foreground">不適用</span>
          ) : (
            <span className={`font-semibold ${row.score < 50 ? 'text-red-600' : row.score < 80 ? 'text-amber-700' : 'text-emerald-700'}`}>
              {row.score} 分
            </span>
          )}
        </div>
      ))}
      {breakdown.llmRequestedModel === 'glm-4.7-flash' && breakdown.llmModel === 'glm-4.5-flash' && (
        <p className="text-xs text-teal-800">本次 AI 複評已自動改用免費 GLM-4.5-Flash。</p>
      )}
      {/* The model can recommend approval even when the combined score requires manual review. */}
      {typeof llmScore === 'number' && (
        <p className="border-t border-border pt-1.5 text-muted-foreground">
          {typeof behaviorScore === 'number' && <>行為評分 {behaviorScore} 分 · </>}
          AI 複評{model && '（' + model + '）'} {llmScore} 分
        </p>
      )}
      {s?.attentionCheck != null && s.attentionCheck < 100 && (
        <p className="text-muted-foreground">有注意力檢核題答錯，已納入品質評分。</p>
      )}
      <p className="border-t border-border pt-1.5 font-medium">
        綜合品質分 {breakdown.finalScore} · {statusLabel}
      </p>
      {status === 'pending_review' && <p>請等待人工審核完成，結果會更新在填答紀錄。</p>}
      {status === 'rejected' && !hasAppeal && <p>若對結果有疑問，可透過「我要申訴」申請人工複審。</p>}
    </div>
  );
}
