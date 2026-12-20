'use client';

import { Clock, Coins, Ticket, TrendingUp, Wallet, ArrowRight } from 'lucide-react';
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  useWallet, useWalletTransactions, usePointsSummary, usePointsTransactions, useEarningsSummary,
  useMyCoupons, useMarkCouponUsed, type WalletTransaction,
} from '@/hooks/use-wallet';
import { useMe } from '@/hooks/use-auth';
import { cn } from '@/lib/cn';
import { rewardNote, wenCoins } from '@/lib/rewards';
import { formatDate, formatDateTime } from '@/lib/datetime';
import { EarningsChart } from '@/components/wallet/earnings-chart';
import { TicketList, ticketState, useTicketClock } from '@/components/wallet/ticket-list';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { useTabsKeyboard } from '@/hooks/use-tabs-keyboard';

const TX_TYPE_LABELS: Record<string, string> = {
  deposit: '問幣入帳',
  coin_spend: '問幣兌換',
  admin_adjustment: '問幣調整',
  reward_out: '支付獎勵',
  reward_in: '填答獎勵',
  platform_fee: '平台手續費',
  refund: '退款',
  points_in: '獲得積分',
  points_spend: '積分兌換',
};

const TX_STATUS_LABELS: Record<string, string> = {
  pending: '處理中',
  processing: '撥款中',
  success: '完成',
  failed: '失敗',
  cancelled: '已取消',
};

const TX_STATUS_COLORS: Record<string, string> = {
  pending: 'text-yellow-700',
  processing: 'text-blue-700',
  success: 'text-green-700',
  failed: 'text-red-600',
  cancelled: 'text-slate-500',
};

function credited(tx: WalletTransaction) {
  if (tx.externalProvider === 'ecpay_stage_refund') return false;
  if (tx.type === 'admin_adjustment') return tx.metadata?.direction === 'increase';
  return ['deposit', 'reward_in', 'refund', 'points_in'].includes(tx.type);
}

function PointsCard() {
  const { data: summary, isLoading } = usePointsSummary();

  if (isLoading) return <div className="h-32 animate-pulse rounded-xl bg-muted" />;
  if (!summary) return null;

  return (
    <div className="rounded-xl border border-amber-200 bg-gradient-to-br from-amber-50 to-orange-50 p-6">
      <div className="mb-4 flex items-center gap-2">
        <Coins className="h-5 w-5 text-amber-500" />
        <span className="text-sm font-semibold text-amber-800">平台積分</span>
      </div>

      <p className="text-4xl font-bold tabular-nums text-amber-900">
        {summary.balance.toLocaleString()}
        <span className="ml-1 text-lg font-normal text-amber-600">積分</span>
      </p>

      <div className="mt-4 grid grid-cols-3 gap-3 border-t border-amber-200 pt-4">
        <Stat icon={<TrendingUp className="h-3.5 w-3.5" />} label="累計獲得" value={`${summary.totalEarned.toLocaleString()} 積分`} />
        <Stat icon={<Clock className="h-3.5 w-3.5" />} label="本月獲得" value={`${summary.thisMonth.toLocaleString()} 積分`} />
        <Stat icon={<Coins className="h-3.5 w-3.5" />} label="已兌換" value={`${summary.totalSpent.toLocaleString()} 積分`} />
      </div>

      <p className="mt-4 text-xs text-amber-600">
        <Link href="/shop?payment=points" className="font-semibold text-amber-900 underline">用積分兌換禮券</Link>，也可至方案頁兌換 VIP。
      </p>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="text-center">
      <div className="mb-1 flex items-center justify-center gap-1 text-amber-500">{icon}</div>
      <p className="text-xs text-amber-600">{label}</p>
      <p className="text-xs font-semibold text-amber-800">{value}</p>
    </div>
  );
}

// ─── 交易列表 ────────────────────────────────────────────────────────────────

