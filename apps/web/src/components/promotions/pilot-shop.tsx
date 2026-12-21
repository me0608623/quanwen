'use client';

import { IssuePass } from './pilot-passes';
import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw, Store } from 'lucide-react';
import { useBudgetCheck } from '@/hooks/use-surveys';
import { api } from '@/lib/api';
import { formatDateTime, taipeiDateKey } from '@/lib/datetime';
import { field } from './enterprise';
import { box, primary, secondary, IntentLog, PilotMetrics, usePilotAction } from './pilot-common';
import {
  choices,
  inviteLabel,
  pilotPath,
  stages,
  type Choice,
  type FormInfo,
  type Pilot,
} from './pilot-model';

type Account = {
  feeRate?: number;
  pilot: Pilot | null;
  options: Pick<FormInfo, 'id' | 'title' | 'status'>[];
};

function ChooseSurvey({
  id,
  options,
  feeRate,
}: {
  feeRate?: number;
  id: string;
  options: Account['options'];
}) {
  const [chosen, setChosen] = useState('');
  const [coupon, setCoupon] = useState('');
  const [target, setTarget] = useState('20');
  const [reward, setReward] = useState('10');
  const [validity, setValidity] = useState(35);
  const estimate =
    typeof feeRate === 'number' &&
    feeRate >= 0 &&
    target &&
    reward &&
    Number.isInteger(+target) &&
    +target > 0 &&
    +target <= 100 &&
    Number.isInteger(+reward) &&
    +reward >= 0 &&
    +reward <= 100
      ? { quantity: +target, unit: +reward, fee: Math.ceil(+reward * feeRate) }
      : null;
  const { post, busy, notice } = usePilotAction();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        post(
          id + '/survey',
          chosen
            ? { surveyId: chosen }
            : {
                coupon: coupon.trim(),
                target: Number(target),
                reward: Number(reward),
                validity,
              },
          '已設定追蹤問卷。',
        );
      }}
    >
      <label className="block font-medium">
        試營運問卷
        <select
          className={field}
          aria-label="試營運問卷"
          value={chosen}
          onChange={(e) => setChosen(e.target.value)}
        >
          <option value="">建立五題到店體驗草稿</option>
          {options.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}（{stages[s.status]}）
            </option>
          ))}
        </select>
      </label>
      {!chosen ? (
        <>
          <p className="leading-6 text-slate-600">
            含整體體驗、商品、服務、再次光顧與改善建議。草稿預設關閉 AI 掃描。
          </p>
          <label className="block">
            到店優惠內容
            <input
              className={field}
              placeholder="例如，任一套餐加贈紅茶一杯"
              aria-label="到店優惠內容"
              required
              minLength={2}
              maxLength={80}
              value={coupon}
              onChange={(e) => setCoupon(e.target.value)}
            />
          </label>
          <label className="block">
            優惠券效期
            <select
              className={field}
              aria-label="優惠券效期"
              value={validity}
              onChange={(e) => setValidity(Number(e.target.value))}
            >
              {[21, 35, 60].map((days) => (
                <option key={days} value={days}>
                  建立草稿起 {days} 天
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="min-w-0">
              目標份數
              <input
                className={field}
                aria-label="目標份數"
                required
                type="number"
                min={1}
                max={100}
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              />
            </label>
            <label className="min-w-0">
              每份問幣
              <input
                className={field}
                aria-label="每份問幣"
                required
                type="number"
                min={0}
                max={100}
                value={reward}
                onChange={(e) => setReward(e.target.value)}
              />
            </label>
          </div>
          {estimate && (
            <div role="status" className="space-y-1 rounded-lg bg-teal-50 p-3 text-teal-950">
              <p className="font-semibold">
                預計預留 {estimate.quantity * (estimate.unit + estimate.fee)} 問幣
              </p>
              <p>
                每份 {estimate.unit} 問幣 + 手續費 {estimate.fee} 問幣，合計 {estimate.quantity} 份
              </p>
              <p>最多發出 {estimate.quantity} 張券，店家提供的優惠成本另計。</p>
            </div>
          )}
          <p className="text-xs leading-5 text-slate-600">
            草稿不扣款，也不會自動發布。發布前請確認受眾與含手續費預算。
          </p>
        </>
      ) : (
        <p>每家店追蹤一份問卷。品牌問卷上架後無法更換追蹤對象。</p>
      )}
      <button className={primary} disabled={busy || (!chosen && coupon.trim().length < 2)}>
        {chosen ? '追蹤這份問卷' : '建立試營運草稿'}
      </button>
      {notice}
    </form>
  );
}

function BeforeLaunch({ form, id }: { form: FormInfo; id: string }) {
  const [confirmed, setConfirmed] = useState<number>();
  const budget = useBudgetCheck(form.id, form.status === 'draft');
  const { busy, post, notice } = usePilotAction();
  return (
    <div className="space-y-3 leading-6">
      <p className="break-words font-semibold">
        {form.title} · {stages[form.status]}
      </p>
      <ul className="space-y-1 rounded-lg bg-slate-50 p-3">
        <li>
          題目 {form.questions} 題 · 目標 {form.target} 份 · 每份 {form.reward} 問幣
        </li>
        <li className="break-words">
          {form.brand && form.coupon && form.couponUntil
            ? '優惠券「' + form.coupon + '」至 ' + formatDateTime(form.couponUntil)
            : '請在編輯器啟用品牌券並設定效期'}
        </li>
        {budget.data && (
          <li>
            含手續費需預留 {budget.data.requiredAmount} 問幣 · 可用 {budget.data.walletBalance} 問幣
            {!budget.data.sufficient && <span className="font-semibold text-red-700"> · 預算不足</span>}
          </li>
        )}
        {budget.isError && <li>暫時無法核對預算，請至編輯器確認。</li>}
      </ul>
      <p className="text-slate-600">
        上架後僅限持有專屬邀請碼的填答帳號。
        {form.restricted ? '填答者也必須符合你設定的受眾條件。' : '轉傳網址無法加入。'}
      </p>
      {form.quick &&
        form.brand &&
        form.coupon &&
        form.couponUntil &&
        budget.data?.sufficient &&
        !budget.isError && (
          <div className="space-y-3 rounded-xl border border-teal-200 bg-teal-50 p-3">
            <details>
              <summary className="cursor-pointer font-semibold">核對五題範本</summary>
              <ol className="list-decimal space-y-1 pl-5">
                <li>你對這次到店體驗的整體評價如何？</li>
                <li>你對商品品質滿意嗎？</li>
                <li>你對門市服務滿意嗎？</li>
                <li>你願意再次光顧嗎？</li>
                <li>最希望我們改善什麼？請勿填寫個人資料。（選填）</li>
              </ol>
            </details>
            <p>
              採用原始範本，未啟用 AI 掃描。
              {form.reward > 0 ? '收件 14 天或額滿截止。' : '請在收件完成後手動結案。'}
            </p>
            <label className="flex items-start gap-2">
              <input
                className="mt-1 h-5 w-5 shrink-0"
                type="checkbox"
                checked={confirmed === budget.data.requiredAmount}
                onChange={(e) => setConfirmed(e.target.checked ? budget.data?.requiredAmount : undefined)}
              />
              我已確認題目與優惠，同意預留 {budget.data.requiredAmount} 問幣
            </label>
            <button
              type="button"
              className={primary + ' w-full'}
              disabled={busy || budget.isFetching || confirmed !== budget.data.requiredAmount}
              onClick={() => {
                post(
                  id + '/launch',
                  { surveyId: form.id, budget: confirmed },
                  '已封閉上架，可邀請指定帳號試填。',
                );
                setConfirmed(undefined);
              }}
            >
              確認封閉上架
            </button>
          </div>
        )}
      <div className="flex flex-wrap gap-2">
        <Link className={secondary} href={'/dashboard/surveys/' + form.id}>
          編輯與確認發布
        </Link>
        <button
          type="button"
          className={secondary}
          disabled={busy}
          onClick={() => {
            if (window.confirm('解除後將保留草稿，但不再限制為封閉試填。確定解除？'))
              post(id + '/unlink', { surveyId: form.id }, '已解除追蹤，保留原問卷。');
          }}
        >
          解除追蹤
        </button>
      </div>
      {notice}
    </div>
  );
}

function Reply({ p }: { p: Pilot }) {
  const latest = p.history[0];
  const [choice, setChoice] = useState<Choice | ''>('');
  const [reason, setReason] = useState('');
  const [day, setDay] = useState('');
  const { post, busy, notice } = usePilotAction();
  return (
    <div className="space-y-3 border-t pt-4">
      <h3 className="text-base font-semibold">下次還會使用券問推廣嗎？</h3>
      {latest && <IntentLog p={p} />}
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (choice)
            post(
              p.id + '/intent',
              {
                choice,
                reason: reason.trim(),
                followOn: choice === 'no' ? null : day || null,
                revision: latest?.revision ?? 0,
              },
              '已儲存續購意願。',
            );
        }}
      >
        <fieldset className="grid min-w-0 gap-2 sm:flex sm:flex-wrap">
          <legend className="sr-only">續購意願</legend>
          {(Object.keys(choices) as Choice[]).map((value) => (
            <label
              className={
                secondary +
                (choice === value ? ' border-teal-700 text-teal-900 ring-1 ring-teal-700' : '') +
                ' cursor-pointer max-sm:justify-start'
              }
              key={value}
            >
              <input
                type="radio"
                className="accent-teal-800"
                name="choice"
                checked={choice === value}
                value={value}
                onChange={() => setChoice(value)}
              />
              {choices[value]}
            </label>
          ))}
        </fieldset>
        {choice && (
          <>
            <label className="block">
              原因或建議（選填）
              <textarea
                aria-label="原因或建議"
                placeholder="請勿填入姓名或聯絡資料"
                value={reason}
                maxLength={240}
                className={field}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            {choice !== 'no' && (
              <label className="block">
                希望聯絡日期（選填，台北時間）
                <input
                  type="date"
                  aria-label="希望聯絡日期"
                  min={taipeiDateKey()}
                  value={day}
                  onChange={(e) => setDay(e.target.value)}
                  className={field}
                />
              </label>
            )}
            <button className={primary} disabled={busy}>
              {latest ? '更新續購意願' : '送出續購意願'}
            </button>
          </>
        )}
        <p className="text-xs leading-5 text-slate-600">
          回覆僅供營運團隊追蹤，不會自動續約或扣款。填寫日期代表同意團隊當天以認證信箱聯絡。
        </p>
        {notice}
      </form>
    </div>
  );
}

