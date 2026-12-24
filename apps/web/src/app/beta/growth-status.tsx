export type GrowthData = {
  since: string; until: string; firstDay: string;
  retention: ({ eligible: number; returned: number } | null)[];
  distribution: { surveys: number; underserved: number; topShare: number | null; alert: boolean } | null;
  arms: { arm: 'A' | 'B'; members: number; seen: number; clicks: number; valid: number }[];
};
const pct = (n: number, d: number): string => (d > 0 ? `${((n / d) * 100).toFixed(1)}%` : '樣本不足');
export function GrowthStatus({ data }: { data: GrowthData }) {
  const rates = [0, 1, 2].map((i) => data.retention[i] ?? null);
  const showArms = data.arms.length === 2 && data.arms.every((a) => a.members >= 5);
  return (
    <details className="rounded-xl border border-[#224b46]/40 bg-[#faf3e3] text-[#224b46]">
      <summary className="min-h-[44px] cursor-pointer px-4 py-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-[#224b46]">媒合與留存</summary>
      <div className="space-y-3 px-4 pb-4 text-sm">
        <p>首次有效填答日期為 {data.since} 至 {data.until}。依台北日期計算第 1、7、30 天再次有效交卷的人數，只計入觀察日已結束的填答者。</p>
        <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {['D1', 'D7', 'D30'].map((label, i) => {
            const r = rates[i];
            return (
              <div key={label} className="rounded-lg bg-white/70 p-2">
                <dt className="text-xs opacity-80">{label} 有效回流率</dt>
                <dd className="font-medium">{r && r.eligible >= 5 ? `${pct(r.returned, r.eligible)}（${r.returned}/${r.eligible}）` : '樣本不足'}</dd>
              </div>
            );
          })}
        </dl>
        {data.distribution && (
          <div className="rounded-lg bg-white/70 p-2">
            <p className="font-medium">7天推薦曝光分佈（{data.distribution.surveys} 份問卷）</p>
            <p>曝光最高的前 20% 問卷占 {data.distribution.topShare === null ? '樣本不足' : pct(data.distribution.topShare, 1)}</p>
            <p>曝光不足 5 次的問卷有 {data.distribution.underserved} 份</p>
            {data.distribution.alert && <p role="alert" className="font-semibold text-red-700">曝光集中警告，請檢查低曝光問卷的受眾條件。</p>}
          </div>
        )}
        <p>自 {data.firstDay} 起比較兩組，採近 30 天資料並排除最近 3 日。點擊後 24 小時內有效交卷，歸入最後一次點擊。</p>
        {!showArms && <p>每組至少需要 5 位看過推薦的填答者。</p>}
        {showArms && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {data.arms.map((a) => (
              <div key={a.arm} className="rounded-lg bg-white/70 p-2">
                <p className="font-medium">{a.arm === 'A' ? 'A 原排序' : 'B 優先低曝光急件'}（自 {data.firstDay} 起，{a.members} 人）</p>
                <p>曝光 {a.seen} 次，點擊率 {pct(a.clicks, a.seen)}（{a.clicks}/{a.seen}）</p>
                <p>有效交卷率 {pct(a.valid, a.seen)}（{a.valid}/{a.seen}）</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </details>
  );
}
