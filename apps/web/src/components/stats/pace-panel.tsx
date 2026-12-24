import { responsePace, weakItems } from '@/lib/response-pace'

interface PacePanelProps {
  trend: { count: number }[]
  total: number
  target: number
  items: {
    eligibleCount?: number
    totalAnswers: number
    blankCount?: number
    excludeFromInsights?: boolean
  }[]
  active: boolean
}

export function PacePanel({ trend, total, target, items, active }: PacePanelProps) {
  const pace = responsePace(trend, target, total)
  const weak = weakItems(items)
  const reached = target > 0 && total >= target

  return (
    <section
      aria-label="回收進度與漏答提醒"
      className="rounded-lg border border-teal-900/20 bg-[#fdf8ee] p-4 text-sm text-teal-950 md:p-6"
    >
      <div className={weak.length ? 'grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-6' : ''}>
        <div>
          <h3 className="mb-2 text-base font-semibold text-teal-900">回收進度</h3>
          {reached ? (
            <p className="text-teal-900">已達目標，共回收 {total} 份，感謝每位填答者。</p>
          ) : pace ? (
            <>
              <p className="mb-1">
                距離目標尚需 <span className="font-semibold">{pace.remaining}</span> 份
              </p>
              <p className="mb-1">
                過去七個完整日共回收 <span className="font-semibold">{pace.week}</span> 份有效回覆（不含今日）
              </p>
              {active && pace.days && pace.days > 0 ? (
                <p>若維持相同步調，預估約 {pace.days} 天可達目標。</p>
              ) : active ? (
                <p>資料尚少，暫無法推估完成日。</p>
              ) : (
                <p>問卷目前未開放回收，暫不提供完成日推估。</p>
              )}
            </>
          ) : (
            <p>目前資料不足，暫無法計算回收進度。</p>
          )}
        </div>
        {weak.length > 0 && (
          <div>
            <h3 className="mb-2 text-base font-semibold text-teal-900">漏答較多的題目</h3>
            <ul className="space-y-2">
              {weak.map((item) => (
                <li key={item.index}>
                  <p>
                    第 {item.index + 1} 題 漏答 {item.blank} / {item.eligible}（
                    {Math.round((item.blank / item.eligible) * 100)}%）
                  </p>
                  <p className="text-xs text-teal-800">建議檢視題目表述是否清晰，必要時調整選項或說明。</p>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-teal-800">
              判定標準為適用填答至少 10 份且漏答比例達 20%，跳過此題的答卷不計入分母。這些是已交卷的空白回答，無法判定受訪者在哪一題離開。
            </p>
          </div>
        )}
      </div>
    </section>
  )
}
