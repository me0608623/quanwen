'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Calculator } from 'lucide-react';
import { api } from '@/lib/api';
import { type Plan, price, shopResult, platformResult } from './plan-math';

const labels = { standard: '標準', express: '快速', urgent: '緊急', critical: '超急' };
const fmt = (x: number) => x.toLocaleString('zh-TW');
const pct = (x: number | null) => (x === null ? '—' : x.toFixed(1) + '%');
const unit = (x: number | null) => (x === null ? '—' : fmt(x) + ' 問幣');
const integer = (x: string, min: number, max: number) =>
  /^\d+$/.test(x) && Number(x) >= min && Number(x) <= max;
const fields = {
  target: ['目標份數', 1, 10000],
  base: ['每份基準問幣', 0, 1000],
  valid: ['預計有效份數', 0, 10000],
  redeemed: ['預計核銷張數', 0, 10000],
  sale: ['每筆實收', 0, 1000000],
  cost: ['每筆商品成本', 0, 1000000],
  gift: ['每筆額外贈品成本', 0, 1000000],
  fixed: ['每案直接成本', 0, 1000000],
  variable: ['每份處理成本', 0, 1000000],
} as const;
type Key = keyof typeof fields;
const initial = {
  target: '50',
  base: '10',
  valid: '40',
  redeemed: '8',
  sale: '150',
  cost: '70',
  gift: '10',
  fixed: '0',
  variable: '0',
};

