'use client';

import Link from 'next/link';
import { CATEGORY_LABEL, useMyRedemptions, useMarkRedemptionUsed } from '@/hooks/use-shop';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { TicketList, useTicketClock, type TicketRecord } from '@/components/wallet/ticket-list';
import { formatDate } from '@/lib/datetime';
import { wenCoins } from '@/lib/rewards';

export default function MyRedemptionsPage() {
  const redemptions = useMyRedemptions();
  const markUsed = useMarkRedemptionUsed();
  const tickets: TicketRecord[] = (redemptions.data ?? []).map(r => ({
    id: r.id,
    issuer: CATEGORY_LABEL[r.itemCategory],
    title: r.itemName,
    code: r.pinCode,
    status: r.status === 'issued' ? 'active' : r.status,
    expiresAt: r.expiresAt,
    detail: `${formatDate(r.createdAt)} 兌換 · 已扣除 ${r.costCoins != null ? wenCoins(r.costCoins) : `${r.costPoints.toLocaleString()} 積分`}`,
  }));
  const now = useTicketClock(tickets);

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-8">
      <Link href="/shop" className="text-sm font-semibold text-teal-800">← 回禮券商城</Link>
      <h1 className="text-2xl font-bold tracking-tight">我的兌換</h1>
      <p className="text-sm text-slate-600">這裡收錄商城禮券。品牌問卷贈送的券請到<Link href="/wallet?tab=coupons" className="font-semibold text-teal-800 underline">優惠券夾</Link>查看。</p>
      {redemptions.isLoading ? <LoadingSpinner /> : redemptions.isError ? (
        <p role="alert">無法載入禮券。<button className="underline" onClick={() => redemptions.refetch()}>重試</button></p>
      ) : tickets.length > 0 ? (
        <TicketList tickets={tickets} now={now} markUsed={id => markUsed.mutateAsync(id)} />
      ) : (
        <div className="rounded-2xl border border-dashed p-8 text-center">
          <p className="mb-3 text-slate-600">尚未兌換禮券</p>
          <Link href="/shop" className="font-semibold text-teal-800 underline">挑選禮券</Link>
        </div>
      )}
    </main>
  );
}
