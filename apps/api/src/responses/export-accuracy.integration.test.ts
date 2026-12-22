/**
 * QUA-45: Creator can export data accurately
 *
 * Verifies that ExportService produces output that faithfully reflects the
 * underlying survey_responses + response_answers records.
 *
 * Covered assertions:
 *  - generateResponsesExcel: every submitted response row appears in Sheet 1,
 *    answer values are correctly pivoted, quality_score column matches DB.
 *  - streamResponsesCsv: CSV row count matches DB count, header is correct.
 *  - cleanOnly filter: rows below minQualityScore are excluded.
 *  - PII redaction: open-text columns do not leak raw email-like strings.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { drizzle } from 'drizzle-orm/pglite';
import { PGlite } from '@electric-sql/pglite';
import { PassThrough, Writable } from 'node:stream';
import * as schema from '../db/schema';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { ResponsesService } from './responses.service';
import { ExportService, reportQuestionLabel } from './export.service';

/**
 * A Writable that simulates a slow client: each chunk write completes
 * asynchronously via setImmediate, so the writable buffer fills up and
 * write() returns false, triggering real drain events.
 */
class SlowWritable extends Writable {
  readonly chunks: Buffer[] = [];
  drainCount = 0;
  constructor(highWaterMark = 1) {
    super({ highWaterMark });
    this.on('drain', () => { this.drainCount++; });
  }
  override _write(chunk: Buffer, _enc: BufferEncoding, cb: () => void): void {
    this.chunks.push(chunk);
    setImmediate(cb);
  }
  get result(): Buffer { return Buffer.concat(this.chunks); }
}

const SURVEYOR_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const RESPONDENT_1 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb01';
const RESPONDENT_2 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb02';
const SURVEY_ID = 'cccccccc-cccc-cccc-cccc-cccccccccc00';
const Q_TEXT = 'dddddddd-dddd-dddd-dddd-dddddddddd01';
const Q_CHOICE = 'dddddddd-dddd-dddd-dddd-dddddddddd02';
const Q_OPTIONAL_TEXT = 'dddddddd-dddd-dddd-dddd-dddddddddd03';
const Q_YES_NO = 'dddddddd-dddd-dddd-dddd-dddddddddd04';
const Q_MULTI = 'dddddddd-dddd-dddd-dddd-dddddddddd05';
const OPT_YES = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01';
const OPT_NO = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee02';
const OPT_MULTI_A = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee03';
const OPT_MULTI_B = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee04';
const RESP_1 = 'ffffffff-ffff-ffff-ffff-fffffffffff1';
const RESP_2 = 'ffffffff-ffff-ffff-ffff-fffffffffff2';

it.each<[string, Record<string, unknown>, string]>([
  ['single_choice', {}, '單選'],
  ['multiple_choice', {}, '多選'],
  ['multiple_choice', { variant: 'ranking' }, '排序（第一名）'],
  ['single_choice', { variant: 'image_choice' }, '圖片選擇'],
  ['rating', { variant: 'nps' }, 'NPS'],
  ['rating', { variant: 'slider' }, '滑桿'],
  ['single_choice', { renderAs: 'dropdown' }, '下拉選單'],
  ['single_choice', { variant: 'yes_no' }, '是／否'],
  ['text', { inputType: 'short' }, '簡答'],
  ['text', {}, '長答'],
  ['text', { encrypted: true, inputType: 'short' }, '個資加密題'],
  ['text', { inputType: 'numeric' }, '數字'],
  ['text', { inputType: 'date' }, '日期'],
  ['text', { inputType: 'time' }, '時間'],
  ['rating', {}, '評分'],
  ['matrix', {}, '單選矩陣'],
  ['matrix', { matrix: { multiple: true } }, '複選矩陣'],
])('reports the editor question type for %s %j', (type, config, expected) => {
  expect(reportQuestionLabel(type, config)).toBe(expected);
});

