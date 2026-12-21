import { randomInt } from 'node:crypto';
import { LOCAL } from '../ai/provider-catalog';
import { zaiTelemetry } from '../ai-audit/telemetry';
import type { SurveyModel } from '../ai/survey-models';

const events = [
  '社區讀書會',
  '攝影講座',
  '植物市集',
  '插畫展覽',
  '手作體驗課',
  '音樂欣賞會',
  '週末桌遊會',
  '天文分享會',
  '繪本導讀',
  '陶藝課程',
  '走讀說明會',
  '志工交流會',
  '茶文化講座',
  '花藝工作坊',
  '公益書展',
  '春日音樂會',
  '地方影展',
  '自然觀察課',
];

export type Scenario = { event: string; detail: 'room' | 'time'; insertAfterIndex: number };
export const eventKey = (name: string) => name.normalize('NFKC').replace(/\s+/g, '').toLowerCase();

export function localChecks(titles: string[], count: number, requested?: SurveyModel) {
  const choices = events.filter((event) => !titles.some((title) => eventKey(title).includes(event)));
  const pool = choices.length >= count ? choices : [...events];
  const first = randomInt(2);
  const value: Scenario[] = Array.from({ length: count }, (_, i) => ({
    event: pool.splice(randomInt(pool.length), 1)[0],
    detail: (first + i) % 2 ? 'time' : 'room',
    insertAfterIndex: Math.max(1, Math.floor((titles.length * (i + 1)) / (count + 1))),
  }));
  zaiTelemetry.record({
    ts: Date.now(),
    model: LOCAL,
    promptKey: requested ? 'attention-check.fallback' : 'attention-check.local',
    latencyMs: 0,
    attempts: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    cacheHit: false,
    finishReason: 'local',
  });
  return { value, model: LOCAL, ...(requested && { requestedModel: requested }) };
}
