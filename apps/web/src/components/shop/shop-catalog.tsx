'use client';

import { CoinGoal } from '@/components/feedback/coin-goal';
import { useHydrated } from '@/hooks/use-hydrated';
import { useMemo, useRef, useState } from 'react';
import p from '@/components/paper/workspace.module.css';
import Link from 'next/link';
import {
  ArrowUpDown, BookOpen, Check, Info, Search, SearchX, Ticket, Wallet, X,
} from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import { useRedeem, useShopItems, type ShopItem } from '@/hooks/use-shop';
import { useWallet } from '@/hooks/use-wallet';
import { openOrder, uncertainResult, VoucherSessionError, type VoucherOrder } from '@/lib/voucher-order';
import { wenCoins } from '@/lib/rewards';
import { extractApiError } from '@/lib/extract-error';
import { CatalogTicket } from './catalog-ticket';
import {
  available, brands, indexCatalog, priceOf, searchCatalog,
  type Brand, type Payment, type SortOrder,
} from './catalog-search';

interface ShopCatalogProps {
  initialPayment?: Payment;
  compact?: boolean;
  showHeader?: boolean;
  showMyRedemptionsLink?: boolean;
}

const emptyItems: ShopItem[] = [];

export function ShopCatalog({ initialPayment = 'coins', compact = false, showHeader = true, showMyRedemptionsLink = true }: ShopCatalogProps) {
  const items = useShopItems();
  const wallet = useWallet();
  const hydrated = useHydrated();
  const redeem = useRedeem();
  const [payment, setPayment] = useState<Payment>(initialPayment);
  const [confirming, setConfirming] = useState<(ShopItem & { order: VoucherOrder }) | null>(null);
  const retrying = redeem.isError ? uncertainResult(redeem.error) : !!confirming?.order.retry;
  const [redeemed, setRedeemed] = useState(false);
  const [query, setQuery] = useState('');
  const [brand, setBrand] = useState<Brand | 'all'>('all');
  const [sort, setSort] = useState<SortOrder>('default');
  const [onlyAffordable, setOnlyAffordable] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const coins = payment === 'coins';
  const balance = (coins ? wallet.data?.cashBalance : wallet.data?.pointsBalance) ?? 0;
  const amount = (n: number, unit: Payment = payment) => unit === 'coins' ? wenCoins(n) : `${n.toLocaleString('zh-TW')} 積分`;
  const alternate = coins ? 'points' : 'coins';
  const cost = (item: ShopItem) => priceOf(item, payment);

  const products = items.data ?? emptyItems;
  const catalog = useMemo(() => indexCatalog(products), [products]);
  const options = Array.from(new Set(catalog.map(entry => entry.brand)));
  const list = searchCatalog(catalog, { query, brand, payment, balance, onlyAffordable, sort });
  const filtered = query.length > 0 || brand !== 'all' || onlyAffordable;
  const current = confirming && products.find(item => item.id === confirming.id);
  const changed = !!confirming && (!current || !available(current, cost(current)) || cost(current) !== cost(confirming));

  function clearQuery() {
    setQuery('');
    input.current?.focus();
  }
  function resetFilters() {
    clearQuery();
    setBrand('all');
    setOnlyAffordable(false);
  }
  function handleRedeem() {
    if (!confirming || redeem.isPending || (!retrying && (changed || cost(confirming) > balance))) return;
    redeem.mutate(confirming.order, {
      onSuccess: () => { setRedeemed(true); setConfirming(null); },
      onError: () => { void items.refetch(); void wallet.refetch(); },
    });
  }

  return (
    <section className="min-w-0 space-y-4 text-paper-ink">
      <div className="space-y-2">
        <div className={p.toolbar}>
          <div className="flex flex-wrap items-center gap-5">
            <h2 className="text-lg font-semibold">選擇兌換方式</h2>
            <Link href="/wallet" className="flex min-h-11 items-center gap-1 text-sm font-medium text-paper-accent hover:underline">
              <Wallet size={17} aria-hidden />查看錢包
            </Link>
          </div>
          {showHeader && (
            <div className={p.actions}>
              <Link href="/dashboard/shop" className={p.button}>
                <BookOpen size={18} aria-hidden />AI 方案
              </Link>
              {showMyRedemptionsLink && (
                <Link href="/shop/my-redemptions" className={p.button}>
                  <Ticket size={18} aria-hidden />我的兌換
                </Link>
              )}
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2.5" role="group" aria-label="選擇兌換方式">
          {(['coins', 'points'] as const).map(key => (
            <button key={key} type="button" onClick={() => setPayment(key)} aria-pressed={key === payment}
              className={`${p.payment} flex min-w-0 items-center justify-between gap-1 rounded-lg border px-3 py-2.5 text-left transition-colors sm:px-4 ${payment === key ? 'border-paper-review bg-paper-review-light text-paper-review-hover ring-1 ring-paper-review' : 'border-paper-line bg-white text-paper-muted hover:border-paper-edge'}`}>
              <span className={compact ? '' : 'sm:flex sm:items-center sm:gap-3'}>
                <span className="block text-xs font-medium sm:text-sm">{key === 'coins' ? '可用問幣' : '可用積分'}</span>
                <strong className="block text-xl tabular-nums">{hydrated && wallet.data ? (key === 'coins' ? wallet.data.cashBalance : wallet.data.pointsBalance).toLocaleString('zh-TW') : '—'}</strong>
              </span>
              <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${payment === key ? 'bg-paper-review text-white' : 'border border-paper-edge'}`}>
                {payment === key && <Check size={14} strokeWidth={3} />}
              </span>
            </button>
          ))}
        </div>
      </div>
      {coins && !compact && hydrated && wallet.data && !wallet.isError && !items.isError && (
        <CoinGoal wallet={wallet.data} items={products} />
      )}

      <div role="search" aria-label="搜尋商城" className="space-y-3">
        <p className="text-sm text-paper-muted">輸入「小七 100」找品牌與面額，或用「100 問幣」搜尋兌換成本。</p>
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-3.5 text-paper-muted" size={19} aria-hidden="true" />
          <input ref={input} type="search" value={query} maxLength={100} aria-label="搜尋禮券"
            placeholder="搜尋品牌、品名或面額" autoComplete="off" enterKeyHint="search"
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape' && query) {
                e.preventDefault();
                clearQuery();
              }
            }}
            className="h-12 min-w-0 flex-1 rounded-lg border border-paper-edge bg-[#fffdf8] pl-11 pr-12 text-base placeholder:text-paper-muted focus:border-paper-deep focus:outline-none focus:ring-2 focus:ring-paper-deep/20 [&::-webkit-search-cancel-button]:hidden" />
          {query && <button type="button" aria-label="清除搜尋" className="absolute right-0 grid h-12 w-12 place-items-center text-paper-muted hover:text-paper-ink" onClick={clearQuery}><X size={18} /></button>}
        </div>
        {(options.length > 1 || brand !== 'all') && (
          <div className="flex flex-wrap gap-1.5 sm:gap-2" role="group" aria-label="依品牌篩選">
            {(['all', ...options] as const).map(key => (
              <button key={key} type="button" aria-pressed={brand === key} onClick={() => setBrand(key)}
                className={`min-h-11 rounded-md border px-2 text-xs font-medium sm:px-3 sm:text-sm ${brand === key ? 'border-paper-accent bg-paper-accent text-white' : 'border-paper-line bg-white text-paper-muted hover:border-paper-muted'}`}>
                {key === 'all' ? '全部' : brands[key].label}
              </button>
            ))}
          </div>
        )}
      </div>

      {products.some(item => item.demo) && (
        <p className="flex items-center gap-1.5 text-xs leading-5 text-paper-brown">
          <Info size={15} aria-hidden="true" className="shrink-0" />測試禮券僅供體驗，無法於門市使用。
        </p>
      )}
      {redeemed && <p role="status" className="rounded-lg bg-paper-mist p-4 text-sm text-paper-forest">兌換成功！<Link href="/shop/my-redemptions" className="font-bold underline">查看券碼與期限</Link></p>}
      {items.isError || (hydrated && wallet.isError) ? <button type="button" className="text-sm font-semibold text-paper-deep underline" onClick={() => { void items.refetch(); void wallet.refetch(); }}>無法載入商品或餘額，按此重試</button>
        : !hydrated || items.isLoading || wallet.isLoading ? <p role="status">正在載入商品</p>
        : !products.length ? <p className="rounded-lg border border-dashed p-6 text-center text-sm">目前沒有可兌換的商品。</p> : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-x-3 border-t border-paper-line pt-2 text-sm">
              <div className="flex min-h-10 items-center gap-3">
                <p role="status" aria-live="polite" aria-atomic="true" className="font-semibold tabular-nums">共 {list.length} 項</p>
                {filtered && list.length > 0 && <button type="button" className="py-2 text-xs font-medium text-paper-deep underline" onClick={resetFilters}>清除篩選</button>}
              </div>
              <div className="flex flex-wrap items-center gap-x-4">
                <label className="flex min-h-11 cursor-pointer items-center gap-2">
                  <input type="checkbox" aria-label="只看可兌換" className="h-4 w-4 accent-paper-deep" checked={onlyAffordable} onChange={e => setOnlyAffordable(e.target.checked)} />只看可兌換
                </label>
                <div className="relative flex items-center">
                  <ArrowUpDown size={15} className="pointer-events-none absolute left-0" aria-hidden="true" />
                  <select aria-label="商品排序" className="min-h-11 cursor-pointer bg-transparent pl-5 text-sm font-medium" value={sort} onChange={e => setSort(e.target.value as SortOrder)}>
                    <option value="default">預設排序</option>
                    <option value="ascending">價格低到高</option>
                    <option value="descending">價格高到低</option>
                  </select>
                </div>
              </div>
            </div>
            {list.length === 0 ? (
              <div className="rounded-lg border border-dashed border-paper-edge bg-paper-sand p-7 text-center text-sm">
                <SearchX size={28} className="mx-auto mb-2 text-paper-muted" aria-hidden="true" />
                <p className="font-semibold">沒有符合條件的商品</p>
                <p className="mt-1 text-paper-muted">{onlyAffordable ? '可切換兌換方式，或關閉「只看可兌換」。' : '試試其他品牌、品名或面額。'}</p>
                <button type="button" onClick={resetFilters} className="mt-3 min-h-11 rounded-lg border bg-white px-5 font-semibold text-paper-deep">清除篩選</button>
              </div>
            ) : (
              <div className={`grid gap-4 ${compact ? '' : 'sm:grid-cols-2 lg:grid-cols-3'}`}>
                {list.map(entry => {
                  const { item, description } = entry;
                  const price = cost(item);
                  const otherPrice = priceOf(item, alternate);
                  const valid = available(item, price);
                  const affordable = valid && balance >= price;
                  return (
                    <article key={item.id} aria-label={item.name} className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-paper-line bg-white">
                      <CatalogTicket entry={entry} />
                      <div className="flex flex-1 flex-col justify-end gap-3 p-4">
                        {description && <p className="flex-1 break-words text-sm leading-6 text-paper-muted">{description}</p>}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <strong className="block text-lg tabular-nums">{valid ? amount(price) : item.stockQty === 0 ? '已售完' : '未開放'}</strong>
                            {valid && available(item, otherPrice) && (
                              <span className="block text-xs tabular-nums text-paper-muted">或 {amount(otherPrice, alternate)}</span>
                            )}
                            {item.stockQty >= 0 && <span className="block text-xs text-paper-muted">剩餘 {item.stockQty} 份</span>}
                          </div>
                          <button type="button" disabled={!affordable || redeem.isPending} onClick={() => { redeem.reset(); setRedeemed(false); setConfirming({ ...item, order: openOrder(item.id, payment, cost(item)) }); }}
                            className="min-h-11 rounded-lg bg-paper-reward px-4 text-sm font-semibold text-white enabled:hover:bg-paper-deep disabled:bg-paper-sand disabled:text-paper-muted">
                            {affordable ? '立即兌換' : !valid ? '暫時無法兌換' : `還差 ${amount(price - balance)}`}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
      <Dialog.Root open={!!confirming} onOpenChange={open => { if (!open && !redeem.isPending) setConfirming(null); }}>
        {confirming && <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[60] bg-paper-ink/45" />
          <Dialog.Content data-paper="shop" className={`${p.dialog} fixed left-1/2 top-1/2 z-[61] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 p-6`}>
            <Dialog.Title className="text-lg font-bold">確認兌換</Dialog.Title>
            <Dialog.Description className="mt-2 text-sm text-paper-ink">{confirming.name} · 1 份</Dialog.Description>
            <dl className={p.review}>
              <div><dt>本次扣除</dt><dd><strong>{amount(cost(confirming))}</strong></dd></div>
              {!retrying && !changed && <div><dt>兌換後餘額</dt><dd>{amount(balance - cost(confirming))}</dd></div>}
            </dl>
            <p className="text-sm text-paper-muted">僅扣除{coins ? '問幣' : '積分'}，兌換後請至「我的兌換」查看券碼與期限。</p>
            {confirming.demo && <p className="mt-2 text-xs text-paper-brown">測試禮券無法於門市或線上消費。</p>}
            {retrying && <p role="alert" className="mt-3 text-sm text-paper-brown">
              上次兌換結果尚未確認。重試會沿用同一筆訂單，已成功的兌換不會再次扣款。
              <Link className="ml-1 font-semibold underline" href="/shop/my-redemptions">查看我的兌換</Link>
            </p>}
            {!retrying && changed && <p role="alert" className="mt-2 text-sm text-red-700">商品或價格已變更，請關閉後重新選擇。</p>}
            {!retrying && !changed && redeem.isError && <p role="alert" className="mt-2 text-sm text-red-700">{redeem.error instanceof VoucherSessionError ? redeem.error.message : extractApiError(redeem.error, '兌換失敗，請重新確認餘額。')}</p>}
            <div className="mt-5 flex justify-end gap-3">
              <Dialog.Close disabled={redeem.isPending} className="min-h-11 rounded-lg border border-paper-edge px-4 text-sm hover:bg-paper-sand">取消</Dialog.Close>
              <button type="button" disabled={redeem.isPending || (!retrying && (changed || redeem.isError || balance < cost(confirming)))} onClick={handleRedeem} className="min-h-11 rounded-lg bg-paper-review px-4 text-sm font-semibold text-white enabled:hover:bg-paper-review-hover disabled:bg-paper-sand disabled:text-paper-muted">{redeem.isPending ? '處理中…' : retrying ? '重試同一筆兌換' : '確認兌換'}</button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>}
      </Dialog.Root>
    </section>
  );
}
