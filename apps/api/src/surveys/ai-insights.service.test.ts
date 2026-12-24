import { describe, it, expect, vi, beforeEach } from 'vitest';
import { questionSummary } from '../responses/question-summary';
import { AiInsightsService } from './ai-insights.service';
import { ZaiError, type ZaiClient } from '../ai-audit/zai.client';
import { clearInsightsCache } from './analysis/insights-cache';

// 最小 stats 輸入（3 份以上才會打 LLM）
const stats = {
  title: '測試問卷',
  totalResponses: 12,
  questionStats: [
    {
      questionId: 'q1',
      title: '你最常用哪個通路?',
      type: 'single_choice',
      totalAnswers: 12,
      optionCounts: [
        { label: '7-11', count: 8 },
        { label: '全家', count: 4 },
      ],
    },
    {
      questionId: 'q2',
      title: '整體滿意度',
      type: 'rating',
      totalAnswers: 12,
      averageRating: 4.2,
    },
  ],
  qualityDistribution: {
    total: 12, passed: 10, suspicious: 1, rejected: 1, unaudited: 0, avgScore: 84,
  },
};

function makeService(chatImpl: (...a: unknown[]) => Promise<string>) {
  const zai = { chat: vi.fn(chatImpl) } as unknown as ZaiClient;
  return { svc: new AiInsightsService(zai), zai };
}