export function usePilotShop(id?:string) {
  return useQuery({
    enabled: !!id,
    queryKey: ['merchant-pilot', 'shop', id],
    queryFn: async () => (await api.get<Account>(pilotPath)).data,
  });
}

export function PilotShop({ id }: { id: string }) {
  const query = usePilotShop(id);
  const { post, busy, notice } = usePilotAction();
  const p = query.data?.pilot;
  if (query.isError)
    return (
      <p role="alert">
        無法載入試營運資料。
        <button onClick={() => query.refetch()} className={secondary}>
          重試
        </button>
      </p>
    );
  if (!p || p.enterpriseId !== id) return null;
  const s = p.survey;
  return (
    <section className={box} aria-label="店家封閉試營運">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Store size={20} className="text-teal-800" />
          店家封閉試營運
        </h2>
        <button className={secondary} disabled={query.isFetching} onClick={() => query.refetch()}>
          <RefreshCw size={15} />
          更新進度
        </button>
      </div>
      {p.state === 'invited' ? (
        <>
          <p className="leading-6">
            邀請 {p.name} 參與 3–5
            家店的試營運。追蹤一份品牌問卷的填答成本與到店核銷率，並向營運團隊回覆續購意願。接受邀請不會扣款。
          </p>
          <p>請於 {formatDateTime(p.expiresAt)} 前回覆。</p>
          <div className="flex flex-wrap gap-2">
            {(['accept', 'decline'] as const).map((v) => (
              <button
                key={v}
                disabled={busy}
                className={v === 'accept' ? primary : secondary}
                onClick={() =>
                  post(p.id + '/decision', { action: v }, v === 'accept' ? '已加入試營運。' : '已婉拒邀請。')
                }
              >
                {v === 'accept' ? '接受邀請' : '婉拒邀請'}
              </button>
            ))}
          </div>
        </>
      ) : p.state === 'accepted' ? (
        !s ? (
          <ChooseSurvey id={p.id} feeRate={query.data?.feeRate} options={query.data?.options ?? []} />
        ) : !s.tracked ? (
          <BeforeLaunch key={s.id} form={s} id={p.id} />
        ) : (
          <>
            <p className="break-words text-base font-semibold">
              {s.title} · {stages[s.status]}
            </p>
            {s.publishedAt && (
              <p className="text-xs text-slate-600">
                上架於 {formatDateTime(s.publishedAt)}
                {s.expiresAt ? ' · 截止 ' + formatDateTime(s.expiresAt) : ''}
              </p>
            )}
            {s.status === 'published' && <IssuePass id={p.id} key={p.id} />}
            <PilotMetrics p={p} />
            <div className="flex flex-wrap gap-2">
              <Link className={secondary} href={'/dashboard/surveys/' + s.id + '/stats'}>
                查看問卷統計
              </Link>
              <a className={secondary} href="#merchant-checkout">
                前往門市核銷
              </a>
            </div>
            <Reply p={p} key={p.history[0]?.revision ?? 0} />
          </>
        )
      ) : (
        <p>本輪{inviteLabel[p.state]}。如需再次參與，請洽營運團隊。</p>
      )}
      {notice}
    </section>
  );
}
