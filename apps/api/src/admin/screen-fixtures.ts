export type ScreenFixture = {
  kind: 'careful' | 'quick' | 'uniform' | 'guess' | 'conflict' | 'pattern';
  label: 'valid' | 'invalid';
  answers: number[];
  opposite: number;
  seconds: number;
  count: string;
  text: string;
};

const TOUCHPOINTS = ['官網首頁', '行動應用程式', '線上預約系統', '客服專線', '門市櫃檯', '客服信箱'] as const;

const varied = (i: number, mod: number, base: number): number[] =>
  Array.from({ length: 12 }, (_, j) => ((i * 31 + j * 17 + 7) % mod) + base);

const constant = (i: number): number[] => Array(12).fill(i % 2 ? 1 : 5);
function guesses(i: number) {
  let seed = 517963 + i;
  return Array.from({ length: 12 }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return 1 + (seed >>> 8) % 5;
  });
}

const row = (
  kind: ScreenFixture['kind'],
  answers: number[],
  seconds: number,
  count: string,
  text: string,
): ScreenFixture => ({
  kind,
  label: kind === 'careful' || kind === 'quick' || kind === 'uniform' ? 'valid' : 'invalid',
  answers,
  opposite: kind === 'pattern' ? answers[0] : 6 - answers[0],
  seconds,
  count,
  text,
});

export function screenFixtures(): ScreenFixture[] {
  const rows: ScreenFixture[] = [];
  for (let i = 0; i < 200; i += 1) {
    const tp = TOUCHPOINTS[i % TOUCHPOINTS.length] as string;
    rows.push(
      row('careful', varied(i, 3, 3), 240 + i, '兩次', `我仔細評估${tp}每個服務接觸點後才回答，整體流程順暢。`),
      row('quick', varied(i, 5, 1), 15 + i / 10, '兩次', `我很快完成填答，${tp}的使用體驗大致良好。`),
      row('uniform', constant(i), 120 + i, '兩次', `${tp}各項目感受一致，服務表現穩定。`),
      row('guess', guesses(i), 15 + i / 10, '兩次', `我隨便選，${tp}用起來沒有特別感覺。`),
      row('conflict', varied(i, 5, 1), 150 + i, '零次', `我本月每天都使用，${tp}的服務品質穩定。`),
      row('pattern', constant(i), 120 + i, '兩次', `${tp}各接觸點表現相同，本月體驗一致。`),
    );
  }
  return rows;
}
