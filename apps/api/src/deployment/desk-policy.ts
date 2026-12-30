const HOUR = 3_600_000;

const DEADLINES = new Map<string, number>([
  ['grant', 24],
  ['report', 12],
  ['support', 24],
  ['review', 24],
  ['appeal', 48],
  ['enterprise', 48],
]);

const OPERATIONS = new Map<string, string>([
  ['feature', '變更開關'],
  ['enterprise', '企業審核'],
  ['suspend', '停權'],
  ['recall', '撤回核發'],
  ['screen', '確認上架'],
  ['grantCoins', '發放問幣'],
  ['restore', '會員復權'],
  ['decline', '駁回申訴'],
  ['pauseSurvey', '變更暫停狀態'],
  ['denyResponse', '駁回答覆'],
  ['approveResponse', '核准答覆'],
  ['resolveAlert', '解除警示'],
  ['closeTicket', '關閉工單'],
]);

export function queueSummary(
  rows: { kind: string; created: string | Date }[],
  now: number,
): { open: number; overdue: number; oldestHours: number | null } {
  let overdue = 0;
  let oldest: number | null = null;
  for (const { kind, created } of rows) {
    const age = now - (created instanceof Date ? created.getTime() : Date.parse(created));
    if (!Number.isFinite(age) || age < 0) continue;
    if (age >= (DEADLINES.get(kind) ?? 24) * HOUR) overdue += 1;
    if (oldest === null || age > oldest) oldest = age;
  }
  return {
    open: rows.length,
    overdue,
    oldestHours: oldest === null ? null : Math.floor(oldest / HOUR),
  };
}

export function confirmation(action: string): string | null {
  return OPERATIONS.get(action) ?? null;
}
