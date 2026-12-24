type Row = {
  title: string;
  vif?: number | null;
  standardError?: number | null;
  ci95?: [number, number] | null;
};

const num = (v: number | null | undefined) =>
  typeof v === 'number' && Number.isFinite(v) ? v.toFixed(3) : '—';

export function ModelCheck({ rows }: { rows: Row[] }) {
  if (!rows.some((r) => typeof r.vif === 'number')) return null;
  return (
    <section className="rounded-xl border border-teal-200 bg-teal-50 p-4 text-sm text-teal-950 [overflow-wrap:anywhere]">
      <h4 className="mb-1 font-semibold">預測變項診斷</h4>
      <p className="mb-3 text-xs text-teal-900/80">
        VIF ≥ 5 時，建議檢查預測變項之間是否高度重疊。這是檢查共線性的參考門檻。
      </p>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((r, i) => {
          const high = typeof r.vif === 'number' && r.vif >= 5;
          const ci = r.ci95;
          return (
            <li
              key={i}
              className={`rounded-lg border p-3 ${high ? 'border-amber-300 bg-amber-50' : 'border-teal-200 bg-white'}`}
            >
              <h4 className="font-medium">{r.title}</h4>
              <p>
                SE = {num(r.standardError)} · <em>B</em> 95% CI ={' '}
                {ci ? `[${num(ci[0])}, ${num(ci[1])}]` : '—'}
              </p>
              <p>
                VIF = {num(r.vif)}
                {high && (
                  <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">
                    建議檢查共線性
                  </span>
                )}
              </p>
              {(r.standardError === 0 || (r.standardError == null && !ci)) && (
                <p className="mt-1 text-xs text-amber-800">
                  完全擬合或殘差資訊不足時，沒有可估計的信賴區間。
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-teal-900/80">
        各信賴區間為個別且未經調整的區間，皆依模型假設而定，不保證同時涵蓋，亦不能據以推論因果。
      </p>
    </section>
  );
}