describe('AiInsightsService — 簡單/詳細報告分級', () => {
  beforeEach(() => {
    clearInsightsCache();
  });

  it('isolates cached reports by the model sent to Z.ai', async () => {
    const { svc, zai } = makeService(async (_, options) =>
      JSON.stringify({ summary: (options as { model: string }).model }));
    for (const model of ['glm-4.7-flash', 'glm-4.5-flash', 'glm-4.7-flash'] as const) {
      expect(await svc.analyze(stats, 'simple', model)).toMatchObject({ summary: model, model });
    }
    expect(zai.chat).toHaveBeenCalledTimes(2);
  });

  it('removes unsupported benchmark comparisons while keeping observed ratings and decimals', async () => {
    const { svc } = makeService(async () => JSON.stringify({
      summary: '本次有 12 份填答。整體滿意度略低於平均，建議改善。',
      keyFindings: ['平均分為 4.20 / 5。', '分數高於業界平均。'],
      questionBreakdown: [{ question: '整體滿意度', insight: '低於市場平均。平均 4.20 分。' }],
      crossFindings: ['Above average'],
      methodology: '未提供外部基準。',
    }));
    const r = await svc.analyze(stats, 'detailed');
    expect(r.summary).toBe('本次有 12 份填答。');
    expect(r.keyFindings).toEqual(['平均分為 4.20 / 5。']);
    expect(r.questionBreakdown?.[0].insight).toBe('平均 4.20 分。');
    expect(r.crossFindings).toEqual([]);
    expect(r.methodology).toBe('未提供外部基準。');
  });

  it('keeps percentages tied to actual options and drops invented thresholds and aggregates', async () => {
    const { svc } = makeService(async () => JSON.stringify({
      summary: '共六人參與。超過80%每週點外送。',
      keyFindings: ['每週一次為 40%。', '每週一次為 80%。', '每週一次與兩次合計80%。', '少於40％每週一次。'],
      questionBreakdown: [{ question: '頻率', insight: '近90%每週一次。每週兩次佔40%。' }],
    }));
    const r = await svc.analyze({ ...stats, totalResponses: 6, questionStats: [{
      ...stats.questionStats[0], totalAnswers: 5, optionCounts: [
        { label: '每週一次', count: 2 }, { label: '每週兩次', count: 2 }, { label: '其他', count: 1 },
      ],
    }] }, 'detailed');
    expect(r.summary).toBe('共六人參與。');
    expect(r.keyFindings).toEqual(['每週一次為 40%。']);
    expect(r.questionBreakdown?.[0].insight).toBe('每週兩次佔40%。');
  });

  it('tries the free backup for malformed report JSON', async () => {
    const chat = vi.fn().mockResolvedValueOnce('{"summary":').mockResolvedValueOnce('{"summary":"有效報告"}');
    const result = await new AiInsightsService({ chat } as never).analyze(stats);
    expect(result).toMatchObject({ summary: '有效報告', model: 'glm-4.5-flash', requestedModel: 'glm-4.7-flash' });
    expect(chat).toHaveBeenCalledTimes(2);
  });

  it('does not cache or charge for a summary consisting only of an unsupported comparison', async () => {
    const { svc, zai } = makeService(async () => JSON.stringify({ summary: '滿意度高於平均。' }));
    expect((await svc.analyze(stats)).fallbackReason).toBe('unavailable');
    await svc.analyze(stats);
    expect(zai.chat).toHaveBeenCalledTimes(2);
  });

  const contactStats = {
    ...stats,
    title: '調查 survey@example.test',
    questionStats: [
      { questionId: 'open', type: 'text', totalAnswers: 1, title: '留言 0912-345-678',
        sampleTexts: [null, '喜歡服務 user@example.test', '甲'.repeat(115) + ' contact@example.test'] },
      { ...stats.questionStats[0], optionCounts: [{ label: '門市 0922-222-222', count: 1 }] },
    ],
  };

  it.each(['simple', 'detailed'] as const)('masks contact details before truncating %s prompts and quoting answers', async report => {
    const { svc, zai } = makeService(async () => JSON.stringify({ summary: '摘要', keyFindings: ['服務好'] }));
    const result = await svc.analyze(contactStats, report);
    const prompt = vi.mocked(zai.chat).mock.calls[0][0][1].content;
    expect(prompt).not.toMatch(/@example|0912|0922|cont/);
    expect(prompt).toContain('喜歡服務 [已遮蔽]');
    expect(result.keyFindings[0]).toContain('喜歡服務 [已遮蔽]');
    expect(contactStats.questionStats[0].sampleTexts?.[1]).toBe('喜歡服務 user@example.test');
  });

  it('masks open answers and labels in the low-sample report without calling a model', async () => {
    const { svc, zai } = makeService(async () => '{}');
    const result = await svc.analyze({ ...contactStats, totalResponses: 2 }, 'detailed');
    expect(zai.chat).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toMatch(/@example|0912|0922/);
    expect(result.keyFindings[0]).toContain('喜歡服務 [已遮蔽]');
  });

  it('masks contact details in aggregate sentiment prompts before truncating answers', async () => {
    const jsonChat = vi.fn(async (_system: string, _prompt: string) => ({ positive: 1 }));
    const svc = new AiInsightsService({ jsonChat } as unknown as ZaiClient);
    await svc.analyzeTextSentiment('服務 0912-345-678', ['喜歡服務 user@example.test', '乙'.repeat(195) + ' contact@example.test']);
    const prompt = jsonChat.mock.calls[0][1];
    expect(prompt).not.toMatch(/@example|0912|cont/);
    expect(prompt).toContain('喜歡服務 [已遮蔽]');
  });

  it('simple：LLM 成功 → reportType=simple，無 detailed 區塊', async () => {
    const { svc } = makeService(async () =>
      JSON.stringify({
        summary: '整體滿意度高',
        keyFindings: ['7-11 最受歡迎 (67%)'],
        concerns: ['樣本偏少'],
        recommendations: ['擴大樣本'],
      }),
    );
    const r = await svc.analyze(stats, 'simple');
    expect(r.reportType).toBe('simple');
    expect(r.summary).toContain('滿意度');
    expect(r.questionBreakdown).toBeUndefined();
    expect(r.crossFindings).toBeUndefined();
    expect(r.methodology).toBeUndefined();
  });

  it('detailed：LLM 成功 → reportType=detailed，含逐題/交叉/方法', async () => {
    const { svc } = makeService(async () =>
      JSON.stringify({
        summary: '詳細摘要',
        keyFindings: ['發現一', '發現二'],
        questionBreakdown: [
          { question: '你最常用哪個通路?', insight: '7-11 領先' },
          { question: '整體滿意度', insight: '平均 4.2 偏高' },
        ],
        crossFindings: ['高滿意者多用 7-11'],
        concerns: ['樣本 12 份偏少'],
        recommendations: ['追加題目驗證'],
        methodology: '樣本 12 份，品質分 84，結論信賴度中等。',
      }),
    );
    const r = await svc.analyze(stats, 'detailed');
    expect(r.reportType).toBe('detailed');
    expect(r.questionBreakdown).toHaveLength(2);
    expect(r.questionBreakdown?.[0]).toHaveProperty('insight');
    expect(r.crossFindings?.length).toBeGreaterThan(0);
    expect(r.methodology).toContain('信賴度');
  });

  it('預設參數 = simple', async () => {
    const { svc } = makeService(async () => JSON.stringify({ summary: 's', keyFindings: [], concerns: [], recommendations: [] }));
    const r = await svc.analyze(stats);
    expect(r.reportType).toBe('simple');
  });

  function numericStats(values: string[]) {
    const q = { questionId: 'delta', type: 'text', title: '數量變化', config: { inputType: 'numeric' } };
    const answers = values.map(textAnswer => ({ textAnswer, ratingValue: null, selectedOptionIds: null }));
    return {
      title: '數字調查', totalResponses: values.length,
      questionStats: [{ ...q, ...questionSummary(q, answers, []) }],
    };
  }

  it.each(['simple', 'detailed'] as const)('數字題在 %s 提示中使用逐題統計並排除原始答案', async report => {
    const { svc, zai } = makeService(async () => JSON.stringify({ summary: '已統計' }));
    const input = numericStats(['0', '-2', '8', '', '0912345678']);
    const numeric = input.questionStats[0];
    input.questionStats.push({ ...numeric, questionId: 'personal', title: '手機號碼',
      descriptive: { ...numeric.descriptive!, mean: 87321 } });
    await svc.analyze(input, report);
    const prompt = vi.mocked(zai.chat).mock.calls[0][0][1].content;
    expect(prompt).toContain('Q1（數字題）：數量變化');
    expect(prompt).toContain('作答人數：3');
    expect(prompt).toContain('平均數 2.00、中位數 0.00、標準差 4.32');
    expect(prompt).not.toMatch(/文字回答樣本|0912345678|87321/);
  });

  it.each([2, 4])('數字題備援報告保留零值與有效作答人數（%i 份）', async total => {
    const { svc, zai } = makeService(async () => { throw new Error('offline'); });
    const result = await svc.analyze(numericStats(['-2', '2', '', '0912345678'].slice(0, total)), 'detailed');
    expect(zai.chat).toHaveBeenCalledTimes(total < 3 ? 0 : 1);
    expect(result.keyFindings[0]).toContain('平均數 0.00、中位數 0.00、標準差 2.00');
    expect(result.questionBreakdown?.[0].insight).toContain('2 人作答');
    expect(JSON.stringify(result)).not.toMatch(/尚無有效作答|0912345678/);
  });

  function matrixStatsInput(multiple: boolean, values: unknown[]) {
    const matrix = { rows: ['環境', '服務', '未填列'], columns: ['好', '普通'], multiple };
    const q = { questionId: 'matrix', type: 'matrix', title: '消費體驗', config: { matrix } };
    const answers = values.map(value => ({
      textAnswer: JSON.stringify(value), ratingValue: null, selectedOptionIds: null,
    }));
    return {
      title: '體驗調查', totalResponses: values.length,
      questionStats: [{ ...q, ...questionSummary(q, answers, []) }],
    };
  }

  it.each(['simple', 'detailed'] as const)('矩陣題備援 %s 保留單選並列與複選逐列人數', async report => {
    const { svc, zai } = makeService(async () => { throw new Error('offline'); });
    const single = await svc.analyze(matrixStatsInput(false, [
      { 環境: '好', 服務: '好' }, { 環境: '普通' },
    ]), report);
    expect(zai.chat).not.toHaveBeenCalled();
    expect(single.keyFindings[0]).toContain('單選矩陣共 2 人作答');
    const multi = await svc.analyze(matrixStatsInput(true, [
      { 環境: { 好: true, 普通: true }, 服務: { 好: true } },
      { 環境: { 好: true }, 服務: { 好: false } }, {}, {},
    ]), report);
    expect(zai.chat).toHaveBeenCalledTimes(1);
    expect(multi.keyFindings[0]).toContain('複選矩陣共 2 人作答');
    expect(JSON.stringify([single, multi])).not.toMatch(/尚無有效作答|未填列/);
    if (report === 'detailed') {
      expect(single.questionBreakdown?.[0].insight).toContain('「環境」2 人作答，「好」1 人、「普通」1 人');
      expect(multi.questionBreakdown?.[0].insight).toContain('「環境」2 人作答，「好」2 人、「普通」1 人');
      expect(multi.questionBreakdown?.[0].insight).toContain('「服務」1 人作答，「好」1 人');
    }
  });

  it('矩陣題備援的長表摘要說明省略範圍並遮蔽聯絡資訊', async () => {
    const { svc } = makeService(async () => { throw new Error('offline'); });
    const cells = Array.from({ length: 13 }, (_, i) => ({ label: `選項${i + 1}`, count: 1 }));
    const matrixRows = Array.from({ length: 14 }, (_, i) => ({
      label: i ? `項目${i + 1}` : 'test@example.com', answered: 1, cells,
    }));
    const result = await svc.analyze({
      title: '長表', totalResponses: 1,
      questionStats: [{ questionId: 'm', title: '意見', type: 'matrix', totalAnswers: 1, multiple: true, matrixRows }],
    }, 'detailed');
    const insight = result.questionBreakdown?.[0].insight;
    expect(insight).toContain('另有 1 個選項未列出');
    expect(insight).toContain('另有 2 列未列出');
    expect(insight).not.toMatch(/test@example.com|選項13|項目13/);
  });

  it('矩陣題備援不把已取消的勾選當成作答', async () => {
    const { svc } = makeService(async () => { throw new Error('offline'); });
    const result = await svc.analyze(matrixStatsInput(true, [{ 環境: { 好: false } }, {}]), 'detailed');
    expect(result.keyFindings).toEqual([]);
    expect(result.questionBreakdown).toEqual([]);
    expect(result.concerns.join('')).toContain('尚無有效作答');
  });

  it.each([2, 4])('多選題備援報告以該題作答人數計算比例（整份問卷 %i 人）', async totalResponses => {
    const { svc, zai } = makeService(async () => { throw new Error('offline'); });
    const result = await svc.analyze({
      title: '飲品調查',
      totalResponses,
      questionStats: [{
        questionId: 'drinks', title: '偏好的飲品', type: 'multiple_choice', totalAnswers: 2,
        optionCounts: [{ label: '紅茶', count: 1 }, { label: '咖啡', count: 2 }],
      }],
    }, 'detailed');
    expect(zai.chat).toHaveBeenCalledTimes(totalResponses < 3 ? 0 : 1);
    expect(result.keyFindings[0]).toContain('「咖啡」（100%）');
    expect(result.questionBreakdown?.[0].insight).toContain('「咖啡」（100%）');
    expect(result.questionBreakdown?.[0].insight).toContain('2 人作答');
  });

  it('樣本 < 3 → fallback，保留 reportType；detailed 仍給逐題 + 方法', async () => {
    const { svc, zai } = makeService(async () => '{}');
    const r = await svc.analyze({ ...stats, totalResponses: 2 }, 'detailed');
    expect(zai.chat).not.toHaveBeenCalled(); // 樣本太少不打 LLM
    expect(r.reportType).toBe('detailed');
    expect(Array.isArray(r.questionBreakdown)).toBe(true);
    expect(r.methodology).toBeTruthy();
  });

  it('LLM 失敗 → fallback，保留 reportType', async () => {
    const { svc } = makeService(async () => {
      throw new Error('ZAI down');
    });
    const r = await svc.analyze(stats, 'detailed');
    expect(r.reportType).toBe('detailed');
    expect(r.summary).toContain('AI 服務暫時不可用');
    expect(Array.isArray(r.questionBreakdown)).toBe(true);
  });

});

