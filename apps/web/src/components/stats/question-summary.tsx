import { percentage } from './stat-format';
export interface Descriptive {
  count: number;
  mean: number;
  min: number;
  max: number;
  median: number;
  modes: number[];
  stddev: number;
}
export function NumberSummary({ summary }: { summary: Descriptive }) {
  const { mean, median, min, max, modes, stddev, count } = summary;
  const format = (n: number) => Number(n.toFixed(2)).toLocaleString('zh-TW', { maximumFractionDigits: 2 });
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-stone-200 bg-stone-200 md:grid-cols-3 lg:grid-cols-6">
        {[
          ['平均數', format(mean)],
          ['中位數', format(median)],
          ['標準差', format(stddev)],
          ['最小值', format(min)],
          ['最大值', format(max)],
          ['眾數', modes.length ? modes.map(format).join('、') : '無重複值'],
        ].map(([name, value]) => (
          <div key={name} className="min-w-0 bg-[#faf9f5] px-3 py-2.5">
            <dt className="text-xs text-slate-600">{name}</dt>
            <dd className="mt-1 break-words text-base font-semibold tabular-nums text-[#164c62]">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5 text-slate-600">
        依 {count} 份有效數值計算。標準差以全部作答值為母體，分母為 {count}。
      </p>
    </div>
  );
}
export function ChoiceSummary({
  data,
  answered,
  multiple,
}: {
  data: { optionId: string; label: string; count: number }[];
  answered: number;
  multiple: boolean;
}) {
  if (!answered) return null;
  return (
    <div className="space-y-3">
      <p className="text-xs leading-5 text-slate-600">
        比例以本題 {answered} 位作答者為分母。{multiple && '可複選，選取率合計可能超過 100%。'}
      </p>
      <ul className="space-y-3">
        {data.map((o) => (
          <li key={o.optionId}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 break-words">{o.label}</span>
              <span className="shrink-0 tabular-nums">
                {o.count} 人 · <strong>{percentage(o.count, answered)}</strong>
              </span>
            </div>
            <div aria-hidden="true" className="mt-1.5 h-2 rounded bg-stone-100">
              <div
                className="h-full rounded bg-[#36748b]"
                style={{ width: (100 * o.count) / answered + '%' }}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