export function Pricing({ admin = false }: { admin?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="min-w-0 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 sm:px-5"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer py-2 text-base font-semibold">
        <Calculator className="mx-1 inline text-teal-800" size={19} />
        {admin ? '企業方案定價與平台毛利' : '企業方案定價與到店損益'}
      </summary>
      {open && <CalculatorBody admin={admin} />}
    </details>
  );
}
export function CalculatorBody({ admin }: { admin: boolean }) {
  const [v, set] = useState({ ...initial });
  const [fullTerm, term] = useState(true);
  const [chosen, choose] = useState<Plan['tier']>('standard');
  const numberField = (k: Key) => {
    const [label, min, max] = fields[k];
    return (
      <label key={k} className="min-w-0 text-sm font-medium">
        {label}
        <input
          aria-label={label}
          className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base font-normal tabular-nums"
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          value={v[k]}
          onChange={(e) => set({ ...v, [k]: e.target.value })}
        />
      </label>
    );
  };
  const validKey = (k: Key) => integer(v[k], fields[k][1], fields[k][2]);
  const reward = Number(v.base);
  const query = useQuery<Plan[]>({
    queryKey: ['enterprise-prices', reward],
    retry: 1,
    staleTime: 30000,
    enabled: validKey('base'),
    queryFn: async () => (await api.get('/promotions/business/plans', { params: { reward } })).data,
  });
  const scenario = { target: Number(v.target), valid: Number(v.valid), fullTerm };
  const ok = validKey('base') && validKey('target') && validKey('valid') && scenario.valid <= scenario.target;
  const plans = ok ? (query.data ?? []) : [];
  const plan = plans.find((x) => x.tier === chosen) ?? plans[0];
  const q = plan && price(plan, scenario);
  const keys: Key[] = admin ? ['fixed', 'variable'] : ['redeemed', 'sale', 'cost', 'gift'];
  const validCosts = keys.every(validKey) && (admin || Number(v.redeemed) <= scenario.valid);
  const shop = q && validCosts && shopResult(q, +v.redeemed, +v.sale, +v.cost, +v.gift);
  const platform = q && validCosts && platformResult(q, scenario.valid, +v.fixed, +v.variable);
  const metrics = (lines: [string, string][]) => (
    <dl className="grid grid-cols-2 gap-3 rounded-xl bg-teal-50 p-4 text-teal-950 md:grid-cols-4">
      {lines.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs">{label}</dt>
          <dd className="mt-1 break-words text-base font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <div className="space-y-4 py-2 leading-6">
      <p>比較站內固定獎勵方案。下列數字為試算範例，可自行調整。試算不會上架或扣款，成本假設只在本頁使用。</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {numberField('target')}
        {numberField('base')}
        {numberField('valid')}
      </div>
      {!ok ? (
        <p role="alert">目標為 1 至 10,000 份，基準為 0 至 1,000 問幣。請輸入整數，有效份數不得超過目標。</p>
      ) : query.isError ? (
        <p role="alert">
          無法取得費率。
          <button type="button" className="p-2 underline" onClick={() => query.refetch()}>
            重試
          </button>
        </p>
      ) : !plan ? (
        <p role="status">正在讀取計費規則…</p>
      ) : (
        <>
          {reward > 0 && (
            <label className="flex items-start gap-2">
              <input
                className="mt-1 size-5 shrink-0"
                type="checkbox"
                checked={fullTerm}
                onChange={(e) => term(e.target.checked)}
              />
              超急方案完整開放 24 小時，未提早結案或暫停
            </label>
          )}
          <div role="group" aria-label="比較方案" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {plans.map((x) => {
              const row = price(x, scenario);
              return (
                <button
                  type="button"
                  key={x.tier}
                  aria-pressed={x.tier === plan.tier}
                  className="min-w-0 rounded-xl border border-slate-300 p-3 text-left leading-6 tabular-nums aria-pressed:border-teal-800 aria-pressed:bg-teal-50 aria-pressed:ring-1 aria-pressed:ring-teal-800"
                  onClick={() => choose(x.tier)}
                >
                  <span className="block font-bold">
                    {x.days
                      ? labels[x.tier] + ' · ' + (x.days === 1 ? '24 小時' : x.days + ' 天')
                      : '純優惠券'}
                  </span>
                  <span className="block text-xs leading-6">
                    每份 {x.unitReward} + 手續費 {x.fee}
                  </span>
                  <span className="block font-semibold">預留 {unit(row.reserve)}</span>
                  <span className={row.blocked ? 'text-red-800' : 'text-teal-800'}>
                    {row.blocked ? '超過方案上限' : '實付 ' + unit(row.net)}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="text-xs leading-5 text-slate-600">
            手續費逐份向上取整。一般方案只退未使用額。超急須通過名額與風險檢查，完整開放未達標且複核完成後才全退。廣告點數另計。封閉快速上架使用標準方案。
          </p>
          {q.blocked ? (
            <p role="alert">超急每案最多預留 {unit(plan.ceiling)}。請降低份數或獎勵再試算。</p>
          ) : (
            <>
              <p className="rounded-lg bg-slate-50 p-3">
                預留 {unit(q.reserve)}，結案預估退回 {unit(q.refund)}，店家實付 <strong>{unit(q.net)}</strong>
                。{q.subsidy > 0 && '平台負擔已付獎勵與手續費。'}
              </p>
              <h3 className="font-semibold">{admin ? '平台毛利假設' : '到店損益假設'}</h3>
              <p className="text-xs leading-5 text-slate-600">
                {admin
                  ? '請填入每案固定履約成本及每份有效回覆的處理成本，包含 AI、金流、人工等直接成本。預設為零，請依實際成本調整。'
                  : '請以等值問幣輸入。每筆實收為折扣後金額，贈品成本請勿與商品成本重複計入。假設每張核銷券對應一筆新增消費。'}
              </p>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{keys.map(numberField)}</div>
              {!validCosts ? (
                <p role="alert">金額需為 0 至 1,000,000 的整數。{!admin && '核銷張數不可超過有效份數。'}</p>
              ) : admin && platform ? (
                <>
                  {metrics([
                    ['手續費收入', unit(q.fees)],
                    ['平台補貼', unit(q.subsidy)],
                    ['履約直接成本', unit(platform.direct)],
                    ['預估平台毛利', unit(platform.gross)],
                  ])}
                  <p role="status">
                    毛利率 {pct(platform.rate)} · 目前情境每份須覆蓋 {unit(platform.requiredFee)}
                    。以手續費為分母，扣除補貼與履約直接成本。未包含固定營運開銷。
                  </p>
                </>
              ) : (
                shop && (
                  <>
                    {metrics([
                      ['到店商品毛利', unit(shop.gross)],
                      ['商品毛利率', pct(shop.rate)],
                      ['扣除問卷後損益', unit(shop.after)],
                      ['損益兩平核銷數', shop.breakEven === null ? '無法回本' : fmt(shop.breakEven) + ' 張'],
                    ])}
                    {shop.breakEven !== null && shop.breakEven > scenario.valid && (
                      <p role="status">即使預估有效填答者全部核銷，仍不足以回本。</p>
                    )}
                  </>
                )
              )}
            </>
          )}
        </>
      )}
      <button
        type="button"
        className="min-h-11 font-medium text-teal-800 underline"
        onClick={() => {
          set({ ...initial });
          choose('standard');
          term(true);
        }}
      >
        還原試算範例
      </button>
    </div>
  );
}
