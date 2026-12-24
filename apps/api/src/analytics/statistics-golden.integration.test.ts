import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { AppDb } from '../db';
import * as schema from '../db/schema';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { ResponsesService } from '../responses/responses.service';
import { ExportService } from '../responses/export.service';
import { AnalyticsService } from './analytics.service';
import { questionSummary } from '../responses/question-summary';
import { multipleLinearRegression, welchTTest } from './stats-math';

// Fixed answers in display order. Expected results are literal reference values,
// independently calculated in docs/statistics-validation.md. Never snapshot live responses.
const owner = '11111111-1111-4111-8111-111111111111';
const survey = '22222222-2222-4222-8222-222222222222';
const matrix = { rows: ['環境', '服務'], columns: ['好', '普通'] };
const prompts: [
  string,
  'single_choice' | 'multiple_choice' | 'rating' | 'text' | 'matrix',
  Record<string, unknown>,
  string[]?,
][] = [
  ['地區', 'single_choice', {}, ['北', '南', '未選']],
  ['喜好', 'multiple_choice', {}, ['甲', '乙', '丙']],
  ['名次', 'multiple_choice', { variant: 'ranking' }, ['甲', '乙', '丙']],
  ['圖片', 'single_choice', { variant: 'image_choice' }, ['圖一', '圖二', '未選']],
  ['時段', 'single_choice', { renderAs: 'dropdown' }, ['早', '中', '晚']],
  ['回訪', 'single_choice', { variant: 'yes_no' }],
  ['簡答', 'text', { inputType: 'short' }],
  ['留言', 'text', {}],
  ['私密', 'text', { encrypted: true }],
  ['數量', 'text', { inputType: 'numeric' }],
  ['日期', 'text', { inputType: 'date' }],
  ['時間', 'text', { inputType: 'time' }],
  ['評分', 'rating', { maxRating: 5 }],
  ['推薦', 'rating', { variant: 'nps' }],
  ['滑桿', 'rating', { variant: 'slider', scaleStart: 0, maxRating: 60, step: 10 }],
  ['單選矩陣', 'matrix', { matrix }],
  ['複選矩陣', 'matrix', { matrix: { ...matrix, multiple: true } }],
];
// Choice indices are zero-based. Null = skipped / absent. Empty fields remain separate.
const rows = [
  [
    [0],
    [0, 1],
    [0, 1, 2],
    [0],
    [0],
    ['yes'],
    '好',
    '文字',
    'private-fixture',
    '0',
    '2026-05-01',
    '00:00',
    1,
    0,
    0,
    { 環境: '好', 服務: '普通' },
    { 環境: { 好: true, 普通: true }, 服務: { 好: true } },
  ],
  [
    [0],
    [0, 2],
    [1, 0, 2],
    [0],
    [0],
    ['yes'],
    ' ',
    null,
    ' ',
    '-2',
    null,
    null,
    2,
    6,
    10,
    { 環境: '普通' },
    { 環境: { 好: true }, 服務: { 普通: false } },
  ],
  [
    [0],
    [0, 1, 2],
    [0, 2, 1],
    [0],
    [0],
    ['yes'],
    null,
    null,
    null,
    '3.5',
    null,
    null,
    2,
    7,
    20,
    null,
    { 環境: { 好: false } },
  ],
  [[0], [], [2, 0, 1], [1], [1], ['no'], null, null, null, null, null, null, 3, 8, 30],
  [[1], [1], null, [1], [1], ['yes'], null, null, null, null, null, null, 3, 9, 40],
  [[1], null, null, [1], [1], ['no'], null, null, null, null, null, null, 4, 9, 50],
  [[1], null, null, [1], [2], ['no'], null, null, null, null, null, null, 4, 10, 60],
  [[1], null, null, null, [2], null, null, null, null, null, null, null, 5, 10, null],
];
const states = [
  'submitted',
  'rewarded',
  'submitted',
  'rewarded',
  'submitted',
  'rewarded',
  'submitted',
  'rewarded',
  'pending_review',
  'rejected',
  'in_progress',
] as const;
const expectedCounts = [8, 4, 4, 7, 8, 7, 1, 1, 1, 3, 1, 1, 8, 8, 7, 2, 2];
const expectedChoices = [
  [4, 4, 0],
  [3, 3, 2],
  [2, 1, 1],
  [3, 4, 0],
  [3, 3, 2],
  [4, 3],
];