function TxList({ txns }: { txns: WalletTransaction[] }) {
  const [filter, setFilter] = useState<'all' | 'credit' | 'debit'>('all');
  if (txns.length === 0) {
    return (
      <div className="rounded-lg border-2 border-dashed border-border p-8 text-center">
        <p className="text-sm text-muted-foreground">尚無交易紀錄</p>
      </div>
    );
  }
  const shown = txns.filter(
    (t) => filter === 'all' || (filter === 'credit' ? credited(t) : !credited(t)),
  );
  return (
    <div className="space-y-2">
      <div className="flex gap-1">
        {([['all', '全部'], ['credit', '收入'], ['debit', '支出']] as const).map(([k, l]) => (
          <button
            key={k}
            aria-pressed={filter === k}
            onClick={() => setFilter(k)}
            className={cn(
              'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
              filter === k ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-muted/70',
            )}
          >
            {l}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
          沒有符合的交易
        </p>
      ) : (
        shown.map((tx) => (
        <div key={tx.id} className="flex items-center justify-between rounded-lg border border-border bg-card px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{TX_TYPE_LABELS[tx.type] ?? tx.type}</p>
            {tx.note && <p className="truncate text-xs text-muted-foreground">{rewardNote(tx.note)}</p>}
            <p className="mt-0.5 text-xs text-muted-foreground">{formatDateTime(tx.createdAt)}</p>
          </div>
          <div className="ml-4 shrink-0 text-right">
            <p className={cn('text-sm font-semibold tabular-nums', credited(tx) ? 'text-green-700' : 'text-foreground')}>
              {credited(tx) ? '+' : '-'}
              {tx.type === 'points_in' || tx.type === 'points_spend'
                ? `${tx.amount.toLocaleString()} 積分`
                : wenCoins(tx.amount)}
            </p>
            <p className={cn('text-xs', TX_STATUS_COLORS[tx.status] ?? 'text-muted-foreground')}>
              {TX_STATUS_LABELS[tx.status] ?? tx.status}
            </p>
          </div>
        </div>
        ))
      )}
    </div>
  );
}

const WALLET_TABS = ['coins', 'points', 'coupons'] as const;
type WalletTab = typeof WALLET_TABS[number];

function WalletContent() {
  const searchParams = useSearchParams();
  const { data: me } = useMe();
  const { data: wallet, isLoading, isError, refetch } = useWallet();
  const transactions = useWalletTransactions();
  const pointTransactions = usePointsTransactions();
  const { data: earnings } = useEarningsSummary();
  const coupons = useMyCoupons();
  const mark = useMarkCouponUsed();
  const tickets = coupons.data ?? [];
  const now = useTicketClock(tickets);
  const activeCount = tickets.filter(t => ticketState(t, now) === 'active').length;
  const initial = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<WalletTab>(initial === 'points' || initial === 'coupons' ? initial : 'coins');
  const { handleKeyDown, registerRef } = useTabsKeyboard(WALLET_TABS, activeTab, setActiveTab);
  const isRespondent = me?.role === 'respondent';
  const entries = activeTab === 'points' ? pointTransactions : transactions;
  const coinEntries = (transactions.data ?? []).filter(t => !t.type.startsWith('points_') && !t.type.startsWith('withdraw_'));

  if (isLoading) return <main className="mx-auto max-w-xl px-4 py-10"><LoadingSpinner label="正在載入錢包" /></main>;
  if (isError) return (
    <main className="mx-auto max-w-xl px-4 py-10">
      <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-6 text-center">
        <p className="text-sm text-destructive">錢包載入失敗。</p>
        <button
          onClick={() => refetch()}
          className="mt-2 rounded-md border border-destructive/40 px-4 py-1.5 text-sm font-medium text-destructive hover:bg-destructive/10"
        >
          重試
        </button>
      </div>
    </main>
  );

  return (
    <main className="mx-auto max-w-2xl space-y-5 px-4 py-7 sm:py-10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight text-slate-950">我的錢包</h1>
        <Link href="/shop/my-redemptions" className="flex min-h-11 items-center gap-1 text-sm font-semibold text-teal-800">我的兌換 <ArrowRight size={16} /></Link>
      </div>
      <div role="tablist" aria-label="錢包頁籤" className="flex gap-1 rounded-xl bg-slate-100 p-1">
        {WALLET_TABS.map(key => {
          const Icon = key === 'coins' ? Wallet : key === 'points' ? Coins : Ticket;
          return (
            <button key={key} role="tab" id={`wallet-tab-${key}`} aria-controls={`wallet-panel-${key}`}
              aria-selected={key === activeTab} tabIndex={key === activeTab ? 0 : -1}
              onClick={() => setActiveTab(key)} onKeyDown={handleKeyDown} ref={el => registerRef(key, el)}
              className={cn('flex min-h-11 flex-1 items-center justify-center gap-1 rounded-lg px-1 text-sm font-semibold',
                key === activeTab ? 'bg-white text-teal-900 shadow-sm' : 'text-slate-600')}>
              <Icon className="hidden sm:block" size={16} aria-hidden="true" />
              {key === 'coins' ? '問幣' : key === 'points' ? '積分' : '優惠券夾'}
              {key === 'coupons' && activeCount > 0 && <span className="rounded-full bg-teal-100 px-1.5 text-xs text-teal-900">{activeCount}</span>}
            </button>
          );
        })}
      </div>
      <div key={activeTab} role="tabpanel" id={`wallet-panel-${activeTab}`} aria-labelledby={`wallet-tab-${activeTab}`} className="space-y-5">
        {activeTab === 'coins' && (
          <>
            <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 to-teal-900 p-6 text-white shadow-sm">
              <div className="absolute right-6 top-6 grid h-14 w-14 -rotate-12 place-items-center rounded-full border-2 border-amber-200 bg-amber-300 font-serif text-2xl font-bold text-amber-950 shadow-[0_4px_0_#b7791f] ring-1 ring-amber-900/40 ring-inset" aria-hidden="true">問</div>
              <p className="text-sm text-teal-100">可用問幣</p>
              <p className="mt-2 pr-14 text-3xl font-bold tabular-nums sm:text-4xl">
                {(wallet?.cashBalance ?? 0).toLocaleString('zh-TW')} <span className="text-base font-medium">問幣</span>
              </p>
              <p className="mt-3 text-sm text-teal-50">已鎖定 {wenCoins(wallet?.lockedCash ?? 0)}，不計入可用餘額。</p>
              <div className="mt-5 flex flex-wrap gap-3 border-t border-white/20 pt-5">
                <Link href="/shop" className="rounded-xl bg-white px-5 py-3 text-sm font-bold text-teal-950 hover:bg-teal-50">兌換禮券</Link>
                <Link href="/tasks" className="rounded-xl border border-white/50 px-5 py-3 text-sm font-semibold hover:bg-white/10">填問卷賺問幣</Link>
              </div>
            </section>
            {isRespondent && <Link href="/earnings" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-teal-800">
              我的收益與入帳明細 <ArrowRight size={16} />
            </Link>}
            {isRespondent && earnings && (earnings.monthly.length > 0 || earnings.bySurvey.length > 0) && <EarningsChart summary={earnings} />}
          </>
        )}
        {activeTab === 'points' && <PointsCard />}
        {activeTab === 'coupons' ? (
          <>
            <div>
              <h2 className="font-bold">品牌優惠券</h2>
              <p className="mt-1 text-sm text-slate-600">品牌問卷通過審核後，優惠券會存入這裡。即將到期的券會排在前面。</p>
              <Link href="/tasks?tab=brand" className="mt-2 inline-block text-sm font-semibold text-teal-800 underline">查看企業品牌問卷</Link>
            </div>
            {coupons.isError ? <button onClick={() => coupons.refetch()}>優惠券載入失敗，按此重試</button> :
              coupons.isLoading ? <LoadingSpinner variant="compact" label="正在載入優惠券" /> :
                <TicketList now={now} markUsed={id => mark.mutateAsync(id)}
                  tickets={tickets.map(t => ({ ...t, issuer: t.brandName || '品牌優惠', detail: `${formatDate(t.acquiredAt)} 取得` }))} />}
          </>
        ) : (
          <section>
            <h2 className="mb-3 font-semibold">{activeTab === 'points' ? '積分明細' : '問幣明細'}</h2>
            {entries.isError ? <button onClick={() => entries.refetch()}>明細載入失敗，按此重試</button> :
              entries.isLoading ? <LoadingSpinner variant="compact" label="正在載入明細" /> :
                <TxList txns={activeTab === 'points' ? pointTransactions.data ?? [] : coinEntries} />}
          </section>
        )}
      </div>
    </main>
  );
}

export default function WalletPage() {
  return (
    <Suspense fallback={<main className="mx-auto max-w-xl px-4 py-10"><LoadingSpinner label="正在載入錢包" /></main>}>
      <WalletContent />
    </Suspense>
  );
}
