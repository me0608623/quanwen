/**
 * Phase 1 + 1.5 — 問卷模板匯入/匯出整合測試
 *
 * 設計藍圖:13-系統深度設計/問卷匯入匯出設計.md
 *
 * 覆蓋:
 *  1. exportAsJson:回傳結構符合 v1 schema,且剝掉個資/執行期欄位
 *  2. importFromJson:export → import round-trip,新問卷的題目/選項/audience 與原始一致
 *  3. importFromJson:跨環境 tagId 失效 → 丟棄並 push warning,不擋整份匯入
 *  4. parseV1:畸形輸入(缺欄位、題目超過 50)→ ok:false + issues 列表
 *  5. importFromJson:畸形 JSON → BadRequestException
 *  6. Excel:generate 樣板 → parser 解回來 → 含 5 個示範題型
 *  7. Excel parser:壞題型 → ExcelParseError(422 details 對應)
 */
import { PREVIEW } from './import-rights';
import { GoogleFormsImportService } from './google-forms.service';
import { SurveyCakeImportService } from './surveycake-import.service';
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { drizzle } from 'drizzle-orm/pglite';
import { PGlite } from '@electric-sql/pglite';
import { BadRequestException } from '@nestjs/common';
import { FULL_SCHEMA_DDL } from '../../test-helpers/pglite-ddl';

import * as schema from '../../db/schema';
import type { AppDb } from '../../db';
import { CreateSurveySchema } from '../dto/create-survey.dto';
import { SurveysService } from '../surveys.service';
import { SurveyExportService } from './survey-export.service';
import { SurveyImportService } from './survey-import.service';
import { ExcelTemplateService } from './excel-template.service';
import { ExcelImportService } from './excel-import.service';
import { CsvImportService } from './csv-import.service';
import { parseV1, V1_SCHEMA_TAG, type QuanWenSurveyV1 } from './quanwen-survey-v1.schema';

const USER1 = '11111111-1111-1111-1111-111111111111';
const USER2 = '22222222-2222-2222-2222-222222222222';

