import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const fallbackKey = randomBytes(32);
function signature(survey: string, subject: string, start: string) {
  return createHmac('sha256', process.env.JWT_SECRET || fallbackKey)
    .update(JSON.stringify(['survey-start-v1', survey, subject, start])).digest();
}

export function startTimer(survey: string, subject: string, now = Date.now()) {
  return now + '.' + signature(survey, subject, String(now)).toString('hex');
}

export function elapsedSeconds(survey: string, subject: string, token?: string, now = Date.now()) {
  const match = token?.match(/^(\d{13})\.([a-f0-9]{64})$/);
  if (!match || !timingSafeEqual(signature(survey, subject, match[1]), Buffer.from(match[2], 'hex'))) return null;
  const elapsed = now - Number(match[1]);
  return elapsed >= 0 ? Math.floor(elapsed / 1000) : null;
}

export const TIME_REVIEW = '基本填答時間複核';
export function timingFlag(minutes: number, seconds: number | null, visible: number, total: number) {
  if (!total || !visible) return null;
  if (seconds === null) return TIME_REVIEW + '：無法驗證開始時間';
  const threshold = Math.ceil(minutes * 60 * visible / total / 3);
  return seconds < threshold
    ? TIME_REVIEW + '：實際 ' + seconds + ' 秒，低於 ' + threshold + ' 秒（設定 ' + minutes + ' 分鐘，可見 ' + visible + '/' + total + ' 題）'
    : null;
}
