'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Ticket } from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import { CATEGORY_LABEL, useRedeem, useShopItems, type ShopItem } from '@/hooks/use-shop';
import { useWallet } from '@/hooks/use-wallet';
import { wenCoins } from '@/lib/rewards';
import { extractApiError } from '@/lib/extract-error';

interface ShopCatalogProps {
  initialPayment?: Payment;
  compact?: boolean;
  showHeader?: boolean;
  showMyRedemptionsLink?: boolean;
}

const themes = {
  voucher_711: 'from-emerald-950 to-emerald-700',
  voucher_familymart: 'from-blue-950 to-sky-700',
  voucher_starbucks: 'from-teal-950 to-teal-700',
  voucher_general: 'from-slate-950 to-slate-700',
  merchandise: 'from-amber-950 to-amber-700',
};

type Payment = 'coins' | 'points';

export function ShopCatalog({ initialPayment = 'coins', compact = false, showHeader = true, showMyRedemptionsLink = true }: ShopCatalogProps) {
  const items = useShopItems();
  const wallet = useWallet();
  const redeem = useRedeem();
  const [payment, setPayment] = useState<Payment>(initialPayment);
  const [confirming, setConfirming] = useState<ShopItem | null>(null);
  const [redeemed, setRedeemed] = useState(false);
  const [onlyAffordable, setOnlyAffordable] = useState(false);
  const coins = payment === 'coins';
  const balance = (coins ? wallet.data?.cashBalance : wallet.data?.pointsBalance) ?? 0;
  const amount = (n: number) => coins ? wenCoins(n) : `${n.toLocaleString('zh-TW')} 積分`;
  const cost = (item: ShopItem) => coins ? item.costCoins : item.costPoints;
  const list = (items.data ?? []).filter(item => !onlyAffordable || (cost(item) > 0 && cost(item) <= balance));
  const handleRedeem = () => {
    if (!confirming || redeem.isPending || cost(confirming) > balance) return;
    redeem.mutate({ itemId: confirming.id, payment, expectedCost: cost(confirming) }, {
      onSuccess: () => { setRedeemed(true); setConfirming(null); },
      onError: () => { void items.refetch(); void wallet.refetch(); },
    });
  };

  return (
    <section className="space-y-5">
      {showHeader && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold tracking-tight">禮券商城</h1>
          {showMyRedemptionsLink && <Link href="/shop/my-redemptions" className="flex items-center gap-1 text-sm font-semibold text-teal-800">我的兌換 <ArrowRight size={16} /></Link>}
        </div>
      )}
      {items.data?.some(item => item.demo) && (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">測試禮券僅供體驗，無法於門市使用。</p>
      )}
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">選擇兌換方式</legend>
        <div className="grid grid-cols-2 gap-2">
          {(['coins', 'points'] as const).map(key => (
            <button key={key} type="button" onClick={() => setPayment(key)} aria-pressed={key === payment}
              className={`min-w-0 rounded-2xl border px-3 py-4 text-left ${payment === key ? 'border-teal-800 bg-teal-50 text-teal-950 ring-1 ring-teal-800' : 'bg-white text-slate-600'}`}>
              <span className="text-xs font-medium">{key === 'coins' ? '可用問幣' : '可用積分'}</span>
              <strong className="mt-1 block text-xl tabular-nums">{wallet.data ? (key === 'coins' ? wallet.data.cashBalance : wallet.data.pointsBalance).toLocaleString('zh-TW') : '—'}</strong>
            </button>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" aria-label="只看可兌換" className="h-4 w-4 accent-teal-800" checked={onlyAffordable} onChange={e => setOnlyAffordable(e.target.checked)} />只看可兌換</label>
        <Link href="/wallet" className="text-teal-800 underline">查看錢包</Link>
      </div>
      {redeemed && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900">兌換成功！<Link href="/shop/my-redemptions" className="font-bold underline">查看券碼與期限</Link></p>}
      {items.isError || wallet.isError ? <button type="button" onClick={() => { void items.refetch(); void wallet.refetch(); }}>無法載入商品或餘額，按此重試</button>
        : items.isLoading || wallet.isLoading ? <p role="status">正在載入商品</p>
        : list.length === 0 ? <p className="rounded-xl border border-dashed p-6 text-center text-sm">{onlyAffordable ? '目前餘額不足，可切換兌換方式或取消篩選。' : '目前沒有可兌換的商品。'}</p>
        : <div className={`grid gap-4 ${compact ? '' : 'sm:grid-cols-2'}`}>
          {list.map(item => {
            const price = cost(item);
            const affordable = price > 0 && balance >= price;
            return (
              <article key={item.id} className="flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-white">
                <div className={`flex items-center justify-between gap-4 bg-gradient-to-r p-5 text-white ${themes[item.category]}`}>
                  <div className="min-w-0">
                    <span className="text-xs font-medium text-white/85">{CATEGORY_LABEL[item.category]}</span>
                    <h2 className="mt-1 font-semibold">{item.name}</h2>
                  </div>
                  <Ticket size={36} strokeWidth={1.5} className="shrink-0 -rotate-12" aria-hidden="true" />
                </div>
                <div className="flex flex-1 flex-col gap-3 p-4">
                  <p className="flex-1 text-sm leading-6 text-slate-600">{item.description}</p>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-dashed pt-3">
                    <strong className="text-lg tabular-nums">{amount(price)}</strong>
                    {item.stockQty >= 0 && <span className="text-xs">剩餘 {item.stockQty} 份</span>}
                  </div>
                  <button type="button" disabled={!affordable || redeem.isPending} onClick={() => { redeem.reset(); setRedeemed(false); setConfirming(item); }}
                    className="min-h-11 rounded-xl bg-teal-800 text-sm font-semibold text-white hover:bg-teal-900 disabled:bg-slate-100 disabled:text-slate-600">
                    {affordable ? '立即兌換' : price > 0 ? `還差 ${amount(price - balance)}` : '暫時無法兌換'}
                  </button>
                </div>
              </article>
            );
          })}
        </div>}
      <Dialog.Root open={!!confirming} onOpenChange={open => { if (!open && !redeem.isPending) setConfirming(null); }}>
        {confirming && <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[60] bg-slate-950/45" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[61] max-h-[90dvh] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-2xl bg-white p-6 shadow-xl">
            <Dialog.Title className="text-lg font-bold">確認兌換</Dialog.Title>
            <Dialog.Description className="mt-2 text-sm text-slate-700">{confirming.name} · 1 份</Dialog.Description>
            <dl className="my-4 space-y-2 rounded-xl bg-slate-50 p-4 text-sm">
              <div className="flex justify-between"><dt>本次扣除</dt><dd className="font-bold">{amount(cost(confirming))}</dd></div>
              <div className="flex justify-between"><dt>兌換後餘額</dt><dd>{amount(balance - cost(confirming))}</dd></div>
            </dl>
            <p className="text-sm text-slate-600">僅扣除{coins ? '問幣' : '積分'}，兌換後請至「我的兌換」查看券碼與期限。</p>
            {redeem.isError && <p role="alert" className="mt-2 text-sm text-red-700">{extractApiError(redeem.error, '兌換失敗，請重新確認餘額。')}</p>}
            <div className="mt-5 flex justify-end gap-3">
              <Dialog.Close disabled={redeem.isPending} className="min-h-11 rounded-lg border px-4 text-sm">取消</Dialog.Close>
              <button type="button" disabled={redeem.isPending || redeem.isError || balance < cost(confirming)} onClick={handleRedeem} className="min-h-11 rounded-lg bg-teal-800 px-4 text-sm font-semibold text-white disabled:opacity-50">{redeem.isPending ? '處理中…' : '確認兌換'}</button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>}
      </Dialog.Root>
    </section>
  );
}