describe('Template IO (integration)', () => {
  let client: PGlite;
  let db: AppDb;
  let surveys: SurveysService;
  let exporter: SurveyExportService;
  let importer: SurveyImportService;
  let excelTpl: ExcelTemplateService;
  let excelImp: ExcelImportService;
  let csvImport: CsvImportService;

  beforeAll(async () => {
    client = new PGlite();
    await client.exec(FULL_SCHEMA_DDL);

    db = drizzle(client, { schema }) as unknown as AppDb;

    // 兩個 user(問卷主 + 第二人,用來驗證跨權限)
    await client.exec(`
      INSERT INTO users (id, email, role, display_name) VALUES
        ('${USER1}', 'u1@quanwen.test', 'surveyor', 'User One'),
        ('${USER2}', 'u2@quanwen.test', 'surveyor', 'User Two');
    `);

    // 真實 SurveysService — 其依賴(zai/aiAudit/wallet)在這個測試用空殼即可,
    // 因為 create() / findOneDetailed() 都不會觸發它們。
    surveys = new SurveysService(
      db,
      {} as never, // ZaiClient
      {} as never, // AiAuditService
      {} as never, // WalletService
      {} as never, // NotificationsService
    );
    exporter = new SurveyExportService(surveys);
    importer = new SurveyImportService(db, surveys);
    excelTpl = new ExcelTemplateService();
    csvImport = new CsvImportService(importer);
    excelImp = new ExcelImportService(importer);
  });

  beforeEach(async () => {
    await client.exec(
      'DELETE FROM question_options; DELETE FROM survey_questions; DELETE FROM surveys; DELETE FROM interest_tags;',
    );
  });

  it('短連結先預覽，略過附件且不傳預填值，確認後才存核對過的內容',async()=>{
    const data=[null,['說明',[[1,'顏色',null,2,[[null,[['紅'],['藍']],null,null,1]]],[2,'附件',null,13,[]]],null,null,null,null,null,null,'選色']];
    const fetcher=vi.fn()
      .mockResolvedValueOnce(new Response(null,{status:302,headers:{location:'https://docs.google.com/forms/d/e/abc/viewform?entry.123=private'}}))
      .mockResolvedValueOnce(new Response('var FB_PUBLIC_LOAD_DATA_ = '+JSON.stringify(data)+';',{headers:{'content-type':'text/html'}}));
    vi.stubGlobal('fetch',fetcher);
    try {
      const preview=await new GoogleFormsImportService(importer).importFromGoogleForms(PREVIEW,{url:'https://forms.gle/test?ref=private'});
      expect(fetcher.mock.calls.map(c=>c[0])).toEqual(['https://forms.gle/test','https://docs.google.com/forms/d/e/abc/viewform']);
      expect(preview).toMatchObject({status:'preview',questionsCount:1,template:{survey:{title:'選色'}}});
      expect(preview.warnings.join('')).toContain('附件');
      expect(await db.select().from(schema.surveys)).toHaveLength(0);
      const saved=await importer.importFromJson(USER1,preview.template);
      expect(saved.status).toBe('draft');
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(await db.select().from(schema.surveys)).toMatchObject([{surveyorId:USER1,status:'draft',title:'選色'}]);
      expect(await db.select().from(schema.questionOptions)).toMatchObject([{label:'紅'},{label:'藍'}]);
    } finally {vi.unstubAllGlobals();}
  });

  it('SurveyCake 公開連結轉成題目預覽，回覆檔案一律退回',async()=>{
    const cake=new SurveyCakeImportService(importer);
    const source={title:'旅遊',subjects:[{type:'CHOICEONE',text:'交通',required:1,options:[{text:'火車'},{text:'客運'}]}]};
    const fetcher=vi.fn().mockResolvedValueOnce(new Response('<html><script>var path="/s3/json/abcd.json";</script></html>'))
      .mockResolvedValueOnce(Response.json(source));
    vi.stubGlobal('fetch',fetcher);
    try{
      const r=await cake.importFromUrl(PREVIEW,'https://www.surveycake.com/s/abcd?ref=unused');
      expect(fetcher.mock.calls[0][0]).toBe('https://www.surveycake.com/s/abcd');
      expect(r.template?.survey.questions).toMatchObject([{title:'交通',type:'single_choice',isRequired:true}]);
      await expect(cake.importFromJson(PREVIEW,{...source,responses:[{}]})).rejects.toThrow('填答資料');
      await expect(importer.importFromJson(USER1,{...r.template,answers:[]})).rejects.toThrow('填答資料');
      expect(await db.select().from(schema.surveys)).toHaveLength(0);
      fetcher.mockResolvedValueOnce(new Response('<html>請登入</html>'));
      await expect(cake.importFromUrl(PREVIEW,'https://www.surveycake.com/s/locked')).rejects.toThrow('改用');
      expect(fetcher).toHaveBeenCalledTimes(3);
    }finally{vi.unstubAllGlobals();}
  });

  // ─── 1. exportAsJson 結構正確、剝掉執行期欄位 ─────────────────────────────

  it('1. exportAsJson: 回傳 v1 結構且不含 surveyorId/status/aiScore 等', async () => {
    const original = await surveys.create(USER1, {
      title: 'My Survey',
      description: 'desc',
      type: 'standard',
      category: 'consumer',
      isAnonymous: true,
      rewardPoints: 10,
      targetCount: 50,
      aiReviewEnabled: true,
      questions: [
        { type: 'single_choice', title: 'Q1', sortOrder: 0, isRequired: true, options: [{ label: 'A', sortOrder: 0 }, { label: 'B', sortOrder: 1 }] },
        { type: 'rating', title: 'Q2', sortOrder: 1, isRequired: false, config: { max: 5 } },
      ],
    });

    const json = await exporter.exportAsJson(original.id, USER1);

    expect(json.$schema).toBe(V1_SCHEMA_TAG);
    expect(json.platform.name).toBe('quanwen');
    expect(json.survey.title).toBe('My Survey');
    expect(json.survey.questions).toHaveLength(2);
    expect(json.survey.questions[0].type).toBe('single_choice');
    expect(json.survey.questions[0].options).toHaveLength(2);
    expect(json.survey.questions[1].type).toBe('rating');
    expect(json.survey.questions[1].config).toEqual({ max: 5 });

    // 不可攜欄位不應在 JSON 裡
    const flat = JSON.stringify(json);
    expect(flat).not.toMatch(/surveyorId/);
    expect(flat).not.toMatch(/aiScore/);
    expect(flat).not.toMatch(/completedCount/);
  });

  // ─── 2. Round-trip:export → import → 題目/選項一致 ───────────────────────

  it('2. round-trip: import 出來的新問卷與原本題目/選項一致', async () => {
    const original = await surveys.create(USER1, {
      title: 'RT Survey',
      type: 'standard',
      category: 'tech',
      isAnonymous: false,
      rewardPoints: 20,
      targetCount: 100,
      aiReviewEnabled: true,
      questions: [
        { type: 'multiple_choice', title: 'M1', sortOrder: 0, isRequired: true, options: [
          { label: 'X', sortOrder: 0 }, { label: 'Y', sortOrder: 1 }, { label: 'Z', sortOrder: 2 },
        ] },
        { type: 'text', title: 'T1', sortOrder: 1, isRequired: false, config: { multiline: true, maxLength: 500 } },
      ],
    });

    const exported = await exporter.exportAsJson(original.id, USER1);
    const result = await importer.importFromJson(USER2, exported);

    expect(result.id).toBeDefined();
    expect(result.id).not.toBe(original.id); // 新問卷 id
    expect(result.status).toBe('draft');     // 一律落 draft
    expect(result.questionsCount).toBe(2);
    expect(result.warnings).toEqual([]);

    const reloaded = await surveys.findOneDetailed(result.id, USER2);
    expect(reloaded.title).toBe('RT Survey');
    expect(reloaded.estimatedMinutes).toBeNull();
    expect(reloaded.category).toBe('tech');
    expect(reloaded.isAnonymous).toBe(false);
    expect(reloaded.rewardPoints).toBe(20);
    expect(reloaded.questions).toHaveLength(2);
    expect(reloaded.questions[0].type).toBe('multiple_choice');
    expect(reloaded.questions[0].options).toHaveLength(3);
    expect(reloaded.questions[1].type).toBe('text');
    expect(reloaded.questions[1].config).toEqual({ multiline: true, maxLength: 500 });
  });

  it.each([
    { estimatedMinutes: 1, externalUrl: undefined },
    { estimatedMinutes: 180, externalUrl: 'https://example.test/form' },
  ])('keeps estimatedMinutes=$estimatedMinutes in direct and v1 imports', async ({ estimatedMinutes, externalUrl }) => {
    const survey = {
      title: '填答時間', estimatedMinutes, externalUrl,
      questions: externalUrl ? [] : [{ type: 'text', title: '意見', sortOrder: 0 }],
    };
    const original = await surveys.create(USER1, CreateSurveySchema.parse(survey));
    const payload = JSON.parse(JSON.stringify(await exporter.exportAsJson(original.id, USER1)));
    expect.soft(payload.survey.estimatedMinutes).toBe(estimatedMinutes);
    for (const input of [survey, payload]) {
      const copy = await importer.importFromJson(USER2, input);
      const restored = await surveys.findOneDetailed(copy.id, USER2);
      expect.soft(restored.estimatedMinutes).toBe(estimatedMinutes);
      expect(restored.externalUrl).toBe(externalUrl ?? null);
    }
  });

  it.each([0, 1.5, 181])('rejects invalid estimatedMinutes=%s in both JSON formats', async estimatedMinutes => {
    const survey = { title: '填答時間', estimatedMinutes };
    const template = {
      $schema: V1_SCHEMA_TAG, platform: { name: 'qa', version: '1' },
      exportedAt: new Date().toISOString(), survey,
    };
    for (const input of [survey, template]) {
      await expect(importer.importFromJson(USER1, input)).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('preserves question images separately from choice images across a JSON round trip', async () => {
    const imageUrls = ['/uploads/west.png', '/uploads/east.png'];
    const original = await surveys.create(USER1, CreateSurveySchema.parse({
      title: '看圖選擇',
      questions: [
        {
          type: 'single_choice', title: '選擇入口', sortOrder: 0, imageUrl: '/uploads/map.png',
          options: [{ label: '西門', sortOrder: 0 }, { label: '東門', sortOrder: 1 }],
          config: { variant: 'image_choice', imageUrls },
        },
        { type: 'text', title: '說明', sortOrder: 1 },
      ],
    }));

    const payload = JSON.parse(JSON.stringify(await exporter.exportAsJson(original.id, USER1)));
    expect(payload.survey.questions[0].imageUrl).toBe('/uploads/map.png');
    expect(payload.survey.questions[1]).not.toHaveProperty('imageUrl');

    const copy = await importer.importFromJson(USER2, payload);
    const { questions } = await surveys.findOneDetailed(copy.id, USER2);
    expect(questions[0].imageUrl).toBe('/uploads/map.png');
    expect(questions[0].config).toMatchObject({ variant: 'image_choice', imageUrls });
    expect(questions[1].imageUrl).toBeNull();
  });

  it('round-trips all 24 display types in one survey and rejects broken cross-question rules', async () => {
    const images = ['/uploads/a.png', '/uploads/b.png'];
    const matrix = { rows: ['甲', '乙'], columns: ['好', '差'] };
    const kinds: [string, string, Record<string, unknown>?][] = [
      ['single_choice', 'single_choice'],
      ['multiple_choice', 'multiple_choice'],
      ['ranking', 'multiple_choice', { variant: 'ranking' }],
      ['image_choice', 'single_choice', { variant: 'image_choice', imageUrls: images }],
      ['dropdown', 'single_choice', { renderAs: 'dropdown' }],
      ['yes_no', 'single_choice', { variant: 'yes_no' }],
      ['short', 'text', { inputType: 'short' }],
      ['text', 'text'],
      ['encrypted', 'text', { encrypted: true }],
      ['numeric', 'text', { inputType: 'numeric', minValue: 0 }],
      ['date', 'text', { inputType: 'date' }],
      ['time', 'text', { inputType: 'time' }],
      ['rating', 'rating'],
      ['nps', 'rating', { variant: 'nps', scaleStart: 0, maxRating: 10 }],
      ['slider', 'rating', { variant: 'slider', scaleStart: 0, maxRating: 100, step: 5 }],
      ['matrix', 'matrix', { matrix }],
      ['matrix_multi', 'matrix', { matrix: { ...matrix, multiple: true } }],
      ['cascade', 'single_choice', { variant: 'cascade' }],
      ['carry', 'multiple_choice', { variant: 'carry', sourceIndex: 1 }],
      ['image_multi', 'multiple_choice', { variant: 'image_multi', imageUrls: images, minSelectedChoices: 2,
        skipLogic: [{ selectedOptionId: 'option-1', skipToQuestionIndex: 22 }] }],
      ['allocation', 'text', { variant: 'allocation', items: ['甲', '乙'], total: 100 }],
      ['price', 'text', { variant: 'price' }],
      ['attachment', 'text', { variant: 'attachment', omitFromDraft: true }],
      ['semantic', 'rating', { variant: 'semantic', scaleStart: 1, maxRating: 7, minLabel: '少', maxLabel: '多' }],
    ];
    const questions = kinds.map(([title, type, config = {}], sortOrder) => {
      const labels = title === 'cascade' ? ['北 > 甲', '南 > 乙'] : title === 'yes_no' ? ['是', '否'] : ['甲', '乙'];
      return { title, type, sortOrder, config, options: type.endsWith('_choice')
        ? labels.map((label, i) => ({ label, sortOrder: i })) : [] };
    });
    const source = await surveys.create(USER1, CreateSurveySchema.parse({ title: '題型全覽', questions }));
    const first = await exporter.exportAsJson(source.id, USER1);
    expect(first.survey.questions).toHaveLength(24);
    expect(first.survey.questions).toMatchObject(questions);
    const copied = await importer.importFromJson(USER2, JSON.parse(JSON.stringify(first)));
    const second = await exporter.exportAsJson(copied.id, USER2);
    expect(second.survey.questions).toStrictEqual(first.survey.questions);
    for (const [index, patch] of [[18, { sourceIndex: 20 }], [19, { skipLogic: [
      { selectedOptionId: 'missing', skipToEnd: true },
    ] }], [22, { omitFromDraft: false }]] as const) {
      const invalid = structuredClone(first);
      const field = invalid.survey.questions[index];
      field.config = { ...field.config, ...patch };
      expect(parseV1(invalid).ok).toBe(false);
      await expect(importer.importFromJson(USER2, invalid)).rejects.toThrow(BadRequestException);
    }
  });

  it.each(['single_choice', 'multiple_choice', 'image_choice', 'image_multi', 'ranking', 'dropdown', 'yes_no'])(
    'keeps %s skip conditions portable across JSON export and import',
    async kind => {
      const yesNo = kind === 'yes_no';
      const ranking = kind === 'ranking';
      const original = await surveys.create(USER1, CreateSurveySchema.parse({
        title: '跳題範本',
        questions: [
          {
            type: ranking || kind === 'multiple_choice' || kind === 'image_multi' ? 'multiple_choice' : 'single_choice',
            title: '場地', sortOrder: 0,
            options: [
              { id: 'keep', label: yesNo ? '是' : '西側', sortOrder: 0 },
              { id: 'skip', label: yesNo ? '否' : '東側', sortOrder: 1 },
            ],
            config: {
              ...((kind === 'image_choice' || kind === 'image_multi') && { variant: kind, imageUrls: ['/uploads/w.png', '/uploads/e.png'] }),
              ...(kind === 'dropdown' && { renderAs: 'dropdown' }),
              ...((yesNo || ranking) && { variant: kind }),
              skipLogic: [{ selectedOptionId: yesNo ? 'no' : 'skip', skipToQuestionIndex: 2 }],
            },
          },
          { type: 'text', title: '補充', sortOrder: 1 },
          { type: 'text', title: '結尾', sortOrder: 2 },
        ],
      }));
      const json = JSON.stringify(await exporter.exportAsJson(original.id, USER1));
      const copy = await importer.importFromJson(USER2, JSON.parse(json));
      const restored = await surveys.findOneDetailed(copy.id, USER2);
      for (const survey of [original, restored]) {
        const [source, middle, last] = survey.questions;
        const [keep, skip] = yesNo ? ['yes', 'no'] : source.options.map(o => o.id);
        const route = (selectedOptionIds: string[]) =>
          surveys.evaluateLogicRules(survey.id, { [source.id]: { selectedOptionIds } });
        const branch = await route(ranking ? [skip, keep] : [skip]);
        expect(branch.visibleQuestionIds.has(middle.id)).toBe(false);
        expect(branch.visibleQuestionIds.has(last.id)).toBe(true);
        expect((await route(ranking ? [keep, skip] : [keep])).visibleQuestionIds.has(middle.id)).toBe(true);
      }
      expect(json).not.toContain(original.questions[0].options[1].id);
      expect(restored.questions[0].options[1].id).not.toBe(original.questions[0].options[1].id);
      expect(CreateSurveySchema.safeParse(JSON.parse(json).survey).success).toBe(true);
    },
  );

  // ─── 3. 跨環境 tagId 失效 → 丟棄 + warning ────────────────────────────────

  it('3. import: requiredTagIds 找不到的 UUID 被丟棄並產生 warning', async () => {
    const validTagId = '11111111-1111-4111-8111-111111111111';
    await client.exec(`
      INSERT INTO interest_tags (id, name, category, sort_order)
      VALUES ('${validTagId}', 'tag-valid', 'tech', 0);
    `);
    const fakeTagId = '22222222-2222-4222-8222-222222222222';

    const json: QuanWenSurveyV1 = {
      $schema: V1_SCHEMA_TAG,
      exportedAt: new Date().toISOString(),
      platform: { name: 'quanwen', version: 'test' },
      survey: {
        title: 'tag test',
        type: 'standard',
        isAnonymous: true,
        rewardPoints: 0,
        targetCount: 10,
        aiReviewEnabled: true,
        audienceCriteria: { requiredTagIds: [validTagId, fakeTagId], tagMatchMode: 'any' },
        questions: [],
      },
    };

    const result = await importer.importFromJson(USER1, json);
    expect(result.warnings.some((w) => w.includes('tag'))).toBe(true);

    const reloaded = await surveys.findOneDetailed(result.id, USER1);
    const audience = reloaded.audienceCriteria as { requiredTagIds: string[] };
    expect(audience.requiredTagIds).toEqual([validTagId]); // 假 id 被剝掉
  });

  // ─── 4. parseV1 錯誤路徑 ─────────────────────────────────────────────────

  it('4. parseV1: 空物件 → ok:false + 列出缺失欄位', () => {
    const r = parseV1({});
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.issues.length).toBeGreaterThan(0);
      expect(r.issues.some((i) => i.path.includes('$schema') || i.path === '$schema')).toBe(true);
    }
  });

  it('4b. parseV1: $schema 錯誤值 → ok:false', () => {
    const r = parseV1({ $schema: 'unknown.schema.v9', exportedAt: '2026-01-01T00:00:00Z', platform: { name: 'x', version: '1' }, survey: { title: 'T', type: 'standard', isAnonymous: true, rewardPoints: 0, targetCount: 1, aiReviewEnabled: true, questions: [] } });
    expect(r.ok).toBe(false);
  });

  // ─── 5. importFromJson 餵壞 JSON → 422 ───────────────────────────────────

  it('5. importFromJson: 畸形 JSON 拋 BadRequestException', async () => {
    await expect(importer.importFromJson(USER1, { not: 'valid' })).rejects.toBeInstanceOf(BadRequestException);
  });

  // ─── 6. Excel round-trip:樣板生成 → 解析回來含 5 題型 ─────────────────────

  it('6. ExcelTemplate → parser: 解回來含 5 種題型(範例列)', async () => {
    const buf = await excelTpl.generate();
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.byteLength).toBeGreaterThan(0);

    const v1 = await excelImp.parseToV1(buf);
    expect(v1.$schema).toBe(V1_SCHEMA_TAG);
    expect(v1.survey.title).toBe('我的問卷標題');
    expect(v1.survey.type).toBe('standard');
    expect(v1.survey.category).toBe('consumer');

    const types = v1.survey.questions.map((q) => q.type).sort();
    expect(types).toEqual(['matrix', 'multiple_choice', 'rating', 'single_choice', 'text'].sort());
  });

  // ─── 7. Excel parser 錯誤路徑 ────────────────────────────────────────────

  it('7. Excel parser:壞題型欄位 → 422(EXCEL_PARSE_ERROR)', async () => {
    // 拿乾淨樣板 buffer,動到 Questions B2(type)灌入無效值,再解
    const ExcelJS = await import('exceljs');
    const wb = new ExcelJS.default.Workbook();
    const baseBuf = await excelTpl.generate();
    await wb.xlsx.load(baseBuf as unknown as ArrayBuffer);
    const qSheet = wb.getWorksheet('Questions')!;
    qSheet.getRow(2).getCell(2).value = 'date_picker'; // 不支援的題型
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    await expect(excelImp.importFromXlsx(USER1, buf)).rejects.toBeInstanceOf(BadRequestException);
  });

  // ─── 8. URL 協議防護：javascript: 必須被 Zod refine 擋掉 ──────────────────

  it('8a. parseV1: externalUrl=javascript:alert(1) → ok:false', () => {
    const base = {
      $schema: V1_SCHEMA_TAG,
      exportedAt: new Date().toISOString(),
      platform: { name: 'quanwen', version: 'test' },
      survey: {
        title: 'xss test',
        type: 'standard',
        isAnonymous: true,
        rewardPoints: 0,
        targetCount: 10,
        aiReviewEnabled: true,
        questions: [],
      },
    };

    const badProto = parseV1({ ...base, survey: { ...base.survey, externalUrl: 'javascript:alert(document.cookie)' } });
    expect(badProto.ok).toBe(false);

    const alsoData = parseV1({ ...base, survey: { ...base.survey, externalUrl: 'data:text/html,<script>alert(1)</script>' } });
    expect(alsoData.ok).toBe(false);
  });

  it('8b. parseV1: externalUrl with https:// passes Zod', () => {
    const base = {
      $schema: V1_SCHEMA_TAG,
      exportedAt: new Date().toISOString(),
      platform: { name: 'quanwen', version: 'test' },
      survey: {
        title: 'valid url test',
        type: 'standard',
        isAnonymous: true,
        rewardPoints: 0,
        targetCount: 10,
        aiReviewEnabled: true,
        questions: [],
        externalUrl: 'https://docs.google.com/forms/d/e/test/viewform',
      },
    };
    const r = parseV1(base);
    expect(r.ok).toBe(true);
  });

  it('rejects a 51st question for both direct and portable JSON imports', async () => {
    const survey = { title: '上限測試', questions: Array.from({ length: 51 }, (_, i) =>
      ({ type: 'text', title: '題目 ' + (i + 1), sortOrder: i })) };
    const template = { $schema: 'quanwen.survey.v1', platform: { name: 'qa', version: '1' },
      exportedAt: new Date().toISOString(), survey };
    expect(parseV1(template).ok).toBe(false);
    for (const payload of [survey, template]) {
      await expect(importer.importFromJson(USER1, payload)).rejects.toThrow(/50 題.*51 題/);
    }
  });

  it('9. CSV questions-only → importer 正常建立問卷', async () => {
    const csv = [
      'sortOrder,type,title,description,isRequired,config_json,option_1,option_2',
      '0,single_choice,最愛語言,,true,,TypeScript,Python',
      '1,text,想補充什麼？,,false,"{""multiline"":true}"',
    ].join('\n');

    const result = await csvImport.importFromCsv(USER1, Buffer.from(csv, 'utf-8'));
    expect(result.questionsCount).toBe(2);

    const created = await surveys.findOneDetailed(result.id, USER1);
    expect(created.title).toBe('(CSV 匯入) 未命名問卷');
    expect(created.questions[0].options).toEqual([
      expect.objectContaining({ label: 'TypeScript', sortOrder: 0 }),
      expect.objectContaining({ label: 'Python', sortOrder: 1 }),
    ]);
  });
});