it('masks nested model output before truncation and cache, including escaped contact details', async () => {
  clearInsightsCache();
  const content = { summary: '甲'.repeat(296) + ' leak@example.test', concerns: ['0912-345-678'],
    questionBreakdown: [{ question: '姓名：林測試', insight: '信箱 leak@example.test' }] };
  const { svc, zai } = makeService(async () => JSON.stringify(content));
  const report = await svc.analyze(stats, 'detailed');
  expect(JSON.stringify(report)).not.toMatch(/lea|@example|0912|林測試/);
  expect(report.questionBreakdown?.[0].insight).toContain('[已遮蔽]');
  expect(await svc.analyze(stats, 'detailed')).toEqual(report);
  expect(zai.chat).toHaveBeenCalledTimes(1);
});

it('keeps response IDs local and masks text in successful and fallback sentiment badges', async () => {
  const jsonChat = vi.fn().mockResolvedValueOnce([{ idx: 1, sentiment: 'positive' }]).mockRejectedValueOnce(new Error('offline'));
  const svc = new AiInsightsService({ jsonChat } as unknown as ZaiClient);
  const rows = [{ responseId: 'local-row-id', text: '喜歡！ test@example.test' }];
  for (const sentiment of ['positive', 'neutral']) {
    const result = await svc.analyzeResponseSentiments('survey', 'field', rows);
    expect(result.sentiments).toEqual([{ responseId: 'local-row-id', questionId: 'field', text: '喜歡！ [已遮蔽]', sentiment }]);
  }
  expect(JSON.stringify(jsonChat.mock.calls)).not.toMatch(/local-row-id|test@example/);
});

