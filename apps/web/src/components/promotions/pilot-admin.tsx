'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw, Send } from 'lucide-react';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/datetime';
import { field, type Enterprise } from './enterprise';
import { box, primary, secondary, IntentLog, PilotMetrics, PilotNumbers, usePilotAction } from './pilot-common';
import { followStatus, inviteLabel, pilotPath, ratio, stages, stats, type Pilot } from './pilot-model';

function Shop({ p }: { p: Pilot }) {
  const { busy, post, notice } = usePilotAction();
  const [confirm, setConfirm] = useState(false);
  const active = p.state === 'accepted';
  const canEnd = active && (!p.survey || p.survey.status === 'closed');
  const answer = p.history[0];
  const contact = active && followStatus(answer) === '待聯絡';
  return (
    <article className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="break-all text-base font-semibold">{p.name}</h3>
        <span className="rounded-md bg-slate-100 px-2 py-1 text-xs">
          {inviteLabel[p.state]}
          {p.survey && ' · ' + stages[p.survey.status]}
        </span>
      </div>
      <p className="text-xs leading-5 text-slate-600">
        邀請於 {formatDateTime(p.invitedAt)} {p.state === 'invited' && ' · 到期 ' + formatDateTime(p.expiresAt)}
        {p.acceptedAt && ' · 加入於 ' + formatDateTime(p.acceptedAt)}
      </p>
      {p.survey && <p className="break-words font-medium">{p.survey.title}</p>}
      {active && !p.survey && <p className="text-slate-600">等待店家建立或選取品牌問卷</p>}
      {p.survey?.tracked && (
        <>
          <PilotMetrics p={p} />
          <IntentLog p={p} />
        </>
      )}
      {contact && (
        <button
          className={secondary}
          disabled={busy}
          onClick={() => post(p.id + '/contact', { revision: answer.revision }, '已登記聯絡紀錄。')}
        >
          {followStatus(answer)} · 登記已聯絡
        </button>
      )}
      {(canEnd || p.state === 'invited') &&
        (confirm ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="w-full text-sm">
              {canEnd ? '結束後會保留成效與歷次回覆，店家將無法再填寫意願。' : '取消後，原邀請將無法接受。'}
            </p>
            <button
              disabled={busy}
              type="button"
              className={secondary}
              onClick={() => post(p.id + '/decision', { action: canEnd ? 'end' : 'cancel' }, '名額已釋出。')}
            >
              {canEnd ? '確認結束' : '確認取消邀請'}
            </button>
            <button disabled={busy} type="button" className={secondary} onClick={() => setConfirm(false)}>
              返回
            </button>
          </div>
        ) : (
          <button className={secondary} onClick={() => setConfirm(true)}>
            {canEnd ? '結束試營運' : '取消邀請'}
          </button>
        ))}
      {notice}
    </article>
  );
}

type Company = Enterprise & { self: boolean };
export function PilotAdmin({ companies, adminId }: { companies: Company[]; adminId: string }) {
  const [shop, setShop] = useState('');
  const [showAll, setShowAll] = useState(false);
  const query = useQuery({
    queryKey: ['merchant-pilot', 'admin', adminId],
    queryFn: async () => (await api.get<Pilot[]>(pilotPath + '/admin')).data,
  });
  const { post, notice, busy } = usePilotAction();
  const rows = query.data ?? [];
  const current = rows.filter((p) => p.state === 'accepted' || p.state === 'invited');
  const eligible = companies.filter(
    (e) => !e.self && e.status === 'approved' && !current.some((p) => p.enterpriseId === e.id),
  );
  const selected = eligible.find((e) => e.id === shop);
  const { seats, joined, launched, replies, willing, due, summary } = stats(rows);
  return (
    <section aria-label="店家封閉試營運" className={box}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">店家封閉試營運</h2>
        <button className={secondary} disabled={query.isFetching} onClick={() => query.refetch()}>
          <RefreshCw size={15} />
          更新進度
        </button>
      </div>
      {query.isError ? (
        <p role="alert">無法讀取名額，請重新整理。</p>
      ) : query.isPending ? (
        <p>正在讀取試營運進度…</p>
      ) : (
        <>
          <PilotNumbers
            items={[
              ['已加入', joined + ' 家'],
              ['問卷上架', launched + ' 家'],
              ['願意續購', ratio(willing, replies)],
              ['待聯絡', due + ' 家'],
            ]}
          />
          <p className="leading-6 text-slate-600">
            本輪目標 3–5 家，已占 {seats} / 5 個名額（含待回覆）。
            {joined < 3 ? '還需 ' + (3 - joined) + ' 家加入。' : '已達最低試營運家數。'}
            續購意願按每家最新回覆計算，願意 {willing} 家，已回覆 {replies} 家。
          </p>
          {launched > 0 && (
            <div className="border-l-2 border-teal-600 pl-3 leading-6">
              <p>
                本輪有效填答 {summary.valid} 份 · 淨支出 {summary.net} 問幣 · 平均每份 {summary.per}
              </p>
              <p>
                已核銷 {summary.redeemed} / {summary.issued} 張 · 核銷率 {summary.redemption} · 廣告另計{' '}
                {summary.points} 點
              </p>
            </div>
          )}
          {seats < 5 ? (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (selected) {
                  post('invite', { enterpriseId: selected.id }, '已發送站內邀請，有效期為 7 天。');
                  setShop('');
                }
              }}
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <label className="min-w-0 flex-1 font-medium">
                  邀請已認證店家
                  <select
                    className={field}
                    aria-label="邀請已認證店家"
                    disabled={!eligible.length || busy}
                    value={selected?.id ?? ''}
                    onChange={(e) => setShop(e.target.value)}
                  >
                    <option value="">{eligible.length ? '選擇店家' : '目前沒有可邀請的已認證店家'}</option>
                    {eligible.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button disabled={!selected || busy} className={primary}>
                  <Send size={16} />
                  發送站內邀請
                </button>
              </div>
              <p className="text-xs leading-5 text-slate-600">
                店家可在通知或企業廣告頁回覆。邀請保留 7 天，到期或婉拒會釋出名額。
              </p>
            </form>
          ) : (
            <p>本輪名額已滿。可取消待回覆邀請，或在問卷結案後結束追蹤。</p>
          )}
          {notice}
          {rows.length > current.length && (
            <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
              顯示歷史邀請與已結束店家
            </label>
          )}
          {(showAll ? rows : current).map((p) => (
            <Shop p={p} key={p.id} />
          ))}
        </>
      )}
    </section>
  );
}
