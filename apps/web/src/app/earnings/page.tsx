'use client';

import { wenCoins } from '@/lib/rewards';
import { Coins } from 'lucide-react';
import { InlineIcon } from '@/components/icons/inline-icon';
import Link from 'next/link';
import { useEarningsSummary, usePointsSummary } from '@/hooks/use-wallet';
import { LoadingSpinner } from '@/components/ui/loading-spinner';

// ─── 月收益長條圖（純 CSS）────────────────────────────────────────────────────

function MonthlyChart({ data }: { data: { month: string; amount: number }[] }) {
  if (data.length === 0) return null;
  const max = Math.max(...data.map((d) => d.amount), 1);
  const reversed = [...data].reverse(); // 由舊到新

  return (
    <div>
      <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">
        近半年月收益
      </h3>
      <div className="flex items-end gap-3 h-28">
        {reversed.map((d) => {
          const pct = Math.round((d.amount / max) * 100);
          return (
            <div key={d.month} className="flex-1 flex flex-col items-center gap-1">
              <span className="text-xs text-muted-foreground tabular-nums">
                {wenCoins(d.amount)}
              </span>
              <div
                className="w-full rounded-t bg-primary/70 hover:bg-primary transition-all"
                style={{ height: `${Math.max(pct, d.amount > 0 ? 6 : 0)}%` }}
              />
              <span className="text-[10px] text-muted-foreground">{d.month.slice(5)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function EarningsPage() {
  const { data: summary, isLoading, isError, refetch } = useEarningsSummary();
  const { data: pointsSummary } = usePointsSummary();

  if (isLoading) {
    return <main className="mx-auto max-w-xl px-4 py-10"><LoadingSpinner label="正在整理收益紀錄" /></main>;
  }

  if (isError) {
    return (
      <main className="mx-auto max-w-xl px-4 py-10 text-center">
        <p className="text-sm text-destructive">載入失敗。</p>
        <button onClick={() => refetch()} className="mt-2 rounded-md border border-destructive/40 px-4 py-1.5 text-sm font-medium text-destructive hover:bg-destructive/10">重試</button>
      </main>
    );
  }

  if (!summary) return null;

  return (
    <main className="mx-auto max-w-xl px-4 py-10 space-y-6">
      <h1 className="text-2xl font-bold">我的收益</h1>

      {/* 問幣收益摘要（E2E / 帳本對帳用） */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-lg border border-border bg-card p-3 text-center">
          <p className="text-[11px] text-muted-foreground">累計獲得</p>
          <p className="mt-1 text-lg font-bold tabular-nums text-foreground">{wenCoins(summary.totalEarned)}</p>
        </div>
        <div className="rounded-lg border border-border bg-card p-3 text-center">
          <p className="text-[11px] text-muted-foreground">本月收益</p>
          <p className="mt-1 text-lg font-bold tabular-nums text-foreground">{wenCoins(summary.thisMonth)}</p>
        </div>
        <div className="rounded-lg border border-border bg-card p-3 text-center">
          <p className="text-[11px] text-muted-foreground">待入帳</p>
          <p className="mt-1 text-lg font-bold tabular-nums text-amber-700">{wenCoins(summary.pendingRewards)}</p>
        </div>
      </div>

      {/* 積分總覽 */}
      {pointsSummary && (
        <div className="rounded-xl border border-amber-200 bg-gradient-to-br from-amber-50 to-orange-50 p-5">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-lg"><InlineIcon icon={Coins} /></span>
            <span className="text-sm font-semibold text-amber-800">平台積分</span>
          </div>
          <p className="text-3xl font-bold tabular-nums text-amber-900">
            {pointsSummary.balance.toLocaleString()}
            <span className="ml-1 text-sm text-amber-600">積分</span>
          </p>
          <p className="mt-1 text-xs text-amber-700">
            本月獲得 {pointsSummary.thisMonth.toLocaleString()} 積分
          </p>
          <div className="mt-4">
            <Link href="/shop" className="text-sm font-semibold text-amber-700 underline hover:text-amber-900">
              前往積分商城兌換 →
            </Link>
          </div>
        </div>
      )}

      {/* 月收益圖 */}
      {summary.monthly.length > 0 && (
        <div className="rounded-lg border border-border bg-card p-5">
          <MonthlyChart data={summary.monthly} />
        </div>
      )}

      {/* 各問卷收益 */}
      <div>
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">
          收益來源（問卷）
        </h2>

        {summary.bySurvey.length === 0 && (
          <div className="rounded-lg border-2 border-dashed border-border p-8 text-center">
            <p className="text-sm text-muted-foreground">尚無收益紀錄</p>
          </div>
        )}

        <div className="space-y-2">
          {summary.bySurvey.map((s) => (
            <div
              key={s.surveyId}
              className="flex items-center justify-between rounded-lg border border-border bg-card px-4 py-3"
            >
              <p className="text-sm truncate max-w-[70%]">{s.surveyTitle}</p>
              <p className="text-sm font-semibold text-green-600 tabular-nums shrink-0">
                +{wenCoins(s.amount)}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* 前往錢包 */}
      <div className="text-center">
        <Link href="/wallet" className="text-sm text-primary hover:underline">
          查看錢包與優惠券 →
        </Link>
      </div>
    </main>
  );
}
