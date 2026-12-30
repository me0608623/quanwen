'use client';
import { levels } from '@/lib/card-levels';
import { useEffect } from 'react';
import Link from 'next/link';
import { useMyResponses, type MyResponseRecord } from '@/hooks/use-responses';
import { ScratchCard, supportsScratch, validStyle } from './scratch-card';

export function ReceiptCard({ row }: { row: MyResponseRecord }) {
  if (
    !validStyle(row.scratchCard) ||
    !supportsScratch(row.rewardMode, row.rewardPoints) ||
    !['submitted', 'rewarded'].includes(row.status)
  )
    return null;
  if (row.rewardStatus === 'paid') {
    if (!row.creditedPoints || !Number.isSafeInteger(row.creditedPoints) || row.creditedPoints <= 0)
      return null;
    return <ScratchCard style={row.scratchCard} state="paid" amount={row.creditedPoints} />;
  }
  if (row.rewardStatus !== 'review' && row.rewardStatus !== 'pending') return null;
  return <ScratchCard style={row.scratchCard} state="pending" amount={row.rewardPoints} />;
}

export function BonusReceipt({ row }: { row: MyResponseRecord }) {
  const prize = row.cardPrize;
  if (!prize || !levels[prize.tier]) return null;
  return <ScratchCard tier={prize.tier} state="paid" amount={prize.amount} style="jade" />;
}

export function ScratchReceipt({ id }: { id: string }) {
  const { data, refetch, isFetching, isError } = useMyResponses();
  const row = data?.find((item) => item.surveyId === id);
  // One delayed read for background review. Never post a second submission or initiate a payout.
  const waiting =
    (!!row?.cards && !row.cardPrize && row.status === 'submitted' && row.qualityScore == null) ||
    !row ||
    row.rewardStatus === 'review' ||
    row.rewardStatus === 'pending' ||
    row.status === 'pending_review';
  useEffect(() => {
    if (!waiting || isError) return;
    const timer = setTimeout(() => void refetch({ cancelRefetch: false }), 6000);
    return () => clearTimeout(timer);
  }, [waiting, id, isError, refetch]);
  return (
    <section aria-label="填答獎勵" className="mb-5 text-sm">
      {row?.cardPrize && <BonusReceipt row={row} />}
      {row?.cards && !row.cardPrize && !waiting && row.status !== 'rejected' && (
        <p>目前未獲加碼卡，結案補抽結果可至填答紀錄查看。</p>
      )}
      {row?.cards && !row.scratchCard && row.creditedPoints && (
        <p>固定獎勵已入帳 {row.creditedPoints} 問幣</p>
      )}
      {row && <ReceiptCard key={row.responseId} row={row} />}
      <p role="status">
        {isError
          ? '暫時無法更新，請至填答紀錄確認。'
          : !row
            ? isFetching
              ? '正在確認填答紀錄…'
              : '請至填答紀錄確認結果。'
            : row.status === 'rejected'
              ? '本次未通過審核。'
              : row.rewardStatus === 'held'
                ? '獎勵核對中。'
                : row.rewardStatus === 'pending'
                  ? '問幣待入帳。'
                  : waiting
                    ? '品質審核中。'
                    : ''}
      </p>
      <Link
        href="/tasks?tab=history"
        className="inline-flex min-h-11 items-center underline underline-offset-4"
      >
        查看填答紀錄
      </Link>
    </section>
  );
}