it('masks statistics inputs and skips prompts for direct identifiers', async () => {
  const jsonChat = vi.fn().mockResolvedValue({ interpretation: '結果 0912345678', caveats: ['abc@example.test'] });
  const svc = new AiInsightsService({ jsonChat } as unknown as ZaiClient);
  const result = await svc.interpretStatistics('差異分析', 'abc@example.test', { groups: [{ label: '手機 0912345678' }] });
  await svc.analyzeTextSentiment('請輸入姓名', ['林測試']);
  expect(jsonChat).toHaveBeenCalledTimes(1);
  expect(JSON.stringify([result, jsonChat.mock.calls])).not.toMatch(/abc@example|0912|林測試/);
});

it('does not cache or charge for unusable interpretations, including objects without text', async () => {
  const jsonChat = vi.fn().mockResolvedValueOnce({ interpretation: {} })
    .mockResolvedValueOnce({ interpretation: [' '] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ interpretation: ['首句。', ' 次句。 '], caveats: ['樣本較少。', {}] });
  const service = new AiInsightsService({ jsonChat } as never);
  const run = () => service.interpretStatistics('差異性分析', '問卷', { p: 0.2 });
  expect(await run()).toMatchObject({ unavailable: true });
  expect(await run()).toMatchObject({
    requestedModel: 'glm-4.7-flash', model: 'glm-4.5-flash',
    interpretation: '首句。 次句。', caveats: ['樣本較少。'],
  });
  expect(jsonChat.mock.calls.map(([, , o]) => [o.model, o.cache])).toEqual([
    ['glm-4.7-flash', false], ['glm-4.5-flash', false],
    ['glm-4.7-flash', false], ['glm-4.5-flash', false],
  ]);
});

