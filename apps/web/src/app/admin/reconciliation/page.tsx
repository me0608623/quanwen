'use client';

import { wenCoins } from '@/lib/rewards';

import { Check, CircleCheck, CircleX } from 'lucide-react';
import { InlineIcon } from '@/components/icons/inline-icon';
import { useState } from 'react';
import Link from 'next/link';
import { useReconciliation, useSettlementStatus } from '@/hooks/use-admin-audit';
import { extractApiError } from '@/lib/extract-error';

const checkNames: Record<string, string> = {
  '每筆 transaction 借貸平衡': '借貸不平衡的交易筆數',
  'wallets.cash 加總 = journal wallet_* 餘額': '可用問幣與帳本餘額一致',
  'wallets.locked 加總 = journal survey_escrow 餘額': '鎖定問幣與問卷預算一致',
  'reward_payable 中間帳應為 0': '獎勵中間帳餘額為零',
};

export default function AdminReconciliationPage() {
  const [enabled, setEnabled] = useState(false);
  const query = useReconciliation(enabled);
  const status = useSettlementStatus();
  const latest = status.data?.last;
  const report = query.data;
  const checks = status.data?.checks ?? [];
  const held = checks.filter(item => item.evidence !== 'linked');
  const total = (items: typeof checks) => wenCoins(items.reduce((sum, item) => sum + item.amount, 0));
  const hasFail = report?.invariants.some((item) => !item.pass) ?? false;

  const run = () => {
    void status.refetch();
    if (!enabled) {
      setEnabled(true);
    } else {
      query.refetch();
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-bold">問幣對帳</h1>
          <p className="mt-1 text-sm text-muted-foreground">手動對帳可查看當下的分錄、餘額及未付獎勵。</p>
        </div>
        <button
          onClick={run}
          disabled={query.isLoading || query.isFetching}
          className="min-h-11 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          {query.isLoading || query.isFetching ? '執行中…' : '執行對帳'}
        </button>
      </div>

      {status.isError && <p role="alert">暫時無法取得每日對帳狀態。</p>}
      {status.data && (
        <section className="mb-5 space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold">每日自動對帳</h2>
            <span className="rounded-lg bg-muted px-2 py-1">
              {!latest ? '等待首次執行' : latest.state === 'running' ? '檢查中'
                : latest.reason === 'mismatch' ? '發現差異' : latest.reason === 'balanced' ? '帳目一致' : '等待重試'}
            </span>
          </div>
          {latest && <p className="text-muted-foreground">上次更新 {new Date(latest.updated).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}（台北時間）</p>}
          <p>已自動補發 {status.data.recovered} 筆 · 排程中 {status.data.waiting} 筆 · 待人工核對 {status.data.manual} 筆</p>
          {status.data.manual > 0 && <p className="text-muted-foreground">有待付獎勵未排入自動補發。請先核對歷史入帳紀錄，避免重複給付。</p>}
          <Link href="/admin/responses" className="inline-block py-1 font-medium text-primary underline">查看待補發清單</Link>
        </section>
      )}
      {checks.length > 0 && (
        <section className="mb-5 rounded-xl border border-border bg-card p-4 text-sm">
          <h2 className="font-semibold">歷史獎勵核對</h2>
          <p className="mt-2">共 {checks.length} 筆，{total(checks)}。其中 {held.length} 筆暫停補發，共 {total(held)}。</p>
          <p className="mt-1 text-muted-foreground">連結既有交易不會改變錢包餘額。未確認的款項仍計入待付。</p>
          <details className="mt-2">
            <summary className="cursor-pointer py-2 font-medium text-primary">逐筆核對結果</summary>
            {checks.map(item => (
              <div key={item.reference} className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-t py-3">
                <span className="tabular-nums">填答 {item.reference} · {wenCoins(item.amount)}</span>
                <span>{item.evidence === 'linked' ? `已連結交易 ${item.receipt}`
                  : item.evidence === 'payee_mismatch' ? '收款帳號不符'
                    : item.evidence === 'missing' ? '缺少入帳證據' : '分錄或填答不符'}</span>
              </div>
            ))}
          </details>
        </section>
      )}
      {hasFail && (
        <div className="mb-5 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          偵測到帳務不一致，請立即檢查失敗項目與不平衡交易。
        </div>
      )}

      {query.error && (
        <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {extractApiError(query.error, '對帳執行失敗')}
        </div>
      )}

      {!enabled && !report && (
        <div className="rounded-lg border-2 border-dashed border-border p-12 text-center">
          <p className="text-muted-foreground">按下「執行對帳」開始掃描帳本</p>
        </div>
      )}

      {(query.isLoading || query.isFetching) && <p className="text-sm text-muted-foreground">載入中…</p>}

      {report && (
        <div className="space-y-6">
          <p className="text-xs text-muted-foreground">產生時間：{new Date(report.generatedAt).toLocaleString('zh-TW')}</p>

          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <TotalCard label="託管問幣" value={wenCoins(report.totals.escrowEcpay)} />
            <TotalCard label="錢包總和" value={wenCoins(report.totals.walletSum)} />
            <TotalCard label="平台手續費收入" value={wenCoins(report.totals.platformFeeRevenue)} />
            <TotalCard label="禮券應付" value={wenCoins(report.totals.voucherPayableOutstanding ?? 0)} />
            <TotalCard label="獎勵中間帳" value={wenCoins(report.totals.rewardPayableOutstanding)} />
          </section>

          <section className="rounded-lg border border-border bg-card p-5">
            <h2 className="mb-4 text-base font-semibold">問幣流通</h2>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {([
                ['累計發行', report.circulation.issued], ['禮券兌換', report.circulation.redeemed],
                ['可用餘額', report.circulation.available], ['鎖定預算', report.circulation.locked],
                ['獎勵已發', report.circulation.paid], ['預算退回', report.circulation.refunded],
                [`待付 ${report.circulation.pendingCount} 筆`, report.circulation.pending],
              ] as const).map(([label, value]) => (
                <div className="min-w-0 rounded-lg bg-muted/50 p-3 [overflow-wrap:anywhere]" key={label}>
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className="mt-1 font-semibold tabular-nums">{wenCoins(value)}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-lg border border-border bg-card p-5">
            <h2 className="mb-4 text-base font-semibold">對帳檢查</h2>
            {report.invariants.length === 0 ? (
              <p className="text-sm text-muted-foreground">沒有可核對的項目</p>
            ) : (
              <div className="space-y-3">
                {report.invariants.map((item) => {
                  const diff = item.actual - item.expected;
                  const format = item.label === '每筆 transaction 借貸平衡' || item.label === '獎勵入帳異常筆數' ? (n: number) => n + ' 筆' : wenCoins;
                  return (
                    <div key={item.label} className={`rounded-md border px-4 py-3 ${item.pass ? 'border-green-200 bg-green-50' : 'border-red-200 bg-red-50'}`}>
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="min-w-0 flex-1 basis-56">
                          <p className={`break-words font-medium ${item.pass ? 'text-green-800' : 'text-red-800'}`}>
                            {item.pass ? <InlineIcon icon={CircleCheck} size={15} /> : <InlineIcon icon={CircleX} size={15} />} {checkNames[item.label] ?? item.label}
                          </p>
                          {item.note && <p className="mt-1 text-sm text-muted-foreground">{item.note}</p>}
                        </div>
                        <div className="text-right text-sm tabular-nums">
                          <p>預期 {format(item.expected)}</p>
                          <p>實際 {format(item.actual)}</p>
                          <p className={diff === 0 ? 'text-muted-foreground' : 'font-semibold text-red-700'}>差額 {format(diff)}</p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="rounded-lg border border-border bg-card p-5">
            <h2 className="font-semibold">問卷預算</h2>
            <p className="mb-3 text-xs text-muted-foreground">金額以問幣計算。優先顯示待付金額較高的問卷，最多 100 份。</p>
            {report.budgets.length === 0 && <p>尚無預算異動</p>}
            {report.budgets.map(item => (
              <div key={item.id} className="border-t border-border py-3 text-sm [overflow-wrap:anywhere]">
                <p className="font-medium">{item.title}</p>
                <dl className="mt-2 grid grid-cols-2 gap-2 tabular-nums sm:grid-cols-4">
                  {([['已鎖定', item.locked], ['已發放', item.paid], ['待發放', item.pending], ['已退回', item.refunded]] as const)
                    .map(([label, value]) => <div key={label} className="flex gap-2"><dt className="text-muted-foreground">{label}</dt><dd>{value.toLocaleString()}</dd></div>)}
                </dl>
              </div>
            ))}
          </section>

          <section className="rounded-lg border border-border bg-card p-5">
            <h2 className="mb-4 text-base font-semibold">不平衡交易</h2>
            {report.unbalancedTransactions.length === 0 ? (
              <div className="rounded-lg border-2 border-dashed border-border p-10 text-center">
                <p className="text-muted-foreground">無不平衡交易 <InlineIcon icon={Check} size={14} /></p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead className="border-b border-border text-xs text-muted-foreground">
                    <tr>
                      <th className="py-2 font-medium">交易 ID</th>
                      <th className="py-2 font-medium">Debit</th>
                      <th className="py-2 font-medium">Credit</th>
                      <th className="py-2 font-medium">差額</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.unbalancedTransactions.map((tx) => (
                      <tr key={tx.id} className="border-b border-border last:border-0">
                        <td className="py-2 font-mono text-xs">{tx.id}</td>
                        <td className="py-2 tabular-nums">{wenCoins(tx.debit)}</td>
                        <td className="py-2 tabular-nums">{wenCoins(tx.credit)}</td>
                        <td className="py-2 font-semibold text-red-700 tabular-nums">{wenCoins(tx.debit - tx.credit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}

function TotalCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-5">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
    </div>
  );
}
