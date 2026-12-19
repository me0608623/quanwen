/**
 * 去識別化（SSOT: 問卷資料儲存與規模化設計.md §5.3、ADR-009-D4、個資鐵律）。
 * 純函式。匯出與 AI 分析兩條路徑都先過這裡。
 */
import { createHash } from 'crypto';

import { maskIdentifiers } from '../../common/pii';

export function redactPii(text: string | null | undefined): string {
  return maskIdentifiers(text ?? '');
}

/**
 * per-survey 穩定假名：同一份問卷內，同一受試者恆得同一假名；跨問卷不可連結。
 * 不可逆（單向 hash），不外洩原始 respondent_id。
 */
export function pseudonym(surveyId: string, respondentId: string): string {
  const h = createHash('sha256').update(`${surveyId}:${respondentId}`).digest('hex');
  return `R-${h.slice(0, 8)}`;
}
