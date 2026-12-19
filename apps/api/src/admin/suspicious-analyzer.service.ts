import { z } from 'zod';
import { redactPayload } from '../common/pii';
import { Injectable, Logger } from '@nestjs/common';
import { ZaiClient } from '../ai-audit/zai.client';

// Return only the fields used by the review panel. Extra model output may echo
// unrelated input, and absent signals must not turn into invented evidence.
const analysisSchema = z.object({
  severity: z.enum(['low', 'medium', 'high']),
  reasoning: z.string().trim().min(1),
  signals: z.array(z.string()).nullish().transform(items => items ?? []),
  recommendation: z.enum(['reject', 'review_more', 'accept']),
  recommendationReason: z.string().trim().min(1),
});

export type SuspiciousAnalysis = z.infer<typeof analysisSchema>;

interface AnalyzeInput {
  surveyTitle: string;
  rewardPoints: number;
  antiCheatScore: number;
  suspiciousFlags: string[];
  fillDurationSeconds: number | null;
}

@Injectable()
export class SuspiciousAnalyzerService {
  private readonly logger = new Logger(SuspiciousAnalyzerService.name);
  constructor(private readonly zai: ZaiClient) {}

  async analyze(input: AnalyzeInput): Promise<SuspiciousAnalysis> {
    input = redactPayload(input);
    const prompt = this.buildPrompt(input);
    try {
      const raw = await this.zai.jsonChat<unknown>(
        '你是問卷反作弊分析師。依據提供的訊號用繁體中文說明，不得推測身分或重述個資。' +
          '只輸出一個 JSON 物件，保留指定的英文鍵名與列舉值，不要包在其他欄位內。',
        prompt,
        { temperature: 0.1, promptKey: 'suspicious-response', promptVersion: 'v2' },
      );
      const result = analysisSchema.safeParse(raw);
      if (result.success) return redactPayload(result.data);
      this.logger.warn('可疑填答分析格式不完整，改用規則判讀');
      return this.fallback(input);
    } catch {
      this.logger.error('AI 可疑分析失敗');
      return this.fallback(input);
    }
  }

  private buildPrompt(input: AnalyzeInput): string {
    return [
      '請分析這筆填答為何被反作弊系統標記為可疑：',
      '',
      `問卷標題：${input.surveyTitle}`,
      `獎勵金額：NT$${input.rewardPoints}`,
      `反作弊分數：${input.antiCheatScore} / 100（越高越可疑）`,
      `填答時長：${input.fillDurationSeconds ?? '未知'} 秒`,
      `系統標記的可疑訊號：`,
      ...(input.suspiciousFlags.length > 0
        ? input.suspiciousFlags.map((f) => `  - ${f}`)
        : ['  (無)']),
      '',
      '參考標準：',
      '- 一般問卷填答時長：60-300 秒',
      '- 低於 30 秒時應結合題數與其他訊號判讀',
      '- 反作弊分數 ≥ 80：嚴重可疑',
      '- 反作弊分數 60-79：中度可疑',
      '- 反作弊分數 < 60：輕度可疑',
      '',
      '不得僅憑填答秒數判斷作弊。依據不足時請建議人工複核。',
      '必須包含以下五個欄位，替換說明文字與範例值。signals 無資料時填 []。',
      '{',
      '  "severity": "low",',
      '  "reasoning": "一至兩句分析",',
      '  "signals": ["具體訊號"],',
      '  "recommendation": "review_more",',
      '  "recommendationReason": "處置理由"',
      '}',
      'severity 只能是 low、medium、high。',
      'recommendation 只能是 reject、review_more、accept。',
    ].join('\n');
  }

  private fallback(input: AnalyzeInput): SuspiciousAnalysis {
    const severity: 'low' | 'medium' | 'high' =
      input.antiCheatScore >= 80 ? 'high' :
      input.antiCheatScore >= 60 ? 'medium' : 'low';

    const signals: string[] = [];
    if (input.fillDurationSeconds !== null && input.fillDurationSeconds < 30) {
      signals.push(`填答時長僅 ${input.fillDurationSeconds} 秒，遠低於合理範圍（60+ 秒）`);
    }
    if (input.antiCheatScore >= 80) {
      signals.push('反作弊分數高達 ' + input.antiCheatScore + '，屬於嚴重可疑');
    }
    signals.push(...input.suspiciousFlags);

    return {
      severity,
      reasoning: 'AI 服務暫時不可用。以下為基於規則的初步分析。',
      signals,
      recommendation: severity === 'high' ? 'reject' : 'review_more',
      recommendationReason:
        severity === 'high'
          ? '反作弊分數過高，建議拒絕並阻擋該受試者再次填答'
          : '需要查看實際答案內容後再決定',
    };
  }
}
