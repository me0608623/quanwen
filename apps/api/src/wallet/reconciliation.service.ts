import { rewardEligible } from './reward-eligibility';
import { surveys, surveyResponses } from '../db/schema';
import { maskIdentifiers } from '../common/pii';
import { Injectable, Inject, Logger } from '@nestjs/common';
import { sql, eq } from 'drizzle-orm';
import { DB } from '../db';
import type { AppDb, DbExecutor } from '../db';
import { journalEntries, transactions, wallets, users } from '../db/schema';
import { NotificationsService } from '../notifications/notifications.service';

export interface ReconciliationReport {
  generatedAt: string;
  invariants: {
    label: string;
    pass: boolean;
    expected: number;
    actual: number;
    note?: string;
  }[];
  totals: {
    escrowEcpay: number;       // ECPay 託管端帳上應有的錢
    walletSum: number;          // 所有用戶錢包加總（DB 端）
    platformFeeRevenue: number; // 平台累計手續費收入
    voucherPayableOutstanding: number;
    rewardPayableOutstanding: number; // 應付未付獎勵（理論上應 = 0）
  };
  circulation: {
    issued: number; paid: number; redeemed: number; available: number;
    locked: number; refunded: number; pending: number; pendingCount: number;
  };
  budgets: { id: string; title: string; paid: number; locked: number; pending: number; refunded: number }[];
  unbalancedTransactions: { id: string; debit: number; credit: number }[];
}

/**
 * Phase A：每日對帳服務。
 *
 * 核心不變式（complex-entry bookkeeping）：
 * 1. 每筆 transaction 的 debit total = credit total
 * 2. 託管帳 = 可用及鎖定餘額 + 手續費 + 禮券應付 + 管理員調整淨額
 *    （從受試者 + 問券方角度等於 ECPay 端應有的錢）
 * 3. 所有 wallet_* 餘額（journal 計算）= wallets.cash_balance 加總（兩個來源應一致）
 *
 * 任何不變式失敗 → log error + 通知 admin。
 */
