type Item = {
  title: string;
  questionId: string;
  totalAnswers: number;
  type: string;
  excludeFromInsights?: boolean;
  averageRating?: number | null;
  npsScore?: number | null;
  optionCounts?: { label: string; count: number }[];
};

export function EvidenceBrief({ items, total }: { items: Item[]; total: number }) {
  const lines = items.flatMap((q, i) => {
    if (q.excludeFromInsights || q.totalAnswers < 3) return [];
    const n = q.totalAnswers;
    const options = q.type === 'single_choice' && q.optionCounts;
    const first = options && [...options].sort((a, b) => b.count - a.count)[0];
    let finding = '';
    if (q.npsScore != null) finding = 'NPS 為 ' + q.npsScore.toFixed(1);
    else if (q.averageRating != null) finding = '平均 ' + q.averageRating.toFixed(2) + ' 分';
    else if (first && first.count > 0 && first.count <= n) {
      const tied = options && options.filter((o) => o.count === first.count).length > 1;
      finding =
        '「' +
        first.label +
        '」' +
        (tied ? '並列' : '') +
        '最多，' +
        first.count +
        ' / ' +
        n +
        ' 人（' +
        ((100 * first.count) / n).toFixed(1) +
        '%）';
    }
    return finding ? [{ id: q.questionId, title: q.title, num: i + 1, n, finding }] : [];
  });
  return (
    <section
      aria-label="回覆摘要"
      className="rounded-xl border border-teal-900/20 bg-white p-5 text-sm text-teal-950"
    >
      <h3 className="text-lg font-semibold">回覆摘要</h3>
      <p className="mb-3 text-xs leading-5">
        依 {total} 份答卷的逐題統計直接產生，每題分母只計有效作答。
        {total < 30 ? '樣本少於 30 份，請勿推論至全體。' : ''}
      </p>
      {!lines.length && <p>單選、評分或 NPS 題累積至少 3 筆有效作答後，即可查看摘要。</p>}
      {lines.length > 0 && (
        <ol className="divide-y">
          {lines.slice(0, 5).map((l) => (
            <li key={l.id} className="break-words py-2">
              <p className="text-xs">
                第 {l.num} 題 · {l.title} · n = {l.n}
              </p>
              <strong>{l.finding}</strong>
            </li>
          ))}
        </ol>
      )}
      {lines.length > 5 && <p className="text-xs">依題序列出前 5 題，其餘請查看逐題統計。</p>}
    </section>
  );
}