describe('固定統計驗算 · 實際資料庫查詢、逐題結果與報表', () => {
  const pg = new PGlite();
  const db = drizzle(pg, { schema });
  const connection = db as unknown as AppDb;
  const analytics = new AnalyticsService(connection);
  const exports = new ExportService(connection);
  const stub = {} as never;
  const reader = new ResponsesService(connection, stub, stub, stub, stub, stub, stub, stub, stub);
  const ids: string[] = [];
  const question = (i: number) => ids[i - 1];
  beforeAll(async () => {
    await pg.exec(FULL_SCHEMA_DDL);
    await db
      .insert(schema.users)
      .values({ id: owner, email: 'creator@test.invalid', displayName: '作者', role: 'surveyor' });
    await db
      .insert(schema.surveys)
      .values({
        id: survey,
        surveyorId: owner,
        title: '統計核對',
        status: 'published',
        rewardPoints: 0,
        targetCount: 50,
      });
    const options: string[][] = [];
    for (const [index, [title, type, config, labels]] of prompts.entries()) {
      const [q] = await db
        .insert(schema.surveyQuestions)
        .values({ surveyId: survey, title, type, config, isRequired: false, sortOrder: index * 2 })
        .returning({ id: schema.surveyQuestions.id });
      ids.push(q.id);
      options.push(
        labels
          ? (
              await db
                .insert(schema.questionOptions)
                .values(labels.map((label, sortOrder) => ({ questionId: q.id, label, sortOrder })))
                .returning({ id: schema.questionOptions.id })
            ).map((o) => o.id)
          : [],
      );
    }
    for (const [i, status] of states.entries()) {
      const [user] = await db
        .insert(schema.users)
        .values({ email: 'case' + i + '@test.invalid', displayName: '測例' + i, role: 'respondent' })
        .returning({ id: schema.users.id });
      const [r] = await db
        .insert(schema.surveyResponses)
        .values({
          surveyId: survey,
          respondentId: user.id,
          status,
          qualityScore: [100, 90, 80, 70, 60, 50, 90, null, 60, 30, null][i],
        })
        .returning({ id: schema.surveyResponses.id });
      // Non-final statuses deliberately have real answers. Including any of them must break the assertions.
      for (const [j, value] of (rows[i] ?? rows[0]).entries()) {
        if (value == null) continue;
        const fields = Array.isArray(value)
          ? { selectedOptionIds: value.map((v) => (typeof v === 'number' ? options[j][v] : v)) }
          : typeof value === 'number'
            ? { ratingValue: value }
            : { textAnswer: typeof value === 'string' ? value : JSON.stringify(value) };
        await db
          .insert(schema.responseAnswers)
          .values({ responseId: r.id, surveyId: survey, questionId: ids[j], ...fields });
      }
    }
  }, 90000);
  afterAll(async () => pg.close());

  it('17 題的分母、複選、第一名、題序、品質與報表一致', async () => {
    const stats = await reader.getSurveyStats(survey, owner);
    const report = await exports['computeStats'](survey);
    expect(stats.totalResponses).toBe(8);
    expect(stats.qualityDistribution).toEqual({
      total: 10,
      passed: 4,
      suspicious: 4,
      rejected: 1,
      unaudited: 1,
      avgScore: 70,
    });
    expect(stats.questionStats.map((q) => q.questionId)).toEqual(ids);
    expect(stats.questionStats.map((q) => q.totalAnswers)).toEqual(expectedCounts);
    expect(report.total).toBe(8);
    expect(report.questionStats[13].npsScore).toBe(25);
    expect(stats.questionStats[13].npsScore).toBe(25);
    expect(report.questionStats[16].matrixRows).toEqual(stats.questionStats[16].matrixRows);
    expect(report.questionStats[16].blankCount).toBe(6);
    expect(report.questionStats[9].descriptive?.mean).toBe(0.5);
    expect(report.questionStats.map((q) => q.responseCount)).toEqual(expectedCounts);
    expect(report.questionStats.slice(0, 6).map((q) => q.optionCounts.map((o) => o.count))).toEqual(
      expectedChoices,
    );
    expectedChoices.forEach((values, i) =>
      expect(stats.questionStats[i]).toMatchObject({ optionCounts: values.map((count) => ({ count })) }),
    );
    expect(JSON.stringify([report, stats])).not.toContain('private-fixture');
    expect(stats.questionStats[9]).toMatchObject({
      typeLabel: '數字',
      descriptive: { min: -2, max: 3.5, median: 0, mean: 0.5 },
    });
    expect(stats.questionStats[12]).toMatchObject({
      descriptive: { modes: [2, 3, 4], stddev: expect.closeTo(1.22474487, 6) },
    });
    expect(stats.questionStats[14]).toMatchObject({
      averageRating: 30,
      ratingBuckets: [0, 10, 20, 30, 40, 50, 60].map((value) => ({ value, count: 1 })),
    });
    expect(stats.questionStats[15]).toMatchObject({
      multiple: false,
      matrixRows: [
        { answered: 2, cells: [{ count: 1 }, { count: 1 }] },
        { answered: 1, cells: [{ count: 0 }, { count: 1 }] },
      ],
    });
    expect(stats.questionStats[16]).toMatchObject({
      multiple: true,
      matrixRows: [
        { answered: 2, cells: [{ count: 2 }, { count: 1 }] },
        { answered: 1, cells: [{ count: 1 }, { count: 0 }] },
      ],
    });
  });

  it('描述統計與 NPS 包含 0 分，略過未答，分界為 6、7、8、9', async () => {
    const all = await analytics.getAllDescriptiveStats(survey, owner);
    expect(all[question(13)]).toMatchObject({ mean: 3, median: 3, stddev: 1.22, min: 1, max: 5, count: 8 });
    expect(all[question(14)]).toMatchObject({
      mean: 7.38,
      median: 8.5,
      stddev: 3.08,
      min: 0,
      max: 10,
      count: 8,
    });
    expect(all[question(15)]).toMatchObject({ mean: 30, median: 30, stddev: 20, min: 0, max: 60, count: 7 });
    for (const id of ids.slice(12, 15))
      expect(await analytics.getDescriptiveStats(survey, owner, id)).toEqual(all[id]);
    expect(await analytics.getNps(survey, owner, question(14))).toMatchObject({
      promoters: 4,
      passives: 2,
      detractors: 2,
      total: 8,
      nps: 25,
      normalizedToTenPointScale: false,
    });
  });

  it('研究 PDF 和可編輯投影片採原題序、正確 NPS 及統計區間，不包含私密回答', async () => {
    const pdf = await exports.generatePublication(survey,owner,'research');
    expect(pdf.subarray(0,4).toString()).toBe('%PDF');
    const text = spawnSync('pdftotext', ['-','-'], {input:pdf, encoding:'utf8'});
    if ((text.error as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') {
      expect(text.status).toBe(0);
      const normalized = text.stdout.replace(/\s+/gu, '');
      for (const value of ['95%CI','NPS25','Q14']) expect(normalized).toContain(value);
      expect(normalized).not.toContain('private-fixture');
    }
    const pptx = await exports.generatePublication(survey,owner,'slides');
    const {createRequire}=await import('node:module');
    const archive=await createRequire(require.resolve('pptxgenjs'))('jszip').loadAsync(pptx);
    const slides=Object.keys(archive.files).filter(name=>/^ppt\/slides\/slide\d+\.xml$/.test(name));
    expect(slides.length).toBeGreaterThan(10);
    const xml=(await Promise.all(slides.map(name=>archive.file(name).async('string')))).join('');
    for (const value of ['NPS 25','Q14','95% 信賴區間']) expect(xml).toContain(value);
    expect(xml).not.toContain('private-fixture');
    await expect(exports.generatePublication(survey,question(1),'slides')).rejects.toThrow();
  });
  it('Word 與 SPSS 原生檔保留題序、複選矩陣、缺值與遮蔽，拒絕跨帳號匯出',async()=>{
    const {createRequire}=await import('node:module');
    const file=await exports.generatePublication(survey,owner,'word');
    const archive=await createRequire(require.resolve('pptxgenjs'))('jszip').loadAsync(file);
    const xml=await archive.file('word/document.xml').async('string');
    for(const value of ['<w:tbl>', '95% CI', 'NPS 25', 'Q17','複選矩陣'])expect(xml).toContain(value);
    expect(xml).not.toMatch(/private-fixture|Q9 私密/);
    const sav=await exports.generateSpss(survey,owner);
    expect(sav.toString()).not.toContain('private-fixture');
    const {readSav}=await import('@irbisadm/statfmt');
    const data=readSav(sav).toObjects();
    expect(data).toHaveLength(8);
    for(const key of ['Q007','Q008','Q009','Q011','Q012'])expect(data[0]).not.toHaveProperty(key);
    expect(data).toContainEqual(expect.objectContaining({Q003_1:1,Q003_2:2,Q003_3:3,Q010:0,Q014:0,Q016R1:1,Q017R1C1:1,Q017R1C2:1,Q017R2C2:0}));
    expect(data.filter(row=>row.Q017R1C1===null)).toHaveLength(6);
    await expect(exports.generateSpss(survey,question(1))).rejects.toThrow();
    await expect(exports.generatePublication(survey,question(1),'word')).rejects.toThrow();
    await expect(analytics.power(survey,owner,30,0.5,0.8)).resolves.toMatchObject({minimum:64});
    await expect(analytics.power(survey,owner,NaN,0.5,0.8)).rejects.toThrow();
  });
  it('交叉表只用完整配對，零人類別不稀釋關聯強度', async () => {
    const cross = (a: number, b: number) => analytics.getCrossTab(survey, owner, question(a), question(b));
    expect(await cross(1, 6)).toMatchObject({
      matrix: [
        [3, 1],
        [1, 2],
        [0, 0],
      ],
      cramersV: 0.417,
    });
    expect(await cross(1, 4)).toMatchObject({
      matrix: [
        [3, 1, 0],
        [0, 3, 0],
        [0, 0, 0],
      ],
      cramersV: 0.75,
    });
    expect(await cross(4, 1)).toMatchObject({
      matrix: [
        [3, 0, 0],
        [1, 3, 0],
        [0, 0, 0],
      ],
      cramersV: 0.75,
    });
  });

  it('按答卷配對並排除缺值，驗證 r、R²、係數及信度', async () => {
    const corr = await analytics.getCorrelation(survey, owner, question(13), question(15));
    expect(corr).toMatchObject({ n: 7, pearsonR: 0.971 });
    // Q13 midranks [1,2.5,2.5,4.5,4.5,6.5,6.5] vs [1..7]
    expect(corr.spearmanR).toBeCloseTo(Math.sqrt(26.5 / 28), 4);
    expect(corr.paired).toBeNull(); // scales 1..5 and 0..60
    expect(corr.pearsonCI![0]).toBeLessThan(corr.pearsonR!);
    const reg = await analytics.getRegression(survey, owner, question(15), [question(13)]);
    expect(reg).toMatchObject({
      n: 7,
      intercept: -21.154,
      rSquared: 0.942,
      adjustedRSquared: 0.931,
      predictors: [{ coefficient: 18.846, standardizedBeta: 0.971 }],
    });
    expect(reg.predictors[0].adjustedP).toEqual(reg.predictors[0].p);
    expect(reg.predictors[0].p).toBeCloseTo(0.000277228674, 8);
    expect(await analytics.getScaleReliability(survey, owner, [question(13), question(14)])).toMatchObject({
      completeResponseCount: 8,
      cronbachAlpha: 0.926,
    });
  });

  it('分群的選取率只計有回答的人，是非題與排序第一名都有正確分母', async () => {
    const { segments, totalRespondents } = await analytics.getSegmentation(survey, owner, 2);
    expect(totalRespondents).toBe(8);
    expect(segments.reduce((sum, s) => sum + s.count, 0)).toBe(8);
    for (const [q, n] of [
      [6, 7],
      [3, 4],
      [2, 4],
    ]) {
      const profiles = segments.map((s) => s.choiceProfiles[question(q)]).filter(Boolean);
      expect(profiles.reduce((sum, p) => sum + p.answeredCount, 0)).toBe(n);
      if (q !== 2)
        for (const p of profiles)
          expect(p.topOptions.reduce((sum, x) => sum + x.pct, 0)).toBeLessThanOrEqual(1.001);
    }
  });

  it('兩組 Welch 與三組 ANOVA 的分組、統計量及尾機率', async () => {
    const t = await analytics.getGroupComparison(survey, owner, question(13), question(1));
    expect(t).toMatchObject({
      groups: [
        { n: 4, mean: 2 },
        { n: 4, mean: 4 },
      ],
      test: { type: 't', statistic: -3.464, df1: 6, effectSize: -2.449 },
    });
    expect(t.test?.p).toBeCloseTo(0.0133999647123, 8);
    const f = await analytics.getGroupComparison(survey, owner, question(13), question(5));
    expect(f).toMatchObject({ test: { type: 'anova', statistic: 13.864, df1: 2, df2: 5 } });
    expect(f.test?.p).toBeCloseTo(0.00912326882, 8);
  });

  it('uses only complete valid pairs and reverses the signed difference when swapping questions', async () => {
    await pg.exec('BEGIN');
    try {
      await pg.query('UPDATE survey_questions SET config=$1::jsonb WHERE id=$2',
        [JSON.stringify({variant:'nps'}), question(13)]);
      const forward = await analytics.getCorrelation(survey, owner, question(13), question(14));
      const reverse = await analytics.getCorrelation(survey, owner, question(14), question(13));
      // B - A = [-1,4,5,5,6,5,6,5], excluding review, rejected and in-progress.
      expect(forward.paired).toMatchObject({difference:4.375,df:7});
      expect(forward.paired!.t).toBeCloseTo(5.466081666, 7);
      expect(reverse.paired!.difference).toBe(-4.375);
      expect(reverse.paired!.p).toBeCloseTo(forward.paired!.p, 10);
      expect(reverse.paired!.ci[0]).toBeCloseTo(-forward.paired!.ci[1], 8);
    } finally {
      await pg.exec('ROLLBACK');
    }
  });

  it('分流與失效量尺分開計數，圖表、進階分析、PDF 使用同一分母', async () => {
    await pg.exec('BEGIN');
    try {
      await db.insert(schema.surveyLogicRules).values({
        surveyId: survey, triggerQuestionId: question(6), targetQuestionId: question(7),
        condition: 'eq', action: 'show', value: 'yes',
      });
      await pg.query('UPDATE response_answers SET rating_value=15 WHERE question_id=$1 AND rating_value=10', [question(15)]);
      const stats = await reader.getSurveyStats(survey, owner);
      const pdf = await exports['computeStats'](survey);
      for (const qs of [stats.questionStats, pdf.questionStats]) {
        expect(qs[6]).toMatchObject({ eligibleCount: 4, skippedCount: 4, blankCount: 3, invalidCount: 0 });
        expect(qs[14]).toMatchObject({ eligibleCount: 8, skippedCount: 0, blankCount: 1, invalidCount: 1 });
      }
      expect(stats.questionStats[14].totalAnswers).toBe(6);
      expect((await analytics.getAllDescriptiveStats(survey, owner))[question(15)].count).toBe(6);
      expect((await analytics.getCorrelation(survey, owner, question(13), question(15))).n).toBe(6);
      expect((await analytics.getRegression(survey, owner, question(15), [question(13)])).n).toBe(6);
      const bytes = await exports.generateStatsPdf(survey, owner);
      expect(bytes.subarray(0,4).toString()).toBe('%PDF');
      const text = spawnSync('pdftotext', ['-','-'], {input:bytes, encoding:'utf8'});
      if ((text.error as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') {
        expect(text.status).toBe(0);
        const normalized = text.stdout.replace(/\s+/gu, '');
        expect(normalized).toContain('跳題4');
        expect(normalized).toContain('NPS25');
        expect(normalized).toContain('Q17');
        expect(normalized).not.toContain('private-fixture');
      }
    } finally {
      await pg.exec('ROLLBACK');
    }
  });

  it.each([1, 14])('Q%i 答案問卷編號錯置時，各項分析只排除該題答案', async index => {
    await pg.exec('BEGIN');
    try {
      const [other] = await db.insert(schema.surveys).values({
        surveyorId: owner, title: '另一份問卷', status: 'published', rewardPoints: 0, targetCount: 10,
      }).returning();
      // 第一份答卷選北、願意回訪、推薦分數 0，只有指定題的問卷編號不符。
      const changed = await pg.query(
        'UPDATE response_answers SET survey_id=$1 WHERE question_id=$2 AND response_id IN ' +
          '(SELECT id FROM survey_responses WHERE survey_id=$3 AND quality_score=100) RETURNING id',
        [other.id, question(index), survey],
      );
      expect(changed.rows).toHaveLength(1);

      const regionCount = index === 1 ? 7 : 8;
      const ratingCount = index === 14 ? 7 : 8;
      const { segments, totalRespondents } = await analytics.getSegmentation(survey, owner, 2);
      expect(totalRespondents).toBe(8);
      expect.soft(segments.reduce((n, s) => n + (s.choiceProfiles[question(1)]?.answeredCount ?? 0), 0)).toBe(regionCount);
      expect.soft(segments.reduce((n, s) => n + s.avgRatings[question(14)].answeredCount, 0)).toBe(ratingCount);
      for (const [a, b] of [[1, 6], [6, 1]]) {
        const cross = await analytics.getCrossTab(survey, owner, question(a), question(b));
        expect.soft(cross.matrix[0][0]).toBe(index === 1 ? 2 : 3);
      }
      const groups = await analytics.getGroupComparison(survey, owner, question(14), question(1));
      expect.soft(groups.groups.map(g => g.n)).toEqual([3, 4]);
      const nps = await analytics.getNps(survey, owner, question(14));
      expect.soft(nps).toMatchObject({ total: ratingCount, detractors: index === 14 ? 1 : 2 });
      const scale = await analytics.getScaleReliability(survey, owner, [question(13), question(14)]);
      expect.soft(scale.completeResponseCount).toBe(ratingCount);
      const regression = await analytics.getRegression(survey, owner, question(14), [question(13)]);
      expect.soft(regression.n).toBe(ratingCount);
    } finally {
      await pg.exec('ROLLBACK');
    }
  });

  it('零樣本、空白、私密數字與不明選項都不製造有效數值', () => {
    const blank = { textAnswer: null, selectedOptionIds: null, ratingValue: null };
    expect(questionSummary({ type: 'rating', title: '無資料', config: null }, [blank], [])).toMatchObject({
      totalAnswers: 0,
      averageRating: null,
      descriptive: null,
    });
    const privateAnswer = questionSummary(
      { type: 'text', title: '私人', config: { inputType: 'numeric', encrypted: true } },
      [{ ...blank, textAnswer: '123456' }],
      [],
    );
    expect(privateAnswer.descriptive).toBeUndefined();
    expect(JSON.stringify(privateAnswer)).not.toContain('123456');
    const choices = questionSummary(
      { type: 'multiple_choice', title: '確認', config: {} },
      [
        { ...blank, selectedOptionIds: ['old'] },
        { ...blank, selectedOptionIds: ['a', 'a'] },
      ],
      [{ id: 'a', label: '甲', sortOrder: 0 }],
    );
    expect(choices).toMatchObject({ totalAnswers: 1, optionCounts: [{ count: 1 }] });
  });

  it('不能先將 p 值四捨五入才判定顯著，常數結果沒有可解釋的 R²', () => {
    const shifted = (d: number) => welchTTest([1, 2, 3], [1 + d, 2 + d, 3 + d])!.p;
    expect(shifted(2.267357030073623)).toBeCloseTo(0.049975, 9);
    expect(shifted(2.266559072133596)).toBeCloseTo(0.050025, 9);
    expect(multipleLinearRegression([[1], [2], [3], [4]], [5, 5, 5, 5])).toBeNull();
  });
});
