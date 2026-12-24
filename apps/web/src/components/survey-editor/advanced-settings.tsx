import type { SurveyQuestion } from '@/hooks/use-surveys';
import { metricLabels } from '../../../../../packages/shared-types/survey-fields';

type Props = {
  question: SurveyQuestion;
  index: number;
  siblings: SurveyQuestion[];
  onChange: (q: SurveyQuestion) => void;
};
const field = 'min-h-11 rounded-lg border bg-background px-3 text-sm';
export function AdvancedSettings({ question: q, index, siblings, onChange }: Props) {
  const c = q.config ?? {};
  const patch = (v: Record<string, unknown>) => onChange({ ...q, config: { ...c, ...v } });
  if (c.variant === 'cascade')
    return (
      <p className="text-sm">
        每個選項填一條完整路徑，以 &gt; 分隔 2 至 5 層。例如「臺北市 &gt; 信義區」及「臺北市 &gt; 中山區」。
      </p>
    );
  if (c.variant === 'semantic')
    return (
      <label>
        量表點數{' '}
        <select
          className={field}
          value={Number(c.maxRating)}
          onChange={(e) => patch({ maxRating: Number(e.target.value) })}
        >
          <option value={5}>5 點</option>
          <option value={7}>7 點</option>
        </select>
      </label>
    );
  if (c.variant === 'price')
    return (
      <ol className="list-decimal pl-6 text-sm">
        {metricLabels(c).map((label) => (
          <li key={label}>{label}</li>
        ))}
      </ol>
    );
  if (c.variant === 'carry') {
    const sources = siblings
      .slice(0, index)
      .flatMap((item, i) =>
        item.type === 'multiple_choice' && (!item.config?.variant || item.config.variant === 'image_multi')
          ? [i]
          : [],
      );
    const sync = (i: number) => {
      const origin = siblings[i];
      if (!origin) return;
      const config = { ...c, sourceIndex: i, skipLogic: undefined };
      const options = origin.options?.map(({ label }, sortOrder) => ({
        label,
        sortOrder,
        id: crypto.randomUUID(),
      }));
      onChange({ ...q, config, options });
    };
    return (
      <div className="space-y-2 text-sm">
        <label>
          來源題{' '}
          <select
            className={field}
            value={String(c.sourceIndex ?? '')}
            onChange={(e) => sync(Number(e.target.value))}
          >
            <option value="" disabled>
              請選擇前面的複選題
            </option>
            {sources.map((i) => (
              <option key={i} value={i}>
                Q{i + 1} {siblings[i].title}
              </option>
            ))}
          </select>
        </label>
        {!sources.length ? (
          <p>請先新增多選題或圖片複選題。</p>
        ) : (
          typeof c.sourceIndex === 'number' && (
            <>
              <p>{q.options?.map((o) => o.label).join('、')}</p>
              <button type="button" className={field} onClick={() => sync(Number(c.sourceIndex))}>
                重新同步選項並清除本題跳題規則
              </button>
            </>
          )
        )}
      </div>
    );
  }
  if (c.variant !== 'allocation') return null;
  const items = metricLabels(c);
  return (
    <div className="space-y-2 text-sm">
      <label>
        分配總數{' '}
        <input
          aria-label="分配總數"
          type="number"
          min={1}
          max={1000000}
          className={field}
          value={Number(c.total) || ''}
          onChange={(e) => patch({ total: Number(e.target.value) })}
        />
      </label>
      {items.map((label, i) => (
        <div key={i} className="flex gap-2">
          <input
            aria-label={'分配項目 ' + (i + 1)}
            className={field + ' flex-1'}
            value={label}
            maxLength={60}
            onChange={(e) => patch({ items: items.map((v, j) => (i === j ? e.target.value : v)) })}
          />
          <button
            type="button"
            className={field}
            disabled={items.length <= 2}
            onClick={() => {
              const skipLogic = Array.isArray(c.skipLogic)
                ? c.skipLogic
                    .filter((r) => r.metric !== i)
                    .map((r) => ({ ...r, metric: r.metric > i ? r.metric - 1 : r.metric }))
                : undefined;
              patch({ items: items.filter((_, j) => i !== j), skipLogic });
            }}
          >
            移除
          </button>
        </div>
      ))}
      <button
        type="button"
        className={field}
        disabled={items.length >= 15}
        onClick={() => patch({ items: [...items, ''] })}
      >
        新增分配項目
      </button>
    </div>
  );
}
