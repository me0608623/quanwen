'use client';
import { useState, type CSSProperties } from 'react';
import { Sprout, Shell, MoonStar, Sun, Gem, Crown } from 'lucide-react';
import { levels, pool, prizeRange } from '@/lib/card-levels';
import { ScratchCard } from './scratch-card';
import s from './card-pool.module.css';
export function CardTerms({ cards, target }: { cards?: number[] | null; target?: number }) {
  const { count, quantities } = pool(cards);
  if (!count) return null;
  const ranges = Array.from(
    { length: Math.min(4, count) },
    (_, i) =>
      Math.floor((i * Number(target)) / count) + 1 + '–' + Math.floor(((i + 1) * Number(target)) / count),
  );
  return (
    <details className={s.terms}>
      <summary>經典刮刮卡 · 共 {count} 張</summary>
      {quantities.map(
        (n, i) =>
          n > 0 && (
            <div key={i}>
              {levels[i].name}卡 × {n}　{prizeRange(levels[i].price, n)} 問幣
            </div>
          ),
      )}
      <p>
        依審核通過順序分段，每段隨機發一張，每人最多一張。
        {target && target >= count ? '區間為第 ' + ranges.join('、') + (count > 4 ? '…' : '') + ' 份。' : ''}
      </p>
      <p>
        同級每 10 張依低至高分為 1、2、4、2、1 張，嫩芽卡為 3、4、3
        張。零頭成對配平，奇數留一張面額。獎額在面額 ±20% 內，單張固定面額。
      </p>
      <p>結案並完成待審後，剩餘卡片從未得獎者中補抽，無人可發的餘額退回。問幣自動入帳，不刮也保留。</p>
    </details>
  );
}
export function CardPool({
  cards,
  target,
  change,
  disabled = false,
}: {
  cards?: number[];
  target: number;
  change: (cards?: number[]) => void;
  disabled?: boolean;
}) {
  const { count, quantities, cost } = pool(cards);
  const [tier, select] = useState(Math.max(0, quantities.findIndex(Boolean)));
  const active = levels[tier];
  const limit = Math.min(target, 1000);
  function set(i: number, n: number) {
    const next = quantities.map((value, j) =>
      i === j ? Math.min(1000, Math.max(0, Math.trunc(n) || 0)) : value,
    );
    change(next.some(Boolean) ? next : undefined);
  }
  return (
    <details className={s.box} open={count > 0 || undefined}>
      <summary>
        加碼刮刮卡 <span>{count ? count + ' 張 · ' + cost + ' 問幣' : '選擇等級'}</span>
      </summary>
      <p>發卷者於發布時一次購買。每張都有獎，可搭配固定問幣。</p>
      <fieldset disabled={disabled} className={s.grid}>
        {levels.map((l, i) => {
          const Icon = { Sprout, Shell, MoonStar, Sun, Gem, Crown }[l.icon];
          return (
            <div
              key={i}
              data-selected={tier === i}
              style={{ '--dark': l.ink, '--tint': l.glow } as CSSProperties}
            >
              <button
                type="button"
                aria-pressed={tier === i}
                onClick={() => select(i)}
                aria-label={'預覽' + l.name + '卡'}
              >
                <Icon size={24} />
                <b>{l.name}卡</b>
                <span>{l.price} 問幣／張</span>
                <small>{prizeRange(l.price, quantities[i])} 問幣</small>
              </button>
              <div className={s.step}>
                <button
                  type="button"
                  aria-label={'減少' + l.name + '卡'}
                  disabled={!quantities[i]}
                  onClick={() => {
                    select(i);
                    set(i, quantities[i] - 1);
                  }}
                >
                  −
                </button>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="1000"
                  aria-label={l.name + '卡張數'}
                  value={quantities[i] || ''}
                  placeholder="0"
                  onFocus={() => select(i)}
                  onChange={(e) => set(i, e.target.valueAsNumber)}
                />
                <button
                  type="button"
                  aria-label={'增加' + l.name + '卡'}
                  onClick={() => {
                    select(i);
                    set(i, quantities[i] + 1);
                  }}
                  disabled={count >= limit}
                >
                  ＋
                </button>
              </div>
            </div>
          );
        })}
      </fieldset>
      <div className={s.total}>
        <b>
          {count} 張 · {cost.toLocaleString('zh-TW')} 問幣
        </b>
        {!disabled && count > 0 && (
          <button type="button" onClick={() => change()}>
            清空
          </button>
        )}
      </div>
      {count > limit && <p role="alert">請減至 {limit} 張以內，張數不可超過收件上限或 1,000 張。</p>}
      {quantities.includes(1) && <p>單一等級只買一張時，獎勵固定為該張面額。</p>}
      <CardTerms cards={cards} target={target} />
      <ScratchCard key={tier} state="preview" tier={tier} amount={active.price} style="jade" />
    </details>
  );
}
