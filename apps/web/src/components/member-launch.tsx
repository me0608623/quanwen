'use client';
import { useState, useEffect } from 'react';
import { memberApi, type Groups, type Hub } from '@/lib/hub';
import { suggestions, pace } from '@/lib/retention';

export function LaunchTools({
  title,
  apply,
  type,
  change,
}: {
  title: string;
  apply: (rows: string[]) => void;
  type: string;
  change: (v: 'standard' | 'mutual') => void;
}) {
  return (
    <section className="space-y-3 rounded-2xl bg-[#f9f2e7] p-4 text-sm leading-6 text-[#344e45]">
      <div className="flex flex-wrap gap-2">
        {(['standard', 'mutual'] as const).map((k) => (
          <button
            className="min-h-11 rounded-xl border bg-white px-4 aria-pressed:bg-[#305848] aria-pressed:text-white"
            type="button"
            key={k}
            aria-pressed={type === k}
            onClick={() => change(k)}
          >
            {k === 'standard' ? '一般問卷' : '互惠交換'}
          </button>
        ))}
      </div>
      <p>
        {type === 'standard'
          ? '設定填答對象，再依可用問幣決定每份獎勵。也可以不設獎勵。'
          : '配對成功後，雙方在券問互相填答，不扣問幣。'}
      </p>
      <details>
        <summary className="cursor-pointer font-bold">依標題建議三個起始題目</summary>
        <ol className="list-inside list-decimal py-2">
          {suggestions(title).map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ol>
        <button
          type="button"
          className="min-h-11 font-bold underline"
          onClick={() => apply(suggestions(title))}
        >
          套用為可編輯的簡答題
        </button>
      </details>
      <p>請勿收集身分證字號、電話等個人資料。</p>
    </section>
  );
}
export function Quote({ amount, target,extra=0 }: {extra?:number; amount: number; target: number }) {
  const [hub, set] = useState<Hub>(),
    [quote, price] = useState<{ amount: number; unit: number }>(),
    [failed, fail] = useState(false);
  useEffect(() => {
    let live = true;
    void memberApi<Hub>('members/hub', { action: 'budget' })
      .then((h) => {
        if (live) set(h);
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    let live = true;

    const timer = setTimeout(() => {
      if (amount > 0 && Number.isInteger(amount) && amount <= 1000)
        void memberApi<{ unit: number }>('members/hub', {
          action: 'quote',
          amount,
        })
          .then((q) => {
            if (live) price({ amount, unit: q.unit });
          })
          .catch(() => {
            if (live) fail(true);
          });
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [amount]);
  const unit = amount===0?0:quote?.amount === amount ? quote.unit : undefined;
  if (failed)
    return (
      <p>
        <a href="/account" className="underline">
          請確認信箱與連線
        </a>
        ，驗證後可使用問幣。
      </p>
    );
  if (!hub) return null;
  return (
    <div className="rounded-xl bg-[#e9f1ed] p-4 text-sm leading-6" aria-live="polite">
      可用 {hub.balance} 問幣 ·{' '}
      <a href="/center#help" className="underline">
        申請問幣
      </a>
      {!hub.flags.rewards ? (
        ' · 暫停新增問幣預算'
      ) : unit!==undefined && target > 0 ? (
        <p>
          每份含服務費 {unit} × {target} 份，加碼刮刮卡 {extra} 問幣，合計 {target * unit+extra} 問幣。
          {target * unit + extra > hub.balance ? '餘額不足，請調低獎勵或目標數量。' : '結案後退回未用預算。'}
        </p>
      ) : null}
      {!hub.merchant && (
        <p>
          <a href="/center" className="underline">
            完成企業認證
          </a>
          後可加發專屬優惠券。
        </p>
      )}
    </div>
  );
}
export function Pace({ completed, target, opened }: { completed: number; target: number; opened?: string }) {
  const [now, set] = useState(0);
  useEffect(() => {
    const tick = requestAnimationFrame(() => set(Date.now()));
    return () => cancelAnimationFrame(tick);
  }, []);
  if (!now) return null;
  const { days } = pace(completed, target, opened ?? null, now);
  return (
    <span>
      {days === null
        ? '滿一天且回收 3 份後估算進度'
        : days === 0
          ? '已達目標'
          : '按目前速度約需 ' + days + ' 天'}
    </span>
  );
}
export function LocalInsight({ id }: { id: string }) {
  const [report, set] = useState<{
      sample: number;
      evidence?: {
        range: number[] | null;
        accepted: number;
        decided: number;
        timed: number;
        quartiles: number[] | null;
      };
      pending: number;
      rejected: number | null;
      groups: Groups;
    }>(),
    [error, say] = useState('');
  return (
    <section className="rounded-2xl bg-[#eef2eb] p-5 text-sm leading-7 text-[#304d42]">
      <button
        className="min-h-11 font-semibold underline"
        onClick={async () => {
          say('');
          try {
            set(await memberApi('members/hub', { action: 'insight', id }));
          } catch {
            set(undefined);
            say('目前無法更新品質分群。');
          }
        }}
      >
        比較近期填答品質
      </button>
      <p role="status">{error}</p>
      {report && (
        <>
          <p>
            最近 {report.sample} 份交卷 · {report.pending} 份待複核 · 未通過占全部交卷{' '}
            {report.rejected == null ? '尚無資料' : report.rejected + '%'}
          </p>
          <p>
            {report.groups
              ? '以本機 K-means 分析 ' +
                report.groups.size +
                ' 筆品質分數，較低組 ' +
                report.groups.lowCount +
                ' 份、平均 ' +
                report.groups.low +
                ' 分，較高組平均 ' +
                report.groups.high +
                ' 分。建議先檢查填答時長與題意。'
              : '需至少 20 筆有效評分且兩群差異足夠才顯示分群。'}
          </p>
          {report.evidence && (
            <div className="my-3 border-y border-[#b3c5b9] py-3">
              <strong>已判定樣本的通過率</strong>
              {report.evidence.range ? (
                <p>
                  {report.evidence.accepted} / {report.evidence.decided} 份 ·{' '}
                  {Math.round((report.evidence.accepted * 1000) / report.evidence.decided) / 10}%（Wilson 95%
                  信賴區間 {report.evidence.range.join('–')}%）
                </p>
              ) : (
                <p>尚無已判定樣本。</p>
              )}
              <p>排除待複核。區間假設樣本獨立，無法校正招募偏差。</p>
              {report.evidence.quartiles ? (
                <p>
                  通過者填答中位數 {report.evidence.quartiles[1]} 秒 · 中間一半 {report.evidence.quartiles[0]}
                  –{report.evidence.quartiles[2]} 秒（有效計時 {report.evidence.timed} 份）
                </p>
              ) : (
                <p>未滿 5 份有效計時，暫不顯示分布。</p>
              )}
              <p>
                {report.pending
                  ? '還有待複核的交卷，建議結案後再匯出最終報告。'
                  : report.evidence.decided < 30
                    ? '樣本偏少，建議繼續收集並檢查受眾分布。'
                    : '請對照逐題統計與樣本來源，再決定是否擴大發放。'}
              </p>
              <button
                type="button"
                className="min-h-11 underline print:hidden"
                onClick={() => window.print()}
              >
                列印頁面或另存 PDF
              </button>
            </div>
          )}
          <p>最多取最近 1,000 份。分群僅供參考，不影響審核或獎勵。</p>
        </>
      )}
    </section>
  );
}

export function Reach({ criteria, amount }: { criteria: object; amount: number }) {
  const [label, update] = useState(''),
    [busy, set] = useState(false);
  async function estimate() {
    set(true);
    try {
      update(
        (
          await memberApi<{ range: string }>('members/hub', {
            action: 'reach',
            criteria,
            amount,
          })
        ).range,
      );
    } catch (e) {
      update((e as Error).message);
    } finally {
      set(false);
    }
  }
  return (
    <div className="rounded-xl bg-[#f9f2e7] p-4 text-sm text-[#344e45]">
      <button
        className="min-h-11 font-bold underline"
        type="button"
        disabled={busy}
        onClick={() => void estimate()}
      >
        估算符合條件的會員
      </button>
      <span className="ml-3" role="status">
        {busy ? '估算中…' : label}
      </span>
      <p>依已驗證會員的資料、填答資格及獎勵門檻估算。實際回收取決於參與意願。</p>
    </div>
  );
}
