export function uncertainty(x: {
  decision: 'passed' | 'rejected' | 'suspicious';
  confirmed: boolean;
  failedCheck: boolean;
  reverseConflict: boolean;
  patterned: boolean;
  textRisk: string | null;
}): string | null {
  if (x.decision === 'suspicious') return null;
  if (x.decision === 'passed') {
    if (x.textRisk !== null) return x.textRisk;
    return x.reverseConflict && x.patterned ? '多項作答訊號不一致，請人工確認' : null;
  }
  if (x.confirmed) return null;
  if (!x.failedCheck && !x.reverseConflict && !x.patterned) return '僅有速度或短答訊號，請人工確認';
  if (x.failedCheck && !x.reverseConflict && !x.patterned) return '單一檢核失誤，請人工確認';
  if (!x.failedCheck || (!x.reverseConflict && !x.patterned)) return '缺少獨立佐證，請人工確認';
  return null;
}
