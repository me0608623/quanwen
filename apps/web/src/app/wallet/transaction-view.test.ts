import { expect, it } from 'vitest';
import { transactionView } from './transaction-view';

const entry = {
  type: 'reward_out', status: 'success', relatedResponseId: 'reply', relatedSurveyId: 'survey', note: null,
};

it('shows the settled reservation, released budget and fee as details of one payout', () => {
  const reservation = { ...entry, relatedResponseId: null, status: 'pending',
    metadata: { event: 'survey_budget_lock', settled: true } };
  const release = { ...entry, type: 'refund', relatedResponseId: null, note: '問卷關閉，退回未用預算 11 問幣' };
  const fee = { ...entry, type: 'platform_fee' };
  const views = [reservation, entry, fee, release].map(transactionView);
  expect(views.map(v => v.flow)).toEqual(['detail', 'debit', 'detail', 'detail']);
  expect(views[0].detail).toBe('已結算');
  expect(views[2].detail).toBe('已含在獎勵支出內');
  expect(views[3].detail).toBe('已轉回可用餘額');
});

it('does not mark an open reservation as settled or hide a pending payout', () => {
  const pending = { ...entry, status: 'pending' };
  expect(transactionView({ ...pending, metadata: { event: 'survey_budget_lock' } }).detail).toBe('預留紀錄');
  expect(transactionView(pending)).toEqual({ flow: 'debit' });
});

it('keeps platform reimbursement, payment reversals and respondent credits distinct', () => {
  const refund = { ...entry, type: 'refund' };
  expect(transactionView({ ...refund, externalProvider: 'rush_guarantee' }).flow).toBe('credit');
  expect(transactionView({ ...refund, externalProvider: 'ecpay_stage_refund' }).flow).toBe('debit');
  expect(transactionView({ ...entry, type: 'reward_in' }).flow).toBe('credit');
  expect(transactionView({ ...entry, type: 'admin_adjustment', metadata: { direction: 'increase' } }).flow).toBe('credit');
});