describe('ExportService accuracy (QUA-45 AC3)', () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let service: ExportService;

  beforeAll(async () => {
    client = new PGlite();
    await client.exec(FULL_SCHEMA_DDL);

    await client.exec(`
      INSERT INTO users (id, email, role, display_name) VALUES
        ('${SURVEYOR_ID}', 'surveyor@export.test', 'surveyor', 'Surveyor'),
        ('${RESPONDENT_1}', 'r1@export.test', 'respondent', 'R1'),
        ('${RESPONDENT_2}', 'r2@export.test', 'respondent', 'R2');

      INSERT INTO surveys (id, surveyor_id, title, status, reward_points, target_count, published_at)
      VALUES ('${SURVEY_ID}', '${SURVEYOR_ID}', 'Export Test Survey', 'published', 50, 10, NOW());

      INSERT INTO survey_questions (id, survey_id, type, title, sort_order, config)
      VALUES
        ('${Q_TEXT}',   '${SURVEY_ID}', 'text',          '開放題', 0, NULL),
        ('${Q_CHOICE}', '${SURVEY_ID}', 'single_choice', '選擇題', 1, NULL),
        ('${Q_OPTIONAL_TEXT}', '${SURVEY_ID}', 'text', '空白選填題', 2, NULL),
        ('${Q_YES_NO}', '${SURVEY_ID}', 'single_choice', '是否推薦', 3, '{"variant":"yes_no"}'),
        ('${Q_MULTI}', '${SURVEY_ID}', 'multiple_choice', '喜歡的功能', 4, NULL);

      INSERT INTO question_options (id, question_id, label, sort_order)
      VALUES
        ('${OPT_YES}', '${Q_CHOICE}', 'Yes', 0),
        ('${OPT_NO}',  '${Q_CHOICE}', 'No',  1),
        ('${OPT_MULTI_A}', '${Q_MULTI}', '報表', 0),
        ('${OPT_MULTI_B}', '${Q_MULTI}', '匯出', 1);

      -- Respondent 1: quality_score=85 (passed), answered "Hello world" + Yes
      INSERT INTO survey_responses (id, survey_id, respondent_id, status, submitted_at, quality_score, fill_duration_seconds)
      VALUES ('${RESP_1}', '${SURVEY_ID}', '${RESPONDENT_1}', 'rewarded', NOW(), 85, 45);

      INSERT INTO response_answers (response_id, question_id, survey_id, text_answer)
      VALUES ('${RESP_1}', '${Q_TEXT}', '${SURVEY_ID}', 'Hello world sample@example.test 0912-345-678');

      INSERT INTO response_answers (response_id, question_id, survey_id, selected_option_ids)
      VALUES ('${RESP_1}', '${Q_CHOICE}', '${SURVEY_ID}', '["${OPT_YES}"]');

      -- Respondent 2: quality_score=40 (rejected), answered "Bad" + No
      INSERT INTO survey_responses (id, survey_id, respondent_id, status, submitted_at, quality_score, fill_duration_seconds)
      VALUES ('${RESP_2}', '${SURVEY_ID}', '${RESPONDENT_2}', 'submitted', NOW(), 40, 8);

      INSERT INTO response_answers (response_id, question_id, survey_id, text_answer)
      VALUES ('${RESP_2}', '${Q_TEXT}', '${SURVEY_ID}', 'Bad');

      INSERT INTO response_answers (response_id, question_id, survey_id, selected_option_ids)
      VALUES ('${RESP_2}', '${Q_CHOICE}', '${SURVEY_ID}', '["${OPT_NO}"]');

      INSERT INTO response_answers (response_id, question_id, survey_id)
      VALUES
        ('${RESP_1}', '${Q_OPTIONAL_TEXT}', '${SURVEY_ID}'),
        ('${RESP_2}', '${Q_OPTIONAL_TEXT}', '${SURVEY_ID}');

      INSERT INTO response_answers (response_id, question_id, survey_id, selected_option_ids)
      VALUES
        ('${RESP_1}', '${Q_YES_NO}', '${SURVEY_ID}', '["yes"]'),
        ('${RESP_2}', '${Q_YES_NO}', '${SURVEY_ID}', '["no"]');

      INSERT INTO response_answers (response_id, question_id, survey_id, selected_option_ids)
      VALUES
        ('${RESP_1}', '${Q_MULTI}', '${SURVEY_ID}', '["${OPT_MULTI_A}", "${OPT_MULTI_B}"]'),
        ('${RESP_2}', '${Q_MULTI}', '${SURVEY_ID}', '["${OPT_MULTI_B}"]');
    `);

    db = drizzle(client, { schema });
    service = new ExportService(db as never);
  });

  afterAll(async () => {
    await client?.close();
  });

  // ── AC3.1: Excel export contains all submitted responses ──────────────────

  it.each(['xlsx', 'ods', 'stream-xlsx', 'stream-csv'] as const)(
    'preserves choice labels and masked other comments in %s', async format => {
      const setComment = (value: string | null) => client.query(
        'UPDATE response_answers SET text_answer=$1 WHERE response_id=$2 AND question_id IN ($3,$4)',
        [value, RESP_1, Q_CHOICE, Q_MULTI],
      );
      try {
        await setComment('補充 sample@example.test');
        const out = new SlowWritable(1);
        let buf: Buffer;
        if (format === 'xlsx') buf = await service.generateResponsesExcel(SURVEY_ID, SURVEYOR_ID);
        else if (format === 'ods') buf = await service.generateResponsesOds(SURVEY_ID, SURVEYOR_ID);
        else {
          if (format === 'stream-xlsx') await service.streamResponsesXlsx(SURVEY_ID, SURVEYOR_ID, out);
          else await service.streamResponsesCsv(SURVEY_ID, SURVEYOR_ID, out);
          buf = out.result;
        }
        const XLSX = require('xlsx');
        const data = format === 'stream-csv' ? buf.toString('utf8') : JSON.stringify(
          XLSX.utils.sheet_to_json(XLSX.read(buf, { type: 'buffer' }).Sheets.Responses, { header: 1 }),
        );
        expect(data).not.toContain('sample@example.test');
        expect(data).toContain('Yes（補充：補充 [已遮蔽]）');
        expect(data).toContain((format.startsWith('stream') ? '報表 | 匯出' : '報表; 匯出') + '（補充：補充 [已遮蔽]）');
      } finally {
        await setComment(null);
      }
    },
  );

  it.each(['xlsx', 'ods', 'stat'] as const)('redacts contact details in %s answer cells', async (format) => {
    const generate = {
      xlsx: service.generateResponsesExcel,
      ods: service.generateResponsesOds,
      stat: service.generateStatSoftwareExcel,
    }[format];
    const buf = await generate.call(service, SURVEY_ID, SURVEYOR_ID);
    const XLSX = require('xlsx');
    const workbook = XLSX.read(buf, { type: 'buffer' });
    const sheet = workbook.Sheets[format === 'stat' ? 'Data' : 'Responses'];
    const cells = XLSX.utils.sheet_to_json(sheet, { header: 1 }).flat();
    expect(cells).toContain('Hello world [已遮蔽] [已遮蔽]');
    expect(JSON.stringify(cells)).not.toMatch(/sample@example|0912-345-678/);
  });

  async function readExportRows(format: string): Promise<unknown[][]> {
    let buf: Buffer;
    if (format === 'xlsx') buf = await service.generateResponsesExcel(SURVEY_ID, SURVEYOR_ID);
    else if (format === 'ods') buf = await service.generateResponsesOds(SURVEY_ID, SURVEYOR_ID);
    else if (format === 'stat') buf = await service.generateStatSoftwareExcel(SURVEY_ID, SURVEYOR_ID);
    else {
      const out = new SlowWritable();
      if (format === 'stream-xlsx') await service.streamResponsesXlsx(SURVEY_ID, SURVEYOR_ID, out);
      else await service.streamResponsesCsv(SURVEY_ID, SURVEYOR_ID, out);
      buf = out.result;
    }
    const XLSX = require('xlsx');
    const book = XLSX.read(buf, { type: 'buffer', raw: true });
    return XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, defval: '' });
  }

  it.each(['xlsx', 'ods', 'stat', 'stream-xlsx', 'stream-csv'])('keeps blank private answers missing in %s', async format => {
    await client.exec('BEGIN');
    try {
      await client.query('UPDATE survey_questions SET title=$1 WHERE id=$2', ['請輸入姓名', Q_TEXT]);
      await client.query('UPDATE survey_questions SET config=$1 WHERE id=$2', [JSON.stringify({ encrypted: true }), Q_OPTIONAL_TEXT]);
      await client.query('UPDATE response_answers SET text_answer=$1 WHERE question_id=$2 AND response_id=$3',
        ['   ', Q_TEXT, RESP_2]);
      await client.query('UPDATE response_answers SET text_answer=$1 WHERE question_id=$2 AND response_id=$3',
        ['synthetic-private', Q_OPTIONAL_TEXT, RESP_1]);
      const rows = await readExportRows(format);
      const first = format.startsWith('stream') ? 4 : 5;
      const values = (id: string) => rows.find(row => row[0] === id)?.slice(first, first + 3);
      expect(values(RESP_1)).toEqual(['[已遮蔽]', expect.anything(), expect.stringContaining('已加密')]);
      expect(values(RESP_2)).toEqual(['', expect.anything(), '']);
    } finally {
      await client.exec('ROLLBACK');
    }
  });

  it.each(['json', 'csv', 'xlsx', 'ods', 'stat', 'stream-xlsx', 'stream-csv'])(
    'omits answers tagged with a different survey from %s exports', async format => {
      await client.exec('BEGIN');
      try {
        // Simulate inconsistent imported data: the response and question belong here, the answer does not.
        const [other] = await db.insert(schema.surveys).values({
          title: 'Other survey', surveyorId: SURVEYOR_ID, status: 'published', rewardPoints: 0, targetCount: 10,
        }).returning();
        await client.query('UPDATE response_answers SET survey_id=$1, text_answer=$2 WHERE response_id=$3 AND question_id=$4',
          [other.id, 'unrelated-answer', RESP_1, Q_TEXT]);
        let data: string;
        if (format === 'json' || format === 'csv') {
          const stub = {} as never;
          const reader = new ResponsesService(db as never, stub, stub, stub, stub, stub, stub, stub, stub);
          data = format === 'json'
            ? JSON.stringify(await reader.exportSurveyResponsesJson(SURVEY_ID, SURVEYOR_ID))
            : await reader.exportSurveyResponsesCsv(SURVEY_ID, SURVEYOR_ID);
        } else {
          data = JSON.stringify(await readExportRows(format));
        }
        expect(data).toContain(RESP_1);
        expect(data).toContain('Bad'); // The second respondent's answer is valid.
        expect(data).not.toContain('unrelated-answer');
      } finally {
        await client.exec('ROLLBACK');
      }
    },
  );

  it('masks metadata and legacy private fields in every sheet, stream and summary', async () => {
    const XLSX = require('xlsx');
    await client.exec('BEGIN');
    try {
      await client.query('UPDATE surveys SET title=$1 WHERE id=$2', ['標題 contact@example.test', SURVEY_ID]);
      await client.query('UPDATE survey_questions SET title=$1, config=$2 WHERE id=$3',
        ['甲'.repeat(54) + ' boundary@example.test', JSON.stringify({ encrypted: true }), Q_TEXT]);
      await client.query('UPDATE question_options SET label=$1 WHERE id=$2', ['門市 0912-345-678', OPT_YES]);
      const check = (text: string) => {
        expect(text).not.toMatch(/@example|bound|0912-345-678|Hello world/);
        expect(text).toContain('[已遮蔽]');
      };
      for (const stream of [service.streamResponsesCsv, service.streamResponsesMarkdown]) {
        const out = new SlowWritable(1);
        await stream.call(service, SURVEY_ID, SURVEYOR_ID, out);
        check(out.result.toString('utf8'));
      }
      const out = new SlowWritable(1);
      await service.streamResponsesXlsx(SURVEY_ID, SURVEYOR_ID, out);
      for (const buffer of [out.result, await service.generateResponsesExcel(SURVEY_ID, SURVEYOR_ID),
        await service.generateResponsesOds(SURVEY_ID, SURVEYOR_ID), await service.generateStatSoftwareExcel(SURVEY_ID, SURVEYOR_ID)]) {
        const workbook = XLSX.read(buffer, { type: 'buffer' });
        const cells = JSON.stringify(workbook.SheetNames.map((name: string) =>
          XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1 })));
        check(cells);
        expect(cells).toContain('已加密');
      }
      // Classify private fields using the original title even when it includes a sample name.
      await client.query('UPDATE survey_questions SET title=$1, config=NULL WHERE id=$2', ['姓名：林測試', Q_TEXT]);
      const stat = XLSX.read(await service.generateStatSoftwareExcel(SURVEY_ID, SURVEYOR_ID), { type: 'buffer' });
      const exported = JSON.stringify(XLSX.utils.sheet_to_json(stat.Sheets[stat.SheetNames[0]], { header: 1 }));
      expect(exported).toContain('[已遮蔽]');
      expect(exported).not.toMatch(/Hello world|Bad|林測試/);
    } finally {
      await client.exec('ROLLBACK');
    }
  });

  it('Excel export includes all submitted/rewarded responses', async () => {
    const buf = await service.generateResponsesExcel(SURVEY_ID, SURVEYOR_ID);
    expect(buf).toBeInstanceOf(Buffer);
    expect(buf.byteLength).toBeGreaterThan(0);

    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buf);

    const sheet = workbook.getWorksheet('Responses');
    expect(sheet).toBeTruthy();

    // Header row + 2 data rows
    const rows: unknown[][] = [];
    sheet.eachRow((row: { values: unknown[] }, idx: number) => {
      if (idx > 1) rows.push(row.values as unknown[]);
    });
    expect(rows).toHaveLength(2);

    // Check Summary sheet totals
    const summary = workbook.getWorksheet('Summary');
    const totalRow = summary.getRow(2);
    expect(totalRow.getCell(2).value).toBe(2); // Total Responses
  });

  it('Excel export quality_score column matches DB value', async () => {
    const buf = await service.generateResponsesExcel(SURVEY_ID, SURVEYOR_ID);

    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buf);

    const sheet = workbook.getWorksheet('Responses');
    const scores: number[] = [];
    sheet.eachRow((row: { getCell: (n: number) => { value: unknown } }, idx: number) => {
      if (idx > 1) scores.push(Number(row.getCell(3).value)); // col 3 = Quality Score
    });
    scores.sort((a, b) => a - b);
    expect(scores).toEqual([40, 85]);
  });

  it('cleanOnly filter excludes low-quality responses', async () => {
    const buf = await service.generateResponsesExcel(SURVEY_ID, SURVEYOR_ID, {
      cleanOnly: true,
      minQualityScore: 70,
    });

    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buf);

    const sheet = workbook.getWorksheet('Responses');
    const rows: unknown[] = [];
    sheet.eachRow((_row: unknown, idx: number) => {
      if (idx > 1) rows.push(idx);
    });
    // Only respondent 1 (score=85) survives the ≥70 filter
    expect(rows).toHaveLength(1);
  });

  it('ODS export includes all submitted/rewarded responses', async () => {
    const buf = await (service as unknown as {
      generateResponsesOds: (
        surveyId: string,
        surveyorId: string,
        options?: { cleanOnly?: boolean; minQualityScore?: number },
      ) => Promise<Buffer>;
    }).generateResponsesOds(SURVEY_ID, SURVEYOR_ID);

    expect(buf).toBeInstanceOf(Buffer);
    expect(buf.byteLength).toBeGreaterThan(0);

    const XLSX = require('xlsx');
    const workbook = XLSX.read(buf, { type: 'buffer' });
    expect(workbook.SheetNames).toEqual(expect.arrayContaining(['Responses', 'Summary']));

    const responses = XLSX.utils.sheet_to_json(workbook.Sheets.Responses, {
      header: 1,
      raw: false,
    }) as unknown[][];
    expect(responses).toHaveLength(3); // header + 2 data rows

    const summary = XLSX.utils.sheet_to_json(workbook.Sheets.Summary, {
      header: 1,
      raw: false,
    }) as unknown[][];
    expect(summary[1]?.[1]).toBe('2');
  });

  // ── AC3.2: CSV streaming export ───────────────────────────────────────────

  it('CSV stream contains correct header and one row per response', async () => {
    const out = new PassThrough();
    const chunks: Buffer[] = [];
    out.on('data', (c: Buffer) => chunks.push(c));

    await service.streamResponsesCsv(SURVEY_ID, SURVEYOR_ID, out);

    const csv = Buffer.concat(chunks).toString('utf-8').replace(/^﻿/, '');
    const lines = csv.trim().split('\n');

    // Header + 2 data rows
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('response_id');
    expect(lines[0]).toContain('quality_score');
    // Both question columns present
    expect(lines[0]).toContain('開放題');
    expect(lines[0]).toContain('選擇題');
  });

  it('CSV cleanOnly excludes low-quality rows', async () => {
    const out = new PassThrough();
    const chunks: Buffer[] = [];
    out.on('data', (c: Buffer) => chunks.push(c));

    await service.streamResponsesCsv(SURVEY_ID, SURVEYOR_ID, out, {
      cleanOnly: true,
      minQualityScore: 70,
    });

    const csv = Buffer.concat(chunks).toString('utf-8').replace(/^﻿/, '');
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(2); // header + 1 clean row
  });

  it.each(['csv', 'xlsx', 'stream-xlsx', 'ods', 'stat'])(
    'clean %s export distinguishes a real zero from missing scores', async format => {
      await client.exec('BEGIN');
      try {
        await client.query('UPDATE survey_responses SET quality_score = 0 WHERE id = $1', [RESP_1]);
        await client.query('UPDATE survey_responses SET quality_score = NULL WHERE id = $1', [RESP_2]);
        const opts = { cleanOnly: true, minQualityScore: 0 };
        const args = [SURVEY_ID, SURVEYOR_ID] as const;
        const out = new SlowWritable(1);
        let buf: Buffer;
        if (format === 'xlsx') buf = await service.generateResponsesExcel(...args, opts);
        else if (format === 'ods') buf = await service.generateResponsesOds(...args, opts);
        else if (format === 'stat') buf = await service.generateStatSoftwareExcel(...args, opts);
        else {
          if (format === 'csv') await service.streamResponsesCsv(...args, out, opts);
          else await service.streamResponsesXlsx(...args, out, opts);
          buf = out.result;
        }
        const XLSX = require('xlsx');
        const rows = format === 'csv' ? buf.toString('utf8') : JSON.stringify(
          XLSX.utils.sheet_to_json(XLSX.read(buf, { type: 'buffer' }).Sheets[format === 'stat' ? 'Data' : 'Responses']),
        );
        expect(rows).toContain(RESP_1);
        expect(rows).not.toContain(RESP_2);
      } finally {
        await client.exec('ROLLBACK');
      }
    },
  );

  it('an invalid minimum must not silently include all streamed rows', async () => {
    const out = new SlowWritable(1);
    await service.streamResponsesCsv(SURVEY_ID, SURVEYOR_ID, out, { cleanOnly: true, minQualityScore: NaN });
    expect(out.result.toString('utf8')).not.toContain(RESP_2);
  });

  // ── AC3.3: Summary sheet totals are consistent ───────────────────────────

  it.each(['xlsx', 'ods'] as const)('excludes unaudited rows from %s average quality', async (format) => {
    const XLSX = require('xlsx');
    const readSummary = async () => {
      const buf = format === 'xlsx'
        ? await service.generateResponsesExcel(SURVEY_ID, SURVEYOR_ID)
        : await service.generateResponsesOds(SURVEY_ID, SURVEYOR_ID);
      const sheet = XLSX.read(buf, { type: 'buffer' }).Sheets.Summary;
      return Object.fromEntries(XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' }));
    };
    const setScore = (id: string, score: number | null) =>
      client.query('UPDATE survey_responses SET quality_score = $1 WHERE id = $2', [score, id]);
    try {
      await setScore(RESP_2, null);
      expect(await readSummary()).toMatchObject({ 'Avg Quality': 85, Unaudited: 1 });
      await setScore(RESP_1, null);
      expect(await readSummary()).toMatchObject({ 'Avg Quality': '', Unaudited: 2 });
      await setScore(RESP_1, 0);
      expect(await readSummary()).toMatchObject({ 'Avg Quality': 0, Unaudited: 1 });
    } finally {
      await setScore(RESP_1, 85);
      await setScore(RESP_2, 40);
    }
  });

  it('Summary sheet Passed/Suspicious/Rejected counts sum to total', async () => {
    const buf = await service.generateResponsesExcel(SURVEY_ID, SURVEYOR_ID);

    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const s = wb.getWorksheet('Summary');

    const total    = Number(s.getRow(2).getCell(2).value); // Total Responses
    const passed   = Number(s.getRow(4).getCell(2).value); // Passed (>=80)
    const gray     = Number(s.getRow(5).getCell(2).value); // Suspicious (50-79)
    const rejected = Number(s.getRow(6).getCell(2).value); // Rejected (<50)
    const unaudit  = Number(s.getRow(7).getCell(2).value); // Unaudited

    expect(passed + gray + rejected + unaudit).toBe(total);

    // Fixture: score=85 → passed, score=40 → rejected
    expect(passed).toBe(1);
    expect(rejected).toBe(1);
    expect(gray).toBe(0);
    expect(unaudit).toBe(0);
  });

  it('does not count blank optional answer rows in summary question totals', async () => {
    const stats = await (service as unknown as {
      computeStats: (surveyId: string) => Promise<{ questionStats: Array<{ questionId: string; responseCount: number }> }>;
    }).computeStats(SURVEY_ID);
    expect(stats.questionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({ questionId: Q_OPTIONAL_TEXT, responseCount: 0 }),
    ]));
  });

  it.each([
    { multiple: false, answered: { 服務: '好', 空間: '普通' }, blank: {} },
    { multiple: true, answered: { 服務: { 好: true, 普通: true } }, blank: { 空間: { 好: false } } },
  ])('counts only respondents with a selected matrix cell in the exported summary (multiple=$multiple)',
    async ({ multiple, answered, blank }) => {
      const matrix = { rows: ['服務', '空間'], columns: ['好', '普通'], multiple };
      await client.exec('BEGIN');
      try {
        await client.query(
          "UPDATE survey_questions SET type='matrix', is_required=false, config=$1 WHERE id=$2",
          [JSON.stringify({ matrix }), Q_OPTIONAL_TEXT],
        );
        for (const [responseId, value] of [[RESP_1, answered], [RESP_2, blank]] as const) {
          await client.query('UPDATE response_answers SET text_answer=$1 WHERE response_id=$2 AND question_id=$3',
            [JSON.stringify(value), responseId, Q_OPTIONAL_TEXT]);
        }
        const out = new SlowWritable();
        await service.streamResponsesMarkdown(SURVEY_ID, SURVEYOR_ID, out);
        const workbook = require('xlsx').read(await service.generateResponsesExcel(SURVEY_ID, SURVEYOR_ID));
        const rows = require('xlsx').utils.sheet_to_json(workbook.Sheets.Responses, { header: 1, defval: '' }) as string[][];
        expect(JSON.parse(rows.find(row => row[0] === RESP_1)![7])).toEqual(answered);
        expect(rows.find(row => row[0] === RESP_2)![7]).toBe('');
        const report = out.result.toString('utf8');
        expect(report).toContain('| 總填答 | 2 |');
        expect(report).toContain('### Q3（' + (multiple ? '複選矩陣' : '單選矩陣') + '）：空白選填題');
        expect(report).toContain('### Q4（是／否）：是否推薦');
        expect(report).toContain('類型：`matrix`　回應數：1');
      } finally {
        await client.exec('ROLLBACK');
      }
    });

  it('includes synthetic yes-no choices in summary question totals', async () => {
    const stats = await (service as unknown as {
      computeStats: (surveyId: string) => Promise<{
        questionStats: Array<{ questionId: string; responseCount: number; optionCounts: Array<{ id: string; label: string; count: number }> }>;
      }>;
    }).computeStats(SURVEY_ID);
    expect(stats.questionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        questionId: Q_YES_NO,
        responseCount: 2,
        optionCounts: [
          { id: 'yes', label: '是', count: 1 },
          { id: 'no', label: '否', count: 1 },
        ],
      }),
    ]));
  });

  // ── AC: Backpressure tests ────────────────────────────────────────────────

  it('streamResponsesCsv awaits drain and produces correct output under backpressure', async () => {
    // SlowWritable completes each _write asynchronously, causing write() to
    // return false and triggering drain events — real backpressure simulation.
    const out = new SlowWritable(1);

    await service.streamResponsesCsv(SURVEY_ID, SURVEYOR_ID, out);

    const csv = out.result.toString('utf-8').replace(/^﻿/, '');
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(3); // header + 2 data rows
    expect(lines[0]).toContain('response_id');
    // drain must have fired at least once with a 1-byte highWaterMark + slow writes
    expect(out.drainCount).toBeGreaterThan(0);
  });

  it.each([0, 8])('streamed CSV and XLSX distinguish rating %i from a missing rating', async rating => {
    await client.exec('BEGIN');
    try {
      await client.query('UPDATE survey_questions SET type=$1, config=$2 WHERE id=$3',
        ['rating', JSON.stringify({ scaleStart: 0, maxRating: 10 }), Q_OPTIONAL_TEXT]);
      await client.query('UPDATE response_answers SET rating_value=$1 WHERE response_id=$2 AND question_id=$3',
        [rating, RESP_1, Q_OPTIONAL_TEXT]);
      const out = new SlowWritable();
      await service.streamResponsesXlsx(SURVEY_ID, SURVEYOR_ID, out);
      const XLSX = require('xlsx');
      const sheet = XLSX.read(out.result, { type: 'buffer' }).Sheets.Responses;
      const rows: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      const col = rows[0].indexOf('Q3_空白選填題');
      expect(col).toBeGreaterThanOrEqual(0);
      expect(rows.find(row => row[0] === RESP_1)?.[col]).toBe(rating);
      expect(rows.find(row => row[0] === RESP_2)?.[col]).toBe('');

      const csv = new SlowWritable();
      await service.streamResponsesCsv(SURVEY_ID, SURVEYOR_ID, csv);
      const lines = csv.result.toString('utf8').trimEnd().split('\n');
      expect(lines[0]).toContain('Q1_開放題,Q2_選擇題,Q3_空白選填題,Q4_是否推薦,Q5_喜歡的功能');
      expect(lines.find(line => line.startsWith(RESP_1))).toContain(',Yes,' + rating + ',是,');
      expect(lines.find(line => line.startsWith(RESP_2))).toContain(',No,,否,');
    } finally {
      await client.exec('ROLLBACK');
    }
  });

  it('streamResponsesXlsx produces valid XLSX output under backpressure', async () => {
    const out = new SlowWritable(1);

    await service.streamResponsesXlsx(SURVEY_ID, SURVEYOR_ID, out);

    const buf = out.result;
    expect(buf.byteLength).toBeGreaterThan(0);

    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buf);
    const sheet = workbook.getWorksheet('Responses');
    expect(sheet).toBeTruthy();
    const rows: unknown[] = [];
    sheet.eachRow((_row: unknown, idx: number) => { if (idx > 1) rows.push(idx); });
    expect(rows).toHaveLength(2);

    // drain must have fired at least once given the 1-byte highWaterMark
    expect(out.drainCount).toBeGreaterThan(0);
  });

  it('streamResponsesXlsx cleanOnly filter still works under backpressure', async () => {
    const out = new SlowWritable(1);

    await service.streamResponsesXlsx(SURVEY_ID, SURVEYOR_ID, out, {
      cleanOnly: true,
      minQualityScore: 70,
    });

    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(out.result);
    const sheet = workbook.getWorksheet('Responses');
    const rows: unknown[] = [];
    sheet.eachRow((_row: unknown, idx: number) => { if (idx > 1) rows.push(idx); });
    // Only score=85 survives the >=70 filter
    expect(rows).toHaveLength(1);
  });

  it.each(['skipped', 'empty'])('JASP/SPSS keeps %s multiple choice missing and actual unchecked options zero', async mode => {
    await client.exec('BEGIN');
    try {
      await client.query(mode === 'skipped'
        ? 'DELETE FROM response_answers WHERE response_id=$1 AND question_id=$2'
        : "UPDATE response_answers SET selected_option_ids='[]' WHERE response_id=$1 AND question_id=$2",
        [RESP_1, Q_MULTI]);
      const buf = await service.generateStatSoftwareExcel(SURVEY_ID, SURVEYOR_ID);
      const XLSX = require('xlsx');
      const sheet = XLSX.read(buf, { type: 'buffer' }).Sheets.Data;
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      expect(rows).toEqual(expect.arrayContaining([
        expect.objectContaining({ response_id: RESP_1, q005_opt001: '', q005_opt002: '' }),
        expect.objectContaining({ response_id: RESP_2, q005_opt001: 0, q005_opt002: 1 }),
      ]));
    } finally {
      await client.exec('ROLLBACK');
    }
  });

  it('exports every rating label from zero through the configured maximum for JASP/SPSS', async () => {
    await client.exec('BEGIN');
    try {
      await client.query(
        'UPDATE survey_questions SET type = $1, config = $2 WHERE id = $3',
        ['rating', JSON.stringify({ scaleStart: 0, maxRating: 10 }), Q_OPTIONAL_TEXT],
      );
      const buf = await service.generateStatSoftwareExcel(SURVEY_ID, SURVEYOR_ID);
      const XLSX = require('xlsx');
      const sheet = XLSX.read(buf, { type: 'buffer' }).Sheets['Value Labels'];
      const rows: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1 });
      expect(rows.filter(row => row[0] === 'q003')).toEqual(
        Array.from({ length: 11 }, (_, value) => ['q003', value, String(value)]),
      );
    } finally {
      await client.exec('ROLLBACK');
    }
  });

  it('JASP/SPSS Excel uses numeric codes, value labels, and dummy columns for multiple choice', async () => {
    const buf = await service.generateStatSoftwareExcel(SURVEY_ID, SURVEYOR_ID);

    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buf);

    const data = workbook.getWorksheet('Data');
    const variables = workbook.getWorksheet('Variables');
    const labels = workbook.getWorksheet('Value Labels');
    expect(data).toBeTruthy();
    expect(variables).toBeTruthy();
    expect(labels).toBeTruthy();

    const headers = (data.getRow(1).values as unknown[]).slice(1);
    expect(headers).toEqual([
      'response_id',
      'submitted_at',
      'fill_duration_sec',
      'quality_score',
      'response_status',
      'q001',
      'q002',
      'q003',
      'q004',
      'q005_opt001',
      'q005_opt002',
    ]);

    const choiceValues: number[] = [];
    const yesNoValues: number[] = [];
    const multiSecondOptionValues: number[] = [];
    data.eachRow((row: { getCell: (n: number) => { value: unknown } }, idx: number) => {
      if (idx > 1) {
        choiceValues.push(Number(row.getCell(7).value));
        yesNoValues.push(Number(row.getCell(9).value));
        multiSecondOptionValues.push(Number(row.getCell(11).value));
      }
    });
    choiceValues.sort((a, b) => a - b);
    yesNoValues.sort((a, b) => a - b);
    expect(choiceValues).toEqual([1, 2]);
    expect(yesNoValues).toEqual([1, 2]);
    expect(multiSecondOptionValues).toEqual([1, 1]);

    const valueLabelRows: unknown[][] = [];
    labels.eachRow((row: { values: unknown[] }, idx: number) => {
      if (idx > 1) valueLabelRows.push(row.values.slice(1));
    });
    expect(valueLabelRows).toEqual(expect.arrayContaining([
      ['q002', 1, 'Yes'],
      ['q002', 2, 'No'],
      ['q004', 1, '是'],
      ['q004', 2, '否'],
      ['q005_opt001', 1, 'Selected'],
      ['response_status', 2, 'rewarded'],
    ]));
  });
});
