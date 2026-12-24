'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { gaps, incentive } from '@/lib/recruitment';

type Item = {
  questionId: string;
  title: string;
  type: string;
  excludeFromInsights?: boolean;
  optionCounts?: { label: string; count: number }[];
};
type Conversion = {
  funnel: { seen: number; clicked: number; started: number; sent: number; valid: number } | null;
  paused: { question: string; count: number }[];
};
type Props = {
  id: string;
  items: Item[];
  total: number;
  target: number;
  minutes?: number | null;
  fixed: boolean;
};
const number = (n: number) => n.toLocaleString('zh-TW');

export function RecruitmentPanel({ id, items, total, target, minutes, fixed }: Props) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState('');
  const [inputs, setInputs] = useState<string[]>([]);
  const { data, isError } = useQuery<Conversion>({
    queryKey: ['surveys', id, 'conversion'],
    enabled: open,
    retry: false,
    queryFn: async () => (await api.get('/surveys/' + id + '/conversion')).data,
  });
  const groups = items.filter(
    (q) =>
      !q.excludeFromInsights &&
      q.type === 'single_choice' &&
      q.optionCounts &&
      q.optionCounts.length >= 2 &&
      q.optionCounts.length <= 20,
  );
  const options = groups.find((q) => q.questionId === choice)?.optionCounts ?? [];
  const plan = gaps(
    options.map((o) => o.count),
    options.map((_, i) => (inputs[i] ? Number(inputs[i]) : NaN)),
    target,
  );
  const remaining = plan ? plan.missing.reduce((a, b) => a + b, 0) : Math.max(0, target - total);
  // A skipped grouping question still consumes a survey slot.
  const over = plan ? Math.max(plan.extra, total + remaining - target) : 0;
  const offer = fixed && minutes && remaining ? incentive(minutes, remaining) : null;
  const f = data?.funnel;
  const stages = f ? [f.seen, f.clicked, f.started, f.sent, f.valid] : [];
  return (
    <section className="rounded-xl border border-teal-900/20 bg-[#fdf8ee] p-4 text-sm text-teal-950 md:p-6">
      <button
        type="button"
        className="flex min-h-11 w-full items-center justify-between gap-2 text-left"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="text-lg font-semibold">招募與填答成效</span>
        <span className="rounded-full border border-teal-800/25 px-3 py-2">
          {open ? '收合' : '查看與試算'}
        </span>
      </button>
      {open && (
        <div className="mt-4 space-y-5">
          <div>
            <h4 className="font-semibold">近 30 天推薦成效</h4>
            {f ? (
              <ol className="my-2 grid gap-2 sm:grid-cols-5">
                {['看見問卷', '點入', '開始填答', '交卷', '審核有效'].map((label, i) => (
                  <li
                    key={label}
                    className="flex items-baseline justify-between rounded-lg bg-white/80 p-3 sm:block"
                  >
                    <span>{label}</span>
                    <strong className="block text-xl tabular-nums">{number(stages[i])} 人</strong>
                    <span className="text-xs">
                      {i === 0
                        ? '不重複人數'
                        : stages[i - 1]
                          ? '前一步 ' + ((100 * stages[i]) / stages[i - 1]).toFixed(1) + '%'
                          : '—'}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p role="status">
                {isError
                  ? '目前無法取得推薦成效，仍可試算招募缺口。'
                  : data
                    ? '不足 10 位看過推薦的會員，暫不顯示。'
                    : '正在讀取推薦成效…'}
              </p>
            )}
            <p className="text-xs leading-5">
              每位會員只計一次。點入後 24 小時內有作答進度或直接交卷即計為開始，審核中不列入有效。
              {f &&
                f.started > 0 &&
                '填答完成率 ' +
                  ((100 * f.sent) / f.started).toFixed(1) +
                  '%，曝光至有效 ' +
                  ((100 * f.valid) / f.seen).toFixed(1) +
                  '%。'}
            </p>
          </div>
          {data && (
            <div className="border-t border-teal-900/15 pt-4">
              <h4 className="font-semibold">未完成草稿停在哪裡？</h4>
              {data.paused.length === 0 && <p>尚無達顯示門檻的題目。</p>}
              {data.paused.map((row) => {
                const i = items.findIndex((q) => q.questionId === row.question && !q.excludeFromInsights);
                return i < 0 ? null : (
                  <p className="my-1 break-words" key={row.question}>
                    第 {i + 1} 題 · {items[i].title}　<strong>{row.count} 份</strong>
                  </p>
                );
              })}
              <p className="text-xs leading-5">
                最近兩小時內，會員草稿停留至少 15 分鐘，依當頁第一個未答必填題統計。同題滿 5
                份才列出，最多三題。僅含目前伺服器啟動後的觀察，不能據此判定放棄原因。
              </p>
            </div>
          )}
          {groups.length > 0 && (
            <div className="space-y-3 border-t border-teal-900/15 pt-4">
              <label className="block font-semibold">
                依單選題試算招募缺口
                <select
                  className="mt-2 block min-h-11 w-full min-w-0 max-w-full rounded-lg border bg-white px-2 font-normal"
                  value={choice}
                  onChange={(e) => {
                    setChoice(e.target.value);
                    setInputs([]);
                  }}
                >
                  <option value="">選擇受眾分組題</option>
                  {groups.map((q) => (
                    <option key={q.questionId} value={q.questionId}>
                      {q.title}
                    </option>
                  ))}
                </select>
              </label>
              {options.map((o, i) => (
                <label key={i} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 break-words">
                    {o.label} · 已有 {o.count} 份
                  </span>
                  <input
                    aria-label={o.label + '目標比例'}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={100}
                    step={1}
                    className="min-h-11 w-20 rounded border bg-white p-2"
                    value={inputs[i] ?? ''}
                    onChange={(e) => setInputs(Object.assign([...inputs], { [i]: e.target.value }))}
                  />{' '}
                  %
                  {plan && (
                    <span className="w-full font-semibold sm:w-auto">
                      目標 {plan.goals[i]} 份，尚缺 {plan.missing[i]} 份
                    </span>
                  )}
                </label>
              ))}
              {choice && (
                <p role="status">
                  {plan
                    ? '合計尚缺 ' +
                      remaining +
                      ' 份。' +
                      (over
                        ? '依目前有效回覆計算，達到各組目標將至少超出原定總數 ' + over + ' 份。'
                        : '')
                    : '請輸入各組目標比例，整數合計須為 100%。'}
                </p>
              )}
              <p className="text-xs leading-5">
                按原定 {target}{' '}
                份分配，僅計該題有效答案。若有跳題或漏答，請另核對總名額。試算只保留在本頁，不會變更招募條件。
              </p>
            </div>
          )}
          {offer && (
            <div className="rounded-lg bg-teal-900 p-4 text-white">
              <h4>問幣獎勵試算 · 每份約 {minutes} 分鐘</h4>
              <p className="my-1 text-lg font-semibold">
                {offer.points} 問幣 × {number(remaining)} 份 ＝ {number(offer.budget)} 問幣
              </p>
              <p className="text-xs">
                沿用推薦系統每分鐘 5 問幣的參考值，未含平台費。僅供規劃，不會扣款或更改獎勵。
              </p>
            </div>
          )}
          {((minutes ?? 0) > 10 || items.length > 30) && (
            <p>問卷較長，建議分頁、縮短非必要題組，並檢查停留較多的必填題。</p>
          )}
        </div>
      )}
    </section>
  );
}
