import { describe, expect, it, vi } from 'vitest';
import type { ZaiClient } from '../ai-audit/zai.client';
import { SuspiciousAnalyzerService } from './suspicious-analyzer.service';

describe('可疑填答的個資遮蔽', () => {
  it.each([true, false])('送出、回傳及備援都不含聯絡方式 (online=%s)', async online => {
    const jsonChat = vi.fn(async () => {
      if (!online) throw new Error('unavailable');
      return { reasoning: '聯絡 qa@example.test', signals: ['身分證 A100000000'], recommendationReason: '姓名：林測試' };
    });
    const service = new SuspiciousAnalyzerService({ jsonChat } as unknown as ZaiClient);
    const result = await service.analyze({
      surveyTitle: '回饋 owner@example.test', rewardPoints: 0, antiCheatScore: 75,
      suspiciousFlags: ['速度過快 0900-000-123'], fillDurationSeconds: 12,
    });
    expect(jsonChat).toHaveBeenCalledOnce();
    expect(JSON.stringify(jsonChat.mock.calls)).toContain('速度過快 [已遮蔽]');
    expect(JSON.stringify([jsonChat.mock.calls, result])).not.toMatch(/example.test|0900|A100000000|林測試/);
  });
});