it('does not describe a group difference test as correlation', async () => {
  const jsonChat = vi.fn().mockResolvedValue({
    interpretation: '組間差異未達顯著。', caveats: ['每組僅兩份。', '這是相關性分析，不能說明因果。'],
  });
  const r = await new AiInsightsService({ jsonChat } as never).interpretStatistics('差異性分析', '滿意度', { p: 0.29 });
  expect(r.caveats).toEqual(['每組僅兩份。']);
});

it('switches reports and statistics to the free backup, preserving masked input and server results', async () => {
  clearInsightsCache();
  const busy = () => new ZaiError('http_4xx', 'limited', 1, 429, '1305');
  const chat = vi.fn().mockRejectedValueOnce(busy()).mockResolvedValueOnce('{"summary":"摘要"}');
  const jsonChat = vi.fn().mockRejectedValueOnce(busy()).mockResolvedValueOnce({ interpretation: '差異不顯著', caveats: ['樣本不多'] });
  const report = await new AiInsightsService({ chat } as never).analyze(stats);
  const numbers = { label: '測試 abc@example.test', n: 4, p: 0.5 };
  const info = await new AiInsightsService({ jsonChat } as never).interpretStatistics('差異', '測試', numbers);
  for (const result of [report, info]) {
    expect(result).toMatchObject({ requestedModel: 'glm-4.7-flash', model: 'glm-4.5-flash' });
  }
  expect(jsonChat.mock.calls[0][1]).toEqual(jsonChat.mock.calls[1][1]);
  expect(jsonChat.mock.calls[1][1]).not.toContain('@example.test');
  expect(jsonChat.mock.calls[1][1]).toContain('0.5');
  expect(report.fallbackReason).toBeUndefined();
  clearInsightsCache();
});

