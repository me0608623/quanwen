export type ServiceData = {
  samples: number;
  rssMiB: number | null;
  waiting: number | null;
  alerts: string[];
  jobs: { late: number; manual: number; recovered: number } | null;
};

const WARNINGS: Record<string, string> = {
  high: '記憶體用量偏高',
  growing: '記憶體用量持續上升',
  connection: '資料庫連線不穩',
  congested: '連線池壅塞',
  queue: '工作佇列異常',
};

export function ServiceStatus({ data }: { data: ServiceData }) {
  const warmup = data.samples < 30;
  const jobs = data.jobs;
  const value = (n: number | null) => (n === null ? '—' : String(n));
  return (
    <section aria-labelledby="service-status-title" className="rounded-lg border border-[#224b46]/30 bg-[#fffff0] p-4 text-sm text-[#224b46]">
      <h2 id="service-status-title" className="text-base font-semibold">服務狀態</h2>
      <div className="mt-2 grid gap-1 sm:grid-cols-2">
        <p>RSS：{data.rssMiB === null ? '—' : `${data.rssMiB} MiB`}</p>
        <p>連線池等待：{value(data.waiting)}</p>
        <p>近 24 小時恢復：{jobs ? jobs.recovered : '工作狀態暫缺'}</p>
        <p>延遲逾 15 分鐘：{jobs ? jobs.late : '工作狀態暫缺'}</p>
        <p>待人工處理：{jobs ? jobs.manual : '工作狀態暫缺'}</p>
      </div>
      {warmup && <p className="mt-2">30 分鐘觀察中，累積足夠樣本後再判斷記憶體趨勢。</p>}
      {data.alerts.length > 0 && (
        <ul aria-label="警示" className="mt-2 list-disc pl-5">
          {data.alerts.map((id) => (
            <li key={id}>{WARNINGS[id] ?? '狀態不明，請稍後查看'}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
