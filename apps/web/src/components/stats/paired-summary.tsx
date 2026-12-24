import { useState } from 'react';
import { probability } from './stat-format';

export type PairedStats = {
  n: number;
  spearmanR?: number | null;
  pearsonCI?: [number, number] | null;
  paired?: {
    difference: number;
    t: number;
    df: number;
    p: number;
    dz: number;
    ci: [number, number];
  } | null;
};

const f3 = (v: number) => v.toFixed(3);

export function PairedSummary({ data }: { data: PairedStats }) {
  const [open, setOpen] = useState(false);
  if (data.spearmanR === undefined) return null;
  const { n, spearmanR, pearsonCI, paired } = data;
  const dash = '—';
  return (
    <section className="rounded-lg border border-stone-200 bg-white p-4 text-sm text-stone-800 shadow-sm">
      <h3 className="mb-2 text-base font-semibold text-teal-800">成對資料摘要</h3>
      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div>
          <dt className="text-xs text-stone-500">Spearman ρ</dt>
          <dd className="font-mono text-teal-900">{spearmanR === null ? dash : f3(spearmanR)}</dd>
        </div>
        <div>
          <dt className="text-xs text-stone-500">Pearson 近似 95% CI</dt>
          <dd className="font-mono">
            {pearsonCI ? `${f3(pearsonCI[0])} – ${f3(pearsonCI[1])}` : dash}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-stone-500">有效成對 n</dt>
          <dd className="font-mono">{n}</dd>
        </div>
      </dl>
      <p className="mt-2 text-xs text-stone-500">
        序位資料建議採 Spearman ρ。相關不代表因果。
      </p>
      {n < 30 && (
        <p className="mt-1 text-xs font-medium text-amber-700">n &lt; 30，結果僅供探索性參考。</p>
      )}
      {paired ? (
        <div className="mt-2">
          <button
            type="button" aria-expanded={open}
            className="min-h-11 text-sm font-medium text-teal-700 underline"
            onClick={() => setOpen((v) => !v)}
          >
            配對 t 檢定
          </button>
          {open && (
            <div className="mt-2 rounded border border-stone-200 bg-stone-50 p-3 text-xs">
              <p className="mb-1 text-stone-500">
                請確認兩題衡量同一概念，且差值近似常態分配。
              </p>
              <p>
                差值（B − A）：{f3(paired.difference)}。95% CI {f3(paired.ci[0])} –{' '}
                {f3(paired.ci[1])}
              </p>
              <p>
                t({paired.df}) = {f3(paired.t)}，{probability(paired.p)}
              </p>
              <p>Cohen dz= {f3(paired.dz)}</p>
            </div>
          )}
        </div>
      ) : (
        <p className="mt-2 text-xs text-stone-500">
          配對 t 檢定需要同一尺度、至少兩筆配對，且差值不能全相同。
        </p>
      )}
    </section>
  );
}
