import { QualityNext } from "./quality-next";

export type Score = {
  n: number; precision: number | null; recall: number | null; f1: number | null;
  falsePositive: number | null; miss: number | null; coverage: number | null;
};
export type QualityData = {
  issues?: string[];
  riskUpper?: number | null; total: number; common: number; comparison: (Score & { name: string })[];
  blind: Score; reviewed: Score | null; pending: number; resolved: number; eligible: boolean;
};

const pct = (v: number | null): string => (v === null ? "—" : `${(v * 100).toFixed(1)}%`);
const dim = "text-emerald-100/70";

function Card({ title, s }: { title: string; s: Score }) {
  const rows: [string, string][] = [
    ["退件精確率 Precision", pct(s.precision)], ["召回率 Recall", pct(s.recall)], ["F1", pct(s.f1)],
    ["誤退率", pct(s.falsePositive)], ["漏放率", pct(s.miss)], ["自動判定率", pct(s.coverage)], ["樣本數", String(s.n)],
  ];
  return (
    <div className="min-w-0 rounded border border-emerald-100/15 bg-white/5 p-2">
      <h3 className="truncate font-medium">{title}</h3>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 leading-5">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className={dim}>{k}</dt>
            <dd className="min-w-0 break-words tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function QualityStatus({ data }: { data: QualityData }) {
  return (
    <section className="max-w-full overflow-hidden rounded-lg border border-emerald-900/40 bg-[#224b46] text-sm text-emerald-50 shadow-sm">
      <details>
        <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium">審核品質</summary>
        <div className="space-y-2 px-4 pb-3">
          <p>獨立合成驗證（與評估相同案例）{data.common}/{data.total}</p>
          <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            {data.comparison.map((m) => <Card key={m.name} title={m.name} s={m} />)}
            <Card title="人工盲評" s={data.blind} />
            {data.reviewed && data.reviewed.n >= 5 && <Card title="近30天人工複核" s={data.reviewed} />}
          </div>
          <p>申訴待處理 {data.pending}，已結案 {data.resolved}</p>
          <p>已複核自動判定的誤退率上限（單側 95%）{pct(data.riskUpper ?? null)}，評估門檻低於 3%。</p>
          <p className="font-medium">{data.eligible ? "具備評估資格" : "維持人工複核"}</p>
          <QualityNext issues={data.issues} eligible={data.eligible} />
          <p className={dim}>誤退率以有效樣本為分母。轉人工會降低自動判定率，不算漏放。人工複核須滿 5 筆才顯示，樣本可能偏向爭議案件。破折號表示樣本不足。</p>
        </div>
      </details>
    </section>
  );
}