it('does not bill an inconclusive interpretation and appends sample limits independently of the model', async () => {
  const jsonChat = vi.fn().mockResolvedValue({ interpretation: '觀測樣本有差異。' });
  const service = new AiInsightsService({ jsonChat } as never);
  for (const result of [{n:2}, {n:80,pearsonR:null}, {test:null}, {completeResponseCount:1}]) {
    expect((await service.interpretStatistics('信度','範例',result)).unavailable).toBe(true);
  }
  expect(jsonChat).not.toHaveBeenCalled();
  const summary = await service.interpretStatistics('組間差異','範例',{groups:[{n:3},{n:2}]});
  expect(summary.caveats[0]).toContain('30');
  const {svc} = makeService(async () => JSON.stringify({summary:'本次觀測值'}));
  expect((await svc.analyze(stats)).concerns[0]).toContain('30');
});

it('拒絕跨題挪用比例及錯誤平均數、題號和總數',async()=>{
  const {svc}=makeService(async()=>JSON.stringify({summary:'有效結果。共 80 份。',keyFindings:[
    'Q1 全家 33%。','Q2 全家 33%。','Q2 平均 4.30。','Q2 平均 4.20。','Q98 有效結果。'
  ]}));
  const report=await svc.analyze({...stats,title:'檢查統計數字'});
  expect(report.summary).toBe('有效結果。');
  expect(report.keyFindings).toEqual(['Q1 全家 33%。','Q2 平均 4.20。']);
});
it.each(['達顯著。','p = .01。','共 200 人。'])('不採用與後端統計不符的解讀 %s',async interpretation=>{
  const jsonChat=vi.fn().mockResolvedValueOnce({interpretation}).mockResolvedValue({interpretation:'差異未達顯著，p = 0.29。'});
  const result=await new AiInsightsService({jsonChat} as never).interpretStatistics('差異','問卷',{n:40,test:{p:0.29}});
  expect(result.interpretation).toBe('差異未達顯著，p = 0.29。');
  expect(jsonChat).toHaveBeenCalledTimes(2);
});

it('keeps paired significance out of correlation prompts and rejects causal claims', async () => {
  const jsonChat = vi.fn().mockResolvedValueOnce({interpretation:'兩者顯著相關。'})
    .mockResolvedValue({interpretation:'兩者呈正相關。', caveats:['A 導致 B。']});
  const result = await new AiInsightsService({jsonChat} as never).interpretStatistics('相關性','測試',
    {n:40, pearsonR:.7, spearmanR:.6, paired:{p:.001}, questionA:{id:'private-id'}});
  expect(jsonChat.mock.calls[0][1]).not.toMatch(/paired|private-id|0\.001/);
  expect(result.interpretation).toBe('兩者呈正相關。');
  expect(result.caveats.join('')).not.toContain('導致');
  expect(result.caveats.join('')).toContain('因果');
});

it('ties full-width observations to the selected denominator and drops unverified units', async () => {
  const {svc} = makeService(async () => JSON.stringify({summary:'本次共１２份。多出 90 點。', keyFindings:[
    'Q2 共 12 份。','Q2 共 8 份。','流失率達 ８０％。','滿意度增加 3 倍。','共九人。','樣本 12 份，品質分 99。',
  ]}));
  const result = await svc.analyze({...stats,title:'分母查核',questionStats:[stats.questionStats[0],{...stats.questionStats[1],totalAnswers:8}]});
  expect(result.summary).toBe('本次共12份。');
  expect(result.keyFindings).toEqual(['Q2 共 8 份。']);
});

it('does not exchange adjusted R squared and raw R squared', async () => {
  const jsonChat=vi.fn().mockResolvedValueOnce({interpretation:'R² = 0.60。'})
    .mockResolvedValue({interpretation:'R² = 0.72。'});
  const result = await new AiInsightsService({jsonChat} as never).interpretStatistics('迴歸','合成',
    {n:45, predictors:[{vif:6}], rSquared:.72, adjustedRSquared:.6});
  expect(result.interpretation).toContain('0.72');
  expect(result.caveats.join('')).toContain('VIF');
});