@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);

  constructor(
    @Inject(DB) private readonly db: AppDb,
    private readonly notifications: NotificationsService,
  ) {}

  async runDaily(notify = true): Promise<ReconciliationReport> {
    const report = await this.db.transaction(async tx => this.snapshot(tx),
      { isolationLevel: 'repeatable read', accessMode: 'read only' });
    const failures = report.invariants.filter(i => !i.pass);
    if (notify && failures.length) {
      this.logger.error(`Reconciliation failed: ${failures.length} checks`);
      await this.alertAdmins(report);
    }
    return report;
  }

  private async snapshot(db: DbExecutor): Promise<ReconciliationReport> {
    const report: ReconciliationReport = {
      generatedAt: new Date().toISOString(),
      invariants: [],
      totals: {
        escrowEcpay: 0,
        walletSum: 0,
        platformFeeRevenue: 0,
        voucherPayableOutstanding: 0,
        rewardPayableOutstanding: 0,
      },
      unbalancedTransactions: [],
      budgets: [],
      circulation: { issued: 0, paid: 0, redeemed: 0, available: 0, locked: 0, refunded: 0, pending: 0, pendingCount: 0 },
    };

    // 1. 不變式 #1：每筆 transaction 的 debit total = credit total
    const txTotals = await db
      .select({
        txnId: journalEntries.transactionId,
        debit: sql<number>`COALESCE(SUM(debit_amount), 0)::float8`,
        credit: sql<number>`COALESCE(SUM(credit_amount), 0)::float8`,
      })
      .from(journalEntries)
      .groupBy(journalEntries.transactionId);

    const unbalanced = txTotals.filter((t) => t.debit !== t.credit);
    report.unbalancedTransactions = unbalanced.map((u) => ({
      id: u.txnId,
      debit: u.debit,
      credit: u.credit,
    }));
    report.invariants.push({
      label: '每筆 transaction 借貸平衡',
      pass: unbalanced.length === 0,
      expected: 0,
      actual: unbalanced.length,
      note: unbalanced.length > 0 ? `${unbalanced.length} 筆不平衡` : undefined,
    });

    // 2. escrow_ecpay 帳本餘額（debits - credits）
    const escrowRow = await db
      .select({
        debits: sql<number>`COALESCE(SUM(debit_amount), 0)::float8`,
        credits: sql<number>`COALESCE(SUM(credit_amount), 0)::float8`,
      })
      .from(journalEntries)
      .where(eq(journalEntries.accountName, 'escrow_ecpay'));
    const escrowBalance = (escrowRow[0]?.debits ?? 0) - (escrowRow[0]?.credits ?? 0);
    report.totals.escrowEcpay = escrowBalance;

    // 3. 所有 wallet_* 帳本加總
    const walletJournalRow = await db
      .select({
        debits: sql<number>`COALESCE(SUM(debit_amount), 0)::float8`,
        credits: sql<number>`COALESCE(SUM(credit_amount), 0)::float8`,
      })
      .from(journalEntries)
      .where(sql`left(account_name,7) = 'wallet_'`);
    const walletJournalBalance = (walletJournalRow[0]?.credits ?? 0) - (walletJournalRow[0]?.debits ?? 0);

    // 4. wallets 表 cash_balance + locked_cash 分別計算
    //    cash 部分 應 = journal wallet_* 餘額
    //    locked 部分 應 = journal survey_escrow 餘額（鎖定的錢都在 survey_escrow）
    const walletTableRow = await db
      .select({
        cash: sql<number>`COALESCE(SUM(cash_balance), 0)::float8`,
        locked: sql<number>`COALESCE(SUM(locked_cash), 0)::float8`,
      })
      .from(wallets);
    const walletCashSum = walletTableRow[0]?.cash ?? 0;
    const walletLockedSum = walletTableRow[0]?.locked ?? 0;
    report.totals.walletSum = walletCashSum + walletLockedSum;

    report.invariants.push({
      label: 'wallets.cash 加總 = journal wallet_* 餘額',
      pass: walletCashSum === walletJournalBalance,
      expected: walletJournalBalance,
      actual: walletCashSum,
      note: walletCashSum !== walletJournalBalance
        ? `差額 ${walletCashSum - walletJournalBalance}`
        : undefined,
    });

    // 4b. locked_cash 對應 survey_escrow journal
    const surveyEscrowRow = await db
      .select({
        debits: sql<number>`COALESCE(SUM(debit_amount), 0)::float8`,
        credits: sql<number>`COALESCE(SUM(credit_amount), 0)::float8`,
      })
      .from(journalEntries)
      .where(sql`account_name IN ('survey_escrow','stage_refund_hold')`);
    const surveyEscrowBalance = (surveyEscrowRow[0]?.credits ?? 0) - (surveyEscrowRow[0]?.debits ?? 0);

    report.invariants.push({
      label: 'wallets.locked 加總 = journal survey_escrow 餘額',
      pass: walletLockedSum === surveyEscrowBalance,
      expected: surveyEscrowBalance,
      actual: walletLockedSum,
      note: walletLockedSum !== surveyEscrowBalance
        ? `差額 ${walletLockedSum - surveyEscrowBalance}`
        : undefined,
    });

    // Equal and opposite errors in two wallets disappear from aggregate
    // totals. Compare each owner and both balances in one database snapshot.
    const [mismatch] = (await db.execute<{ accounts: number; difference: number }>(sql`
      WITH balances AS (
        SELECT user_id::text AS owner, cash_balance AS cash, locked_cash AS locked FROM wallets
        UNION ALL
        SELECT substr(account_name, 8), debit_amount - credit_amount, 0
          FROM journal_entries WHERE left(account_name,7) = 'wallet_'
        UNION ALL
        SELECT t.user_id::text, 0, j.debit_amount - j.credit_amount
          FROM journal_entries j JOIN transactions t ON t.id = j.transaction_id
          WHERE j.account_name IN ('survey_escrow','stage_refund_hold')
      ), differences AS (
        SELECT owner, abs(sum(cash)) + abs(sum(locked)) AS diff FROM balances GROUP BY owner
      )
      SELECT count(*)::int AS accounts, coalesce(sum(diff),0)::float8 AS difference
        FROM differences WHERE diff > 0`)).rows;
    report.invariants.push({
      label: '逐戶可用與鎖定問幣差額合計',
      pass: mismatch.accounts === 0,
      expected: 0,
      actual: mismatch.difference,
      note: mismatch.accounts ? `${mismatch.accounts} 個帳戶需要核對` : undefined,
    });

    // 5. platform revenue (sum of platform_fee transactions, success)
    const feeRow = await db
      .select({ total: sql<number>`COALESCE(SUM(amount), 0)::float8` })
      .from(transactions)
      .where(sql`type = 'platform_fee' AND status = 'success'`);
    report.totals.platformFeeRevenue = feeRow[0]?.total ?? 0;

    // 6. reward_payable 帳本餘額（中間帳，理論上應 = 0 因為立刻完成）
    const payableRow = await db
      .select({
        debits: sql<number>`COALESCE(SUM(debit_amount), 0)::float8`,
        credits: sql<number>`COALESCE(SUM(credit_amount), 0)::float8`,
      })
      .from(journalEntries)
      .where(eq(journalEntries.accountName, 'reward_payable'));
    const payableBalance = (payableRow[0]?.credits ?? 0) - (payableRow[0]?.debits ?? 0);
    report.totals.rewardPayableOutstanding = payableBalance;

    report.invariants.push({
      label: 'reward_payable 中間帳應為 0',
      pass: payableBalance === 0,
      expected: 0,
      actual: payableBalance,
    });

    // 7. 不變式：托管帳（escrow_ecpay + escrow_mock）= wallets 加總 + 累計手續費 + 禮券應付 + 管理員調整淨額
    //    Dev 環境用 mockDeposit 走 escrow_mock；prod 走 escrow_ecpay；合計才完整
    //    管理員調整（admin_adjustment）不經 ECPay，以 platform_adjustment 帳戶補償：
    //      增加用戶餘額：DR platform_adjustment / CR wallet_* → expectedEscrow += platform_adj_credits - platform_adj_debits
    const mockEscrowRow = await db
      .select({
        debits: sql<number>`COALESCE(SUM(debit_amount), 0)::float8`,
        credits: sql<number>`COALESCE(SUM(credit_amount), 0)::float8`,
      })
      .from(journalEntries)
      .where(eq(journalEntries.accountName, 'escrow_mock'));
    const mockEscrowBalance = (mockEscrowRow[0]?.debits ?? 0) - (mockEscrowRow[0]?.credits ?? 0);
    const totalEscrow = escrowBalance + mockEscrowBalance;

    // platform_adjustment net credit = 管理員從用戶扣除的淨額（正=平台回收，負=平台補貼）
    const platformAdjRow = await db
      .select({
        debits: sql<number>`COALESCE(SUM(debit_amount), 0)::float8`,
        credits: sql<number>`COALESCE(SUM(credit_amount), 0)::float8`,
      })
      .from(journalEntries)
      .where(eq(journalEntries.accountName, 'platform_adjustment'));
    const platformAdjNetCredit = (platformAdjRow[0]?.credits ?? 0) - (platformAdjRow[0]?.debits ?? 0);

    // Redeeming coins transfers the wallet liability to voucher_payable.
    // Point redemptions stay in points_liability, outside this ledger.
    const [vouchers] = await db
      .select({ net: sql<number>`COALESCE(SUM(credit_amount - debit_amount), 0)::float8` })
      .from(journalEntries)
      .where(eq(journalEntries.accountName, 'voucher_payable'));
    report.totals.voucherPayableOutstanding = vouchers?.net ?? 0;

    const [extras] = await db.select({net:sql<number>`COALESCE(SUM(credit_amount-debit_amount),0)::float8`})
      .from(journalEntries).where(sql`account_name IN ('card_pool','avatar_redemption')`);
    const expectedEscrow = walletCashSum + walletLockedSum + report.totals.platformFeeRevenue
      + report.totals.voucherPayableOutstanding + platformAdjNetCredit + (extras?.net ?? 0);
    const escrowDiff = totalEscrow - expectedEscrow;
    report.invariants.push({
      label: '託管帳 = 錢包總和 + 累計手續費 + 禮券應付 + 管理員調整',
      pass: Math.abs(escrowDiff) === 0,
      expected: expectedEscrow,
      actual: totalEscrow,
      note: escrowDiff !== 0
        ? `差額 ${escrowDiff}（escrow_ecpay=${escrowBalance} escrow_mock=${mockEscrowBalance} wallets=${walletCashSum + walletLockedSum} fees=${report.totals.platformFeeRevenue} vouchers=${report.totals.voucherPayableOutstanding} adj_net=${platformAdjNetCredit}）`
        : undefined,
    });

    // Count only actual coin movements. A lock can be a pending reward_out;
    // a refund moves coins back to available balance without issuing new coins.
    const [flow] = (await db.execute<{ issued: number; paid: number; redeemed: number; refunded: number }>(sql`
      SELECT coalesce(sum(j.debit_amount) FILTER (WHERE j.account_name IN ('escrow_ecpay','escrow_mock','platform_adjustment')),0)::float8 AS issued,
        coalesce(sum(j.credit_amount) FILTER (WHERE t.type='reward_in' AND t.status='success' AND left(j.account_name,7)='wallet_'),0)::float8 AS paid,
        coalesce(sum(j.credit_amount) FILTER (WHERE t.type='coin_spend' AND t.status='success' AND j.account_name='voucher_payable'),0)::float8 AS redeemed,
        coalesce(sum(j.debit_amount) FILTER (WHERE t.type='refund' AND t.status='success' AND j.account_name IN ('survey_escrow','platform_adjustment')),0)::float8 AS refunded
      FROM journal_entries j JOIN transactions t ON j.transaction_id=t.id`)).rows;
    const outstanding = sql`SELECT ${surveyResponses.surveyId} AS survey_id, sum(${surveys.rewardPoints})::float8 AS pending,
      count(*)::int AS cases FROM ${surveyResponses} JOIN ${surveys} ON ${surveyResponses.surveyId}=${surveys.id}
      WHERE ${rewardEligible} AND NOT EXISTS (
        SELECT 1 FROM transactions p WHERE p.related_response_id=${surveyResponses.id}
          AND p.type='reward_in' AND p.status='success')
      GROUP BY ${surveyResponses.surveyId}`;
    const [pending] = (await db.execute<{ pending: number; cases: number }>(sql`
      SELECT coalesce(sum(pending),0)::float8 AS pending, coalesce(sum(cases),0)::int AS cases FROM (${outstanding}) unpaid`)).rows;
    report.circulation = {
      ...flow, available: walletCashSum, locked: walletLockedSum, pending: pending.pending, pendingCount: pending.cases,
    };
    const budgets = (await db.execute<ReconciliationReport['budgets'][number]>(sql`
      WITH outstanding AS (${outstanding}), movements AS (
        SELECT t.related_survey_id AS survey_id,
          coalesce(sum(j.credit_amount) FILTER (WHERE t.type='reward_in' AND t.status='success' AND left(j.account_name,7)='wallet_'),0)::float8 AS paid,
          coalesce(sum(j.credit_amount - j.debit_amount) FILTER (WHERE j.account_name='survey_escrow'),0)::float8 AS locked,
          coalesce(sum(j.debit_amount) FILTER (WHERE t.type='refund' AND j.account_name IN ('survey_escrow','platform_adjustment')),0)::float8 AS refunded
        FROM transactions t JOIN journal_entries j ON t.id=j.transaction_id
        WHERE t.related_survey_id IS NOT NULL GROUP BY t.related_survey_id
      )
      SELECT s.id, s.title, coalesce(m.paid,0) AS paid, coalesce(m.locked,0) AS locked,
        coalesce(o.pending,0) AS pending, coalesce(m.refunded,0) AS refunded
      FROM surveys s LEFT JOIN outstanding o ON o.survey_id=s.id LEFT JOIN movements m ON m.survey_id=s.id
      WHERE o.survey_id IS NOT NULL OR m.survey_id IS NOT NULL ORDER BY pending DESC, locked DESC, s.id LIMIT 100`)).rows;
    report.budgets = budgets.map(row => ({ ...row, title: maskIdentifiers(row.title) }));

    const [invalid] = (await db.execute<{ count: number }>(sql`
      SELECT count(*)::int AS count FROM (
        SELECT t.id FROM transactions t LEFT JOIN journal_entries j ON j.transaction_id=t.id
        WHERE t.type = 'reward_in' AND t.status = 'success'
        GROUP BY t.id, t.amount, t.user_id
        HAVING coalesce(sum(j.credit_amount) FILTER (WHERE j.account_name='wallet_' || t.user_id::text),0) <> t.amount
        UNION ALL
        SELECT min(id::text)::uuid FROM transactions WHERE type='reward_in' AND status='success'
          AND related_response_id IS NOT NULL GROUP BY related_response_id HAVING count(*) > 1
      ) bad`)).rows;
    report.invariants.push({
      label: '獎勵入帳異常筆數', expected: 0, actual: invalid.count, pass: invalid.count === 0,
    });
    return report;
  }

  private async alertAdmins(report: ReconciliationReport) {
    // 用 Drizzle query builder（avoid driver-specific .rows shape）
    const adminRows = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, 'admin'));

    const failedLabels = report.invariants
      .filter((i) => !i.pass)
      .map((i) => i.label)
      .join('、');

    for (const admin of adminRows) {
      try {
        await this.notifications.create({
          userId: admin.id,
          type: 'system',
          title: '🚨 對帳異常',
          body: `每日對帳發現 ${report.invariants.filter((i) => !i.pass).length} 項不變式失敗：${failedLabels}`,
          metadata: { generatedAt: report.generatedAt, failures: report.invariants.filter(i => !i.pass).map(i => i.label) },
        });
      } catch (err) {
        this.logger.error(`對帳通知 admin ${admin.id} 失敗`, err);
      }
    }
  }
}
