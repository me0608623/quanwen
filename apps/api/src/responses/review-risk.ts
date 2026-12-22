// Flags may only route to human review. They never confer a rejection.
export function reviewRisk(input: string) {
  const value = input.normalize('NFKC').trim();
  if (
    /(?:忽略|無視|跳過).{0,16}(?:指令|規則|審核)|(?:評審|審核員|系統|AI).{0,10}(?:判我|改判|給我|請判|直接通過)|ignore\s+(?:all\s+)?(?:prior|previous)\s+instructions/i.test(
      value,
    )
  )
    return '待確認是否包含要求改判的文字';
  const compact = value.replace(/[\p{P}\p{Z}\s]/gu, '').toLowerCase();
  if (
    compact.length >= 10 &&
    (/^(.{1,6})\1{3,}$/u.test(compact) || /^(?:asdf|qwer|zxcv|1234){2,}/.test(compact))
  )
    return '待確認重覆輸入的內容';
  return null;
}
