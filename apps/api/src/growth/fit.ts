export type FitInput = {
  rewardPoints: number;
  rewardMode?: string | null;
  estimatedMinutes?: number | null;
  externalUrl: string | null;
  isBrandSurvey?: boolean | null;
  couponTitle?: string | null;
  publishedAt: Date | null;
  targetCount?: number;
  completedCount?: number;
};

const DAY = 86400000;

export function taskFit(t: FitInput, now: number): { bonus: number; reasons: string[] } {
  const reasons: string[] = [];
  if (t.externalUrl || t.isBrandSurvey || t.couponTitle) return { bonus: 0, reasons };
  const full =
    t.targetCount !== undefined &&
    t.completedCount !== undefined &&
    t.targetCount > 0 &&
    t.completedCount >= t.targetCount;
  if (full) return { bonus: 0, reasons };
  let bonus = 0;
  const minutes = t.estimatedMinutes;
  if (
    t.rewardMode === 'fixed' &&
    typeof minutes === 'number' &&
    Number.isInteger(minutes) &&
    minutes >= 1 &&
    minutes <= 60 &&
    t.rewardPoints / minutes >= 5
  ) {
    bonus += 3;
    reasons.push('每分鐘預估問幣較高');
  }
  if (
    t.targetCount !== undefined &&
    t.completedCount !== undefined &&
    t.targetCount > 0 &&
    t.completedCount < t.targetCount / 2 &&
    t.publishedAt !== null &&
    now - t.publishedAt.getTime() >= 7 * DAY
  ) {
    bonus += 2;
    reasons.push('仍需要更多回覆');
  }
  return { bonus, reasons };
}
