'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { verifyPool, type PoolProof } from '@/lib/pool-proof';

function download(p: PoolProof) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'quanwen-' + p.surveyId + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function LotteryProof() {
  const { id } = useParams<{ id: string }>();
  const [ticket, setTicket] = useState('');
  const { data, isError, refetch } = useQuery({
    queryKey: ['public-pool', id],
    retry: 1,
    queryFn: async () => {
      const { data: p } = await api.get<PoolProof>(
        '/public/tasks/' + encodeURIComponent(id) + '/lottery-proof',
      );
      let original: string | null = null;
      try {
        original = localStorage.getItem('qw-pool-' + id);
        if (!p.settledAt && !original) localStorage.setItem('qw-pool-' + id, p.commitment);
      } catch {
        /* Browser storage is optional. */
      }
      const verified = p.settledAt ? await verifyPool(p, id, original ?? undefined).catch(() => null) : null;
      return { p, verified, original };
    },
  });
  const p = data?.p;
  const mine = p?.entries.find((e) => e.ticket === ticket.trim().toLowerCase());
  return (
    <main className="mx-auto max-w-2xl space-y-5 px-5 py-10 text-slate-900">
      <header>
        <p className="text-sm font-semibold text-teal-700">券問 QuanWen</p>
        <h1 className="mt-2 text-2xl font-bold">問幣獎池驗證</h1>
      </header>
      {!p || !data ? (
        <p role="status">{isError ? '查無獎池或暫時無法連線。' : '正在讀取獎池…'}</p>
      ) : (
        <>
          <section className="rounded-2xl bg-teal-950 p-5 text-white">
            <p className="text-sm text-teal-100">
              {p.settledAt ? '已結算' : '已全額預留'} · 每名 {p.amount} 問幣 · {p.slots} 名
            </p>
            <p className="my-2 text-3xl font-bold tabular-nums">{p.total.toLocaleString()} 問幣</p>
            {p.settledAt && (
              <p className="text-sm">
                發出 {p.paid} 問幣，退回 {p.refunded} 問幣
              </p>
            )}
          </section>
          <section className="space-y-3 rounded-2xl border bg-white p-5 text-sm leading-6">
            {p.settledAt ? (
              <>
                <h2
                  role="status"
                  className={data.verified ? 'font-bold text-teal-800' : 'font-bold text-red-700'}
                >
                  {data.verified === null
                    ? '此瀏覽器無法驗證，請下載紀錄另行核對。'
                    : data.verified
                      ? '本機驗證通過'
                      : '驗證不符，請保留紀錄並聯絡客服。'}
                </h2>
                <p>
                  {p.entries.length} 張有效序號，{p.entries.filter((e) => e.winner).length} 張中獎。
                  {data.original
                    ? data.original === p.commitment
                      ? '與本機開獎前留存的承諾值相符。'
                      : '開獎前後承諾值不符。'
                    : '本機未留存開獎前的承諾值，請與先前下載的紀錄比對。'}
                </p>
                <label className="block">
                  核對我的匿名序號
                  <input
                    className="mt-1 block w-full rounded-lg border p-2"
                    placeholder="從抽獎回饋貼上完整序號"
                    value={ticket}
                    onChange={(e) => setTicket(e.target.value)}
                  />
                </label>
                {ticket.trim() && (
                  <p role="status">
                    {!mine ? '找不到此序號' : mine.winner ? '中獎，問幣已入帳' : '已參加，本次未中獎'}
                  </p>
                )}
              </>
            ) : (
              <p>開獎前可先下載承諾值。審核完成並開獎後，這個頁面會用瀏覽器重新計算中獎名單與獎池分配。</p>
            )}
            {(
              [
                ['發布時的承諾值', p.commitment],
                ['名單摘要', p.eligibleDigest],
                ['公開種子', p.seed],
              ] as const
            ).map(
              ([label, value]) =>
                value && (
                  <div key={label}>
                    <p>{label}</p>
                    <code className="block break-all rounded-lg bg-slate-50 p-2 text-xs">{value}</code>
                  </div>
                ),
            )}
            <details>
              <summary className="cursor-pointer font-semibold">如何驗證開獎</summary>
              <p className="mt-2 break-words">
                承諾值是 qw-pool-v1|問卷ID|每名問幣|名額|種子 的 SHA-256。匿名序號由小至大排列，以換行符號 LF
                連接後計算 SHA-256 名單摘要。以公開種子文字作金鑰，對每張序號計算 HMAC-SHA-256。所有文字使用
                UTF-8，依結果的十六進位值由小至大取前幾名，同值依序號排序。核對範圍為公布的名單及分配金額。
              </p>
            </details>
          </section>
          <button
            type="button"
            onClick={() => download(p)}
            className="min-h-11 rounded-xl bg-teal-800 px-4 text-sm font-semibold text-white"
          >
            下載驗證紀錄
          </button>
        </>
      )}
      <button
        type="button"
        className="ml-3 min-h-11 px-3 text-sm text-teal-800 underline"
        onClick={() => void refetch()}
      >
        重新檢查
      </button>
    </main>
  );
}
