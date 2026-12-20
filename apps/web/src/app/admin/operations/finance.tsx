import Link from 'next/link';

const labels = {
  survey: '一般問卷',
  rush: '超急問卷',
  pool: '抽獎託管',
  referral: '好友推薦',
  other: '其他',
};
type Line = { model: keyof typeof labels; fees: number; rewards: number; returned: number; subsidy: number };
export type Finance = {
  models: Line[];
  adPoints: number;
  subscriptionPoints: number;
  issuedPoints: number;
  deposits: number;
  depositReturns: number;
  vouchers: number;
  adjustments: number;
  incomplete: number;
};
const fmt = (v: number) => v.toLocaleString('zh-TW');
const shell = 'rounded-xl border border-slate-200 bg-white p-4 sm:p-5';
export function FinanceReport({ data: d }: { data: Finance }) {
  const rows = (Object.keys(labels) as Line['model'][]).map(
    (model) =>
      d.models.find((row) => row.model === model) ?? { model, fees: 0, rewards: 0, subsidy: 0, returned: 0 },
  );
  const total = rows.reduce(
    (a, b) => ({
      fees: a.fees + b.fees,
      subsidy: a.subsidy + b.subsidy,
      rewards: a.rewards + b.rewards,
      returned: a.returned + b.returned,
    }),
    { fees: 0, subsidy: 0, rewards: 0, returned: 0 },
  );
  const margin = total.fees - total.subsidy;
  return (
    <section className="space-y-4">
      <div className={shell}>
        <h2 className="text-lg font-bold">營收與成本分析</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          依期間內成功入帳的分錄計算。問幣淨貢獻為手續費扣除超急保證補貼與推薦獎勵。未計入伺服器、AI、金流費用或其他外部支出。
        </p>
        {!!d.incomplete && (
          <p role="alert" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            有 {d.incomplete} 筆成功交易缺少分錄或借貸不平，數字暫供參考。
            <Link className="underline" href="/admin/reconciliation">
              查看對帳
            </Link>
          </p>
        )}
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {(
            [
              ['手續費收入', total.fees],
              ['平台補貼', total.subsidy],
              ['問幣淨貢獻', margin],
            ] as const
          ).map(([key, v]) => (
            <div
              key={key}
              className={
                'rounded-lg p-4 ' + (v < 0 ? 'bg-amber-50 text-amber-950' : 'bg-teal-50 text-teal-950')
              }
            >
              <p className="text-sm">{key}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums">
                {fmt(v)} <span className="text-sm font-normal">問幣</span>
              </p>
            </div>
          ))}
        </div>
        <div className="mt-3 divide-y">
          {rows.map((row) => (
            <div key={row.model} className="grid gap-2 py-3 text-sm sm:grid-cols-[9rem_1fr]">
              <div>
                <h3 className="inline font-semibold sm:block">{labels[row.model]}</h3>{' '}
                <span className="text-xs">淨貢獻 {fmt(row.fees - row.subsidy)}</span>
              </div>
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(
                  [
                    ['手續費', row.fees],
                    ['獎勵發放', row.rewards],
                    ['未用額退回', row.returned],
                    ['平台補貼', row.subsidy],
                  ] as const
                ).map(([name, v]) => (
                  <div key={name}>
                    <dt className="text-xs text-slate-600">{name}</dt>
                    <dd className="font-semibold tabular-nums">{fmt(v)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
        <p className="text-xs leading-5 text-slate-600">
          獎勵共 {fmt(total.rewards)} 問幣。發卷方負擔的獎勵與抽獎代發不重複列為平台成本。未用預算共退回{' '}
          {fmt(total.returned)} 問幣，超急未達標的已用額補回另列平台補貼。
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className={shell}>
          <h3 className="font-bold">問幣流動</h3>
          <p className="mt-2 text-sm leading-7">
            儲值 {fmt(d.deposits)} · 儲值退款 {fmt(d.depositReturns)}
            <br />
            優惠券兌換 {fmt(d.vouchers)} · 人工淨增發 {fmt(d.adjustments)}
          </p>
          <p className="text-xs text-slate-600">這些是餘額及應付款變動，未納入淨貢獻。</p>
        </div>
        <div className={shell}>
          <h3 className="font-bold">點數收支</h3>
          <p className="mt-2 text-sm leading-7">
            廣告收取 {fmt(d.adPoints)} 點 · 訂閱收取 {fmt(d.subscriptionPoints)} 點<br />
            發放 {fmt(d.issuedPoints)} 點
          </p>
          <p className="text-xs text-slate-600">點數獨立計算，不換算為問幣。</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-4 text-sm font-semibold text-teal-800">
        <Link className="py-3 underline" href="/admin/transactions">
          交易稽核
        </Link>
        <Link className="py-3 underline" href="/admin/reconciliation">
          自動對帳
        </Link>
        <Link className="py-3 underline" href="/admin/ai-usage">
          AI 用量與成本
        </Link>
      </div>
    </section>
  );
}
