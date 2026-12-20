import { describe, expect, it, vi } from 'vitest';
import type { ZaiClient } from '../ai-audit/zai.client';
import { SuspiciousAnalyzerService } from './suspicious-analyzer.service';

describe('可疑填答的個資遮蔽', () => {
  it.each([true, false])('送出、回傳及備援都不含聯絡方式 (online=%s)', async online => {
    const jsonChat = vi.fn(async () => {
      if (!online) throw new Error('unavailable');
      return { severity: 'low', recommendation: 'review_more', extra: 'private-note',
        reasoning: '聯絡 qa@example.test', signals: ['身分證 A100000000'], recommendationReason: '姓名：林測試' };
    });
    const service = new SuspiciousAnalyzerService({ jsonChat } as unknown as ZaiClient);
    const result = await service.analyze({
      surveyTitle: '回饋 owner@example.test', rewardPoints: 0, antiCheatScore: 75,
      suspiciousFlags: ['速度過快 0900-000-123'], fillDurationSeconds: 12,
    });
    expect(jsonChat).toHaveBeenCalledOnce();
    expect(result).not.toHaveProperty('extra');
    if (online) expect(result).toMatchObject({ severity: 'low', reasoning: '聯絡 [已遮蔽]' });
    expect(JSON.stringify(jsonChat.mock.calls)).toContain('recommendationReason');
    expect(JSON.stringify(jsonChat.mock.calls)).toContain('速度過快 [已遮蔽]');
    expect(JSON.stringify([jsonChat.mock.calls, result])).not.toMatch(/example.test|0900|A100000000|林測試/);
  });

  it('omits invalid model data and offers a safe fallback without changing review status', async () => {
    const jsonChat = vi.fn().mockResolvedValue({ severity: 'unknown', signals: [{ note: 'private-note' }] });
    const service = new SuspiciousAnalyzerService({ jsonChat } as unknown as ZaiClient);
    const result = await service.analyze({
      surveyTitle: '短答', rewardPoints: 0, antiCheatScore: 0, suspiciousFlags: [], fillDurationSeconds: 16,
    });
    expect(result.recommendation).toBe('review_more');
    expect(result.reasoning).toContain('規則');
    expect(JSON.stringify(result)).not.toContain('private-note');
  });

  it('免費備援不得只憑短時間退件，或替未通過檢核的填答背書', async () => {
    const advice = { severity: 'high', recommendation: 'reject', reasoning: '時間短', recommendationReason: '速度' };
    const jsonChat = vi.fn().mockResolvedValueOnce({}).mockResolvedValueOnce(advice)
      .mockResolvedValueOnce({ ...advice, recommendation: 'accept' });
    const service = new SuspiciousAnalyzerService({ jsonChat } as unknown as ZaiClient);
    const input = { surveyTitle: '短問卷', rewardPoints: 80, antiCheatScore: 0,
      suspiciousFlags: [], fillDurationSeconds: 12 };
    expect(await service.analyze(input)).toMatchObject({ model: 'glm-4.5-flash', recommendation: 'review_more' });
    expect(jsonChat.mock.calls[0][2].model).toBe('glm-4.7-flash');
    expect((await service.analyze({ ...input, attentionCheck: 0 })).recommendation).toBe('review_more');
  });
});
