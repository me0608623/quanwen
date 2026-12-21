'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, CircleCheck, Ticket } from 'lucide-react';
import { available, priceOf } from '@/components/shop/catalog-search';
import { useShopItems, type ShopItem } from '@/hooks/use-shop';
import { useWallet, type Wallet } from '@/hooks/use-wallet';
import { wenCoins } from '@/lib/rewards';
import s from './feedback.module.css';

export function getCoinGoal(items: ShopItem[], balance: number, chosen: string) {
  if (!Number.isSafeInteger(balance) || balance < 0) return null;
  const options = items.filter(item => available(item, priceOf(item, 'coins')))
    .sort((a, b) => a.costCoins - b.costCoins);
  if (!options.length) return null;
  const pinned = chosen && options.find(item => item.id === chosen);
  const target = pinned || options.find(item => item.costCoins > balance) || options[options.length - 1];
  return {
    target, options, pinned: !!pinned, unavailable: !!chosen && !pinned,
    affordable: options.filter(item => item.costCoins <= balance).length,
    remaining: Math.max(0, target.costCoins - balance),
  };
}

type Props = { wallet: Wallet; items: ShopItem[]; showLink?: boolean };

export function CoinGoal(props: Props) {
  // Never carry a previous member's selection across an account switch.
  return props.wallet.userId ? <GoalPicker key={props.wallet.userId} {...props} /> : null;
}

function GoalPicker({ wallet, items, showLink }: Props) {
  const key = 'qw:coin-goal:' + wallet.userId;
  const [choice, setChoice] = useState(() => {
    try { return localStorage.getItem(key) || ''; } catch { return ''; }
  });
  const [temporary, setTemporary] = useState(false);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        setChoice(event.newValue || '');
        setTemporary(false);
      }
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [key]);

  function choose(id: string) {
    setChoice(id);
    try {
      if (id) localStorage.setItem(key, id);
      else localStorage.removeItem(key);
      setTemporary(false);
    } catch { setTemporary(true); }
  }

  const balance = wallet.cashBalance;
  const goal = getCoinGoal(items, balance, choice);
  if (!goal) return null;
  const { target, options, pinned, unavailable, affordable, remaining } = goal;
  const mixedCatalog = options.some(item => !item.demo);
  const Mark = remaining ? Ticket : CircleCheck;
  return (
    <section aria-label="問幣兌換進度" className={s.goal} data-reached={remaining === 0}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <h2 className={s.goalTitle}><Mark aria-hidden size={20} />{pinned ? '我的兌換目標' : '問幣里程碑'}</h2>
          {showLink && <Link href="/shop" className="inline-flex items-center gap-1 text-sm font-semibold underline underline-offset-4">前往商店 <ArrowRight size={15} aria-hidden /></Link>}
        </div>
        <div className={s.meter} role="progressbar" aria-label="目標問幣" aria-valuemin={0}
          aria-valuenow={Math.min(balance, target.costCoins)} aria-valuemax={target.costCoins}
          aria-valuetext={`可用 ${wenCoins(balance)}，目標 ${wenCoins(target.costCoins)}`}>
          <span style={{ width: Math.min(100, balance * 100 / target.costCoins) + '%' }} />
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm tabular-nums">
          <span>可用 {wenCoins(balance)} · 已可兌換 {affordable} 款</span>
          <strong role="status" className={remaining ? 'text-paper-reward' : 'text-paper-resume'}>
            {remaining ? '還差 ' + wenCoins(remaining) : pinned ? '目標達成！' : '問幣已足夠'}
          </strong>
        </div>
        {unavailable && <p className="mt-1 text-sm">原目標暫時無法兌換，以下為其他可選商品。</p>}
        <p className="mt-1 text-sm">
          {target.name} <span className="whitespace-nowrap">· {wenCoins(target.costCoins)}{target.demo ? '（測試品）' : ''}</span>
        </p>
      </div>
      <label className={s.goalPicker}>
        <span className="mb-1 block text-xs">選擇兌換目標（僅存此裝置）{!mixedCatalog && ' · 全為測試品'}</span>
        <select aria-label="選擇兌換目標" value={pinned ? choice : unavailable ? 'unavailable' : ''}
          onChange={event => choose(event.target.value)}>
          {unavailable && <option value="unavailable" disabled>原目標暫不可用</option>}
          <option value="">自動顯示下一個門檻</option>
          {options.map(item => <option key={item.id} value={item.id}>
            {item.name} · {wenCoins(item.costCoins)}{item.demo && mixedCatalog ? '（測試品）' : ''}
          </option>)}
        </select>
        {temporary && <span className="text-xs">無法儲存，本次選擇只在此頁有效。</span>}
      </label>
    </section>
  );
}

export function TaskCoinGoal({ userId }: { userId: string }) {
  const wallet = useWallet();
  const items = useShopItems();
  if (!wallet.data || wallet.data.userId !== userId || !items.data || items.isError || wallet.isError) return null;
  return <div className="mb-5 empty:hidden"><CoinGoal wallet={wallet.data} items={items.data} showLink /></div>;
}
