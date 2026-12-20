import { createHash } from 'node:crypto';
import {
  Injectable,
  Inject,
  Logger,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { eq, desc, and, sql, gt, isNull, or } from 'drizzle-orm';
import { DB } from '../db';
import type { AppDb } from '../db';
import {
  pointShopItems,
  pointRedemptions,
  wallets,
  transactions,
  journalEntries,
} from '../db/schema';
import { CryptoService } from '../common/crypto.service';
import { NotificationsService } from '../notifications/notifications.service';
import { VoucherIssuerService } from './voucher-issuer.service';

import { CONFIG_KEYS, SystemConfigService } from '../system-config/system-config.service';

function displayName(name: string) {
  return name.replace(/NT\$\s*(\d+)/gi, '$1').replace(/(\d+)\s*元/g, '$1');
}

@Injectable()
export class PointShopService {
  private readonly logger = new Logger(PointShopService.name);

  constructor(
    @Inject(DB) private readonly db: AppDb,
    private readonly crypto: CryptoService,
    private readonly notifications: NotificationsService,
    private readonly voucherIssuer: VoucherIssuerService,
    private readonly config: SystemConfigService,
  ) {}

  private coinCost(points: number) {
    const cost = Math.ceil(points * this.config.getNumber(CONFIG_KEYS.SHOP_COINS_PER_POINT));
    if (!Number.isSafeInteger(cost) || cost < 1) throw new BadRequestException('商品定價無效');
    return cost;
  }

  /** 列出商品（active + 有庫存）*/
  async listItems() {
    const items = await this.db
      .select()
      .from(pointShopItems)
      .where(and(
        eq(pointShopItems.active, true),
        sql`(stock_qty = -1 OR stock_qty > 0)`,
      ))
      .orderBy(pointShopItems.sortOrder, pointShopItems.costPoints);
    return items.map(item => ({
      ...item,
      demo: this.voucherIssuer.isDemo,
      name: displayName(item.name),
      description: this.voucherIssuer.isDemo ? '預覽體驗專用，無法在門市或線上消費。' : item.description,
      costCoins: this.coinCost(item.costPoints),
    }));
  }

  /** 兌換 — 完整原子化交易 */
  async redeem(userId: string, itemId: string, payment: 'coins' | 'points' = 'points', expectedCost?: number, requestId?: string) {
    const coins = payment === 'coins';
    const unit = coins ? '問幣' : '積分';
    // One reference per account and confirmation. Do not send user IDs to issuers.
    const reference = requestId && createHash('sha256')
      .update(userId + '/' + requestId.toLowerCase()).digest('hex');
    const result = await this.db.transaction(async (tx) => {
      if (reference) {
        // Check before price, balance or stock. The original order may have
        // consumed the last voucher while its response was lost in transit.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('shop_redeem'), hashtext(${reference}))`);
        const [prior] = await tx.select({
          metadata: transactions.metadata, amount: transactions.amount, status: transactions.status,
        }).from(transactions).where(and(eq(transactions.userId, userId),
          eq(transactions.externalProvider, 'shop_redeem'), eq(transactions.externalRef, reference))).limit(1);
        if (prior) {
          const receipt = prior.metadata as Record<string, unknown> | null;
          if (prior.status !== 'success' || receipt?.itemId !== itemId || receipt.payment !== payment ||
              prior.amount !== expectedCost || typeof receipt.redemptionId !== 'string') {
            throw new ConflictException('兌換識別碼已使用，請至「我的兌換」確認紀錄。');
          }
          return { replay: true as const, redemptionId: receipt.redemptionId };
        }
      }
      const [item] = await tx.select().from(pointShopItems)
        .where(eq(pointShopItems.id, itemId)).limit(1).for('update');
      if (!item) throw new NotFoundException('商品不存在');
      if (!item.active) throw new BadRequestException('此商品已下架');
      if (!Number.isSafeInteger(item.stockQty) || item.stockQty < -1) throw new ConflictException('商品庫存異常，請稍後再試');
      if (item.stockQty === 0) throw new ConflictException('已售罄');

      const cost = coins ? this.coinCost(item.costPoints) : item.costPoints;
      if (cost < 1 || (expectedCost !== undefined && expectedCost !== cost)) {
        throw new ConflictException('商品價格已變更，請重新確認。');
      }
      if (item.stockQty > 0) {
        await tx.update(pointShopItems).set({ stockQty: item.stockQty - 1, updatedAt: new Date() })
          .where(eq(pointShopItems.id, itemId));
      }

      // Reserve the selected balance before requesting a voucher. A failure
      // rolls back both the inventory and the debit. Never use locked funds.
      const balance = coins ? wallets.cashBalance : wallets.pointsBalance;
      const [debited] = await tx.update(wallets).set({
        ...(coins ? { cashBalance: sql`${balance} - ${cost}` } : { pointsBalance: sql`${balance} - ${cost}` }),
        version: sql`version + 1`,
        updatedAt: new Date(),
      }).where(and(eq(wallets.userId, userId), sql`${balance} >= ${cost}`))
        .returning({ id: wallets.id });
      if (!debited) throw new BadRequestException(`${unit}不足，兌換需要 ${cost} ${unit}。`);

      const name = displayName(item.name);
      const [txn] = await tx.insert(transactions).values({
        ...(reference && { externalProvider: 'shop_redeem', externalRef: reference }),
        userId, type: coins ? 'coin_spend' : 'points_spend', amount: cost, status: 'success',
        note: `兌換 ${name}`, completedAt: new Date(),
        metadata: { itemId, itemName: name, payment, faceValueNTD: item.faceValue },
      }).returning({ id: transactions.id });
      await tx.insert(journalEntries).values([
        { transactionId: txn.id, accountName: coins ? `wallet_${userId}` : `points_wallet_${userId}`, debitAmount: cost, creditAmount: 0 },
        { transactionId: txn.id, accountName: coins ? 'voucher_payable' : 'points_liability', debitAmount: 0, creditAmount: cost },
      ]);

      const issued = await this.voucherIssuer.issue({
        itemName: item.name, faceValue: item.faceValue, category: item.category, redemptionRef: reference || txn.id,
      });
      const expiresAt = issued.expiresAt ?? new Date(Date.now() + 180 * 86400000);
      if (!issued.code?.trim() || !(expiresAt.getTime() > Date.now())) {
        throw new ConflictException('券碼或有效期限異常，未扣除餘額。');
      }
      const [redemption] = await tx.insert(pointRedemptions).values({
        userId, itemId, costPoints: coins ? 0 : cost, costCoins: coins ? cost : null,
        faceValue: item.faceValue, pinCodeCipher: this.crypto.encrypt(issued.code), status: 'issued', expiresAt,
      }).returning({ id: pointRedemptions.id });
      await tx.update(transactions).set({
        metadata: { itemId, itemName: name, payment, faceValueNTD: item.faceValue, redemptionId: redemption.id, voucherRef: issued.providerRef },
      }).where(eq(transactions.id, txn.id));
      return { replay: false as const, redemptionId: redemption.id, cost, name };
    });

    if (result.replay) return { redemptionId: result.redemptionId, message: '兌換成功' };
    void this.notifications.create({
      userId, type: 'system', title: `兌換成功｜${result.name}`,
      body: `已扣除 ${result.cost} ${unit}。請至「我的兌換」查看券碼與使用期限。`,
      metadata: { redemptionId: result.redemptionId, itemId },
    }).catch(err => this.logger.error('Redemption notification failed', err));
    return { redemptionId: result.redemptionId, message: '兌換成功' };
  }

  /** 受試者查自己的兌換歷史（含 PIN 解密）*/
  async listMyRedemptions(userId: string) {
    const rows = await this.db
      .select({
        id: pointRedemptions.id,
        itemId: pointRedemptions.itemId,
        costPoints: pointRedemptions.costPoints,
        costCoins: pointRedemptions.costCoins,
        faceValue: pointRedemptions.faceValue,
        pinCodeCipher: pointRedemptions.pinCodeCipher,
        status: pointRedemptions.status,
        expiresAt: pointRedemptions.expiresAt,
        usedAt: pointRedemptions.usedAt,
        createdAt: pointRedemptions.createdAt,
        itemName: pointShopItems.name,
        itemCategory: pointShopItems.category,
      })
      .from(pointRedemptions)
      .innerJoin(pointShopItems, eq(pointRedemptions.itemId, pointShopItems.id))
      .where(eq(pointRedemptions.userId, userId))
      .orderBy(desc(pointRedemptions.createdAt))
      .limit(50);

    const now = Date.now();
    return rows.map((r) => {
      const status = r.status === 'issued' && r.expiresAt && r.expiresAt.getTime() <= now ? 'expired' : r.status;
      return {
        id: r.id,
        itemId: r.itemId,
        itemName: displayName(r.itemName),
        itemCategory: r.itemCategory,
        costPoints: r.costPoints,
        costCoins: r.costCoins,
        faceValue: r.faceValue,
        pinCode: status === 'issued' ? this.crypto.tryDecrypt(r.pinCodeCipher) : null,
        status,
        expiresAt: r.expiresAt,
        usedAt: r.usedAt,
        createdAt: r.createdAt,
      };
    });
  }

  async markAsUsed(userId: string, redemptionId: string) {
    const [changed] = await this.db.update(pointRedemptions)
      .set({ status: 'used', usedAt: new Date() })
      .where(and(
        eq(pointRedemptions.id, redemptionId),
        eq(pointRedemptions.userId, userId),
        eq(pointRedemptions.status, 'issued'),
        or(isNull(pointRedemptions.expiresAt), gt(pointRedemptions.expiresAt, sql`now()`)),
      )).returning({ id: pointRedemptions.id });
    if (!changed) throw new ConflictException('找不到可使用的禮券，請重新整理。');
    return { message: '已標記為使用' };
  }
}
