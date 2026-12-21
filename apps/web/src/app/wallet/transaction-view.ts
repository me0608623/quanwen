import type { WalletTransaction } from '@/hooks/use-wallet';

type Entry = Pick<WalletTransaction, 'type' | 'status' | 'metadata' | 'relatedResponseId'
  | 'relatedSurveyId' | 'externalProvider' | 'note'>;

export type TransactionView = {
  flow: 'credit' | 'debit' | 'detail';
  label?: string;
  detail?: string;
};

export function transactionView(tx: Entry): TransactionView {
  // Moving money between available and reserved balances does not change total wealth.
  if (tx.type === 'reward_out' && tx.metadata?.event === 'survey_budget_lock') {
    return { flow: 'detail', label: '問卷預算預留', detail: tx.metadata.settled ? '已結算' : '預留紀錄' };
  }
  if (tx.type === 'refund' && tx.relatedSurveyId && !tx.externalProvider && tx.status === 'success'
    && tx.note?.includes('退回未用預算')) {
    return { flow: 'detail', label: '退回未用預算', detail: '已轉回可用餘額' };
  }
  // A response payout already includes its fee. Keep the breakdown off the spending total.
  if (tx.type === 'platform_fee' && tx.relatedResponseId && tx.status === 'success') {
    return { flow: 'detail', detail: '已含在獎勵支出內' };
  }
  if (tx.externalProvider === 'ecpay_stage_refund') return { flow: 'debit' };
  if (tx.type === 'admin_adjustment') {
    return { flow: tx.metadata?.direction === 'increase' ? 'credit' : 'debit' };
  }
  return { flow: ['deposit', 'reward_in', 'refund', 'points_in'].includes(tx.type) ? 'credit' : 'debit' };
}
