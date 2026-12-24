import { fieldName,metricLabels,parseVector } from '../../../../packages/shared-types/survey-fields';
import { AnalyticsService } from '../analytics/analytics.service';
import { spssData } from './spss';
import { businessDeck, researchPdf, researchWord } from './research-reports';
import { scaleBounds } from '../surveys/scale';
import { Injectable, Inject, Logger, NotFoundException, ForbiddenException } from '@nestjs/common';
import { eq, and, inArray, desc, gt } from 'drizzle-orm';
import type { Writable } from 'node:stream';
import { once } from 'node:events';
import * as path from 'node:path';
import { DB } from '../db';
import type { AppDb } from '../db';
import {
  surveys,
  surveyLogicRules,
  surveyQuestions,
  questionOptions,
  surveyResponses,
  responseAnswers,
} from '../db/schema';
import {
  questionHeaders,
  pivotCell,
  type PivotQuestion,
  type OptionLabelMap,
} from '../surveys/export/response-pivoter';
import { questionCoverage } from './question-coverage';
import { questionSummary } from './question-summary';
import { meetsQualityMinimum, qualityDistributionFor } from './quality-distribution';
import { redactPii } from '../surveys/analysis/anonymizer';
import { isBlankTextAnswer, privateField, redactExportAnswer } from './redact-export-answer';
import { toCsvLine } from '../surveys/export/csv-util';

const SYNTHETIC_YES_NO_OPTIONS = [
  { id: 'yes', label: '是' },
  { id: 'no', label: '否' },
];

const dynamicImport = new Function(
  'modulePath',
  'return import(modulePath)',
) as (modulePath: string) => Promise<unknown>;

// The answer's survey ID is stored independently. Match both IDs just as the dashboard does.
export async function loadExportAnswers(db: AppDb, surveyId: string, responseIds: string[]) {
  if (!responseIds.length) return [];
  return db.select().from(responseAnswers).where(and(
    eq(responseAnswers.surveyId, surveyId),
    inArray(responseAnswers.responseId, responseIds),
  ));
}

function summaryNotes(s: ReturnType<typeof questionSummary>): string[] {
  const notes: string[] = [];
  const g = s.npsGroups;
  if (g) notes.push(`推薦者 ${g.promoters} 人 · 被動者 ${g.passives} 人 · 貶損者 ${g.detractors} 人`);
  const p = s.priceSensitivity;
  if (p) {
    notes.push(`Van Westendorp 窄區間法 · 嚴格遞增 ${p.count} 份 · 排除同價 ${s.totalAnswers - p.count} 份`);
    if (p.lower != null && p.upper != null && p.optimal != null && p.indifference != null) {
      notes.push(`可接受區間 ${p.lower.toFixed(2)} 至 ${p.upper.toFixed(2)} · 最適價格點 ${p.optimal.toFixed(2)} · 無差異點 ${p.indifference.toFixed(2)}`);
      if (p.count < 30) notes.push('樣本少於 30 份，交點僅供探索。');
    } else notes.push('嚴格遞增回答不足 3 份，暫不估計交點。');
  }
  if (s.variant === 'ranking' && s.totalAnswers) {
    notes.push('人數只計第一名。加權積分由選項數逐名遞減至 1 分。');
    s.optionCounts?.forEach((o,i) => notes.push(`選項 ${i+1} · 平均名次 ${o.meanRank?.toFixed(2)} · 加權積分 ${o.points}`));
  }
  return notes;
}

export function reportQuestionLabel(type: string, config: Record<string, unknown>): string {
  const name=fieldName(config.variant);
  if (name) return config.variant==='semantic' ? name+'（'+redactPii(String(config.minLabel))+' → '+redactPii(String(config.maxLabel))+'）' : name;
  switch (type) {
    case 'single_choice':
      if (config.variant === 'image_choice') return '圖片選擇';
      if (config.variant === 'yes_no') return '是／否';
      return config.renderAs === 'dropdown' ? '下拉選單' : '單選';
    case 'multiple_choice': return config.variant === 'ranking' ? '排序（第一名）' : '多選';
    case 'rating': return config.variant === 'nps' ? 'NPS' : config.variant === 'slider' ? '滑桿' : '評分';
    case 'matrix': {
      const matrix = config.matrix;
      return matrix && typeof matrix === 'object' && 'multiple' in matrix && matrix.multiple === true
        ? '複選矩陣' : '單選矩陣';
    }
    case 'text':
      if (config.encrypted === true) return '個資加密題';
      switch (config.inputType) {
        case 'short': return '簡答';
        case 'date': return '日期';
        case 'time': return '時間';
        case 'numeric': return '數字';
        default: return '長答';
      }
    default: return type;
  }
}

function choiceCell(labels: string, comment?: string | null): string {
  return comment ? labels + '（補充：' + redactExportAnswer(comment) + '）' : labels;
}

function streamAnswerCells(
  questions: PivotQuestion[],
  answers: (typeof responseAnswers.$inferSelect)[],
  optionLabels: OptionLabelMap,
) {
  const byQuestion = new Map(answers.map(a => [a.questionId, a]));
  return questions.map(q => {
    const a = byQuestion.get(q.id);
    if (!a || isBlankTextAnswer(q, a)) return '';
    const hidden = privateField(q);
    if (hidden) return hidden;
    // Excel needs a numeric cell for formulas. CSV stringifies at write time.
    if (q.type === 'rating') return a.ratingValue ?? '';
    const cell = pivotCell(q, {
      questionId: a.questionId,
      textAnswer: a.textAnswer,
      selectedOptionIds: a.selectedOptionIds as string[] | null,
      ratingValue: a.ratingValue,
    }, optionLabels);
    if (q.type === 'single_choice' || q.type === 'multiple_choice') return choiceCell(cell, a.textAnswer);
    return redactExportAnswer(cell, q);
  });
}

function qualitySummaryRows(responses: Array<{ status: string; qualityScore: number | null }>): (string | number)[][] {
  const quality = qualityDistributionFor(responses);
  return [
    ['Total Responses', quality.total],
    ['Avg Quality', quality.avgScore ?? ''],
    ['Passed (>=80)', quality.passed],
    ['Suspicious (50-79)', quality.suspicious],
    ['Rejected (<50)', quality.rejected],
    ['Unaudited', quality.unaudited],
  ];
}

type TabularExportQuestion = {
  id: string;
  type: string;
  title: string;
};

type TabularExportResponse = {
  id: string;
  submittedAt: Date | string | null;
  qualityScore: number | null;
  status: string;
  fillDurationSeconds: number | null;
};

type TabularExportData = {
  questions: TabularExportQuestion[];
  responses: TabularExportResponse[];
  headers: string[];
  rows: Array<Array<string | number>>;
  summaryRows: Array<[string, string | number]>;
};

type StatExportOption = {
  id: string;
  label: string;
  sortOrder: number;
};

type StatExportQuestion = typeof surveyQuestions.$inferSelect & {
  statOptions: StatExportOption[];
};

type StatExportVariable = {
  name: string;
  label: string;
  questionId: string | null;
  questionType: string;
  measure: 'nominal' | 'ordinal' | 'scale' | 'text';
  valueLabels: Array<{ value: number; label: string }>;
};

type StatExportCell = string | number;

const BASE_STAT_VARIABLES: StatExportVariable[] = [
  {
    name: 'response_id',
    label: 'Response ID',
    questionId: null,
    questionType: 'metadata',
    measure: 'text',
    valueLabels: [],
  },
  {
    name: 'submitted_at',
    label: 'Submitted At',
    questionId: null,
    questionType: 'metadata',
    measure: 'text',
    valueLabels: [],
  },
  {
    name: 'fill_duration_sec',
    label: 'Fill Duration (seconds)',
    questionId: null,
    questionType: 'metadata',
    measure: 'scale',
    valueLabels: [],
  },
  {
    name: 'quality_score',
    label: 'Quality Score',
    questionId: null,
    questionType: 'metadata',
    measure: 'scale',
    valueLabels: [],
  },
  {
    name: 'response_status',
    label: 'Response Status',
    questionId: null,
    questionType: 'metadata',
    measure: 'nominal',
    valueLabels: [
      { value: 1, label: 'submitted' },
      { value: 2, label: 'rewarded' },
    ],
  },
];

/**
 * Phase R：問卷資料匯出（PDF stats 報表 + Excel raw responses）
 *
 * 動態 require 兩個套件避免 boot 時若未安裝立刻爆；prod 必裝。
 */
@Injectable()
export class ExportService {
  private readonly logger = new Logger(ExportService.name);

  constructor(@Inject(DB) private readonly db: AppDb) {}

  async generateSpss(surveyId:string,surveyorId:string){
    await this.assertOwnedSurvey(surveyId,surveyorId);
    const {questions,responses,answerByResponseQuestion}=await this.getStatExportRows(surveyId);
    return spssData(questions,responses,(r,q)=>answerByResponseQuestion.get(this.answerKey(r.id,q.id)));
  }

  async generatePublication(surveyId:string,surveyorId:string,format:'research'|'slides'|'word') {
    const survey = await this.assertOwnedSurvey(surveyId,surveyorId);
    const stats = await this.computeStats(surveyId);
    const questions=stats.questionStats.filter(q=>!q.excluded);
    if(format==='word') return researchWord(survey.title,stats.total,questions,
      await new AnalyticsService(this.db).getScaleReliability(surveyId,surveyorId));
    return format==='slides'?businessDeck(survey.title,stats.total,questions):researchPdf(survey.title,stats.total,questions);
  }

  /** PDF 報表：survey 統計總覽（給問券方下載） */
  async generateStatsPdf(surveyId: string, surveyorId: string): Promise<Buffer> {
    const survey = await this.assertOwnedSurvey(surveyId, surveyorId);
    const stats = await this.computeStats(surveyId);

    // pdfmake 0.3.x: module exports an already-instantiated singleton with .createPdf()
    const pdfMake = require('pdfmake');
    // 嵌入 Noto Sans TC（繁體中文）字型，解決中文亂碼。
    // 字型放 apps/api/assets/fonts；__dirname 在 dist 與 src 下都解析到 apps/api/..
    const fontDir = path.join(__dirname, '..', '..', 'assets', 'fonts');
    pdfMake.fonts = {
      NotoTC: {
        normal: path.join(fontDir, 'NotoSansTC-Regular.ttf'),
        bold: path.join(fontDir, 'NotoSansTC-Bold.ttf'),
        italics: path.join(fontDir, 'NotoSansTC-Regular.ttf'),
        bolditalics: path.join(fontDir, 'NotoSansTC-Bold.ttf'),
      },
    };

    // 水平長條圖（用 pdfmake canvas 繪製，無需外部繪圖庫）
    const BAR_MAX_W = 230;
    type BarItem = { label: string; value: number; color: string };
    const barChart = (items: BarItem[]) => {
      const max = Math.max(1, ...items.map((i) => i.value));
      return {
        table: {
          widths: [140, '*'] as (number | string)[],
          body: items.map((it) => [
            { text: it.label, fontSize: 9, margin: [0, 3, 0, 0] as [number, number, number, number] },
            {
              columns: [
                {
                  width: 'auto' as const,
                  canvas: [
                    { type: 'rect' as const, x: 0, y: 2, w: it.value > 0 ? Math.max(2, (it.value / max) * BAR_MAX_W) : 0, h: 11, r: 2, color: it.color },
                  ],
                },
                { width: 'auto' as const, text: ` ${it.value}`, fontSize: 9, bold: true, margin: [5, 2, 0, 0] as [number, number, number, number] },
              ],
            },
          ]),
        },
        layout: 'noBorders',
        margin: [0, 4, 0, 14] as [number, number, number, number],
      };
    };

    const palette = ['#0F2A5C', '#126b8a', '#0a8f8f', '#f59e0b', '#fb7185', '#a78bfa', '#34d399', '#94a3b8'];

    const docDefinition = {
      info: {
        title: `問卷報表 — ${survey.title}`,
        author: 'QuanWen 券問',
        subject: '問卷統計報表',
      },
      content: [
        { text: '問卷統計報表', style: 'header' },
        { text: survey.title, style: 'subheader', margin: [0, 0, 0, 4] as [number, number, number, number] },
        survey.description ? { text: survey.description, italics: true, color: '#666', margin: [0, 0, 0, 12] as [number, number, number, number] } : null,
        {
          columns: [
            { text: `發布日期：${survey.publishedAt ? new Date(survey.publishedAt).toLocaleDateString('zh-TW') : '-'}`, fontSize: 9, color: '#666' },
            { text: `產出時間：${new Date().toLocaleString('zh-TW')}`, fontSize: 9, color: '#666', alignment: 'right' as const },
          ],
          margin: [0, 0, 0, 16] as [number, number, number, number],
        },
        { text: '總覽', style: 'sectionHeader' },
        {
          columns: [
            { stack: [{ text: '回覆數', color: '#666', fontSize: 9 }, { text: `${stats.total}`, fontSize: 22, bold: true }] },
            { stack: [{ text: '目標份數', color: '#666', fontSize: 9 }, { text: `${survey.targetCount}`, fontSize: 22, bold: true, color: '#666' }] },
            { stack: [{ text: '每份獎勵（問幣）', color: '#666', fontSize: 9 }, { text: `${survey.rewardPoints}`, fontSize: 22, bold: true, color: '#0F2A5C' }] },
            { stack: [{ text: '平均品質分', color: '#666', fontSize: 9 }, { text: `${stats.avgQuality ?? '-'}`, fontSize: 22, bold: true, color: '#126b8a' }] },
          ],
          margin: [0, 0, 0, 16] as [number, number, number, number],
        },
        { text: '品質分布（AI 審核）', style: 'sectionHeader' },
        barChart([
          { label: '通過（≥80）', value: stats.passed, color: '#34d399' },
          { label: '可疑（50–79）', value: stats.suspicious, color: '#f59e0b' },
          { label: '退件（<50）', value: stats.rejected, color: '#fb7185' },
          { label: '未審核', value: stats.unaudited, color: '#94a3b8' },
        ]),
        { text: '題目分析', style: 'sectionHeader' },
        { text: '分母為適用該題的有效答卷。複選依實答人數統計，矩陣各列獨立計數。' +
          (stats.total < 30 ? '樣本少於 30 份，僅供探索。' : ''), fontSize: 10 },
        ...stats.questionStats.map((q, i) => ({
          stack: [
            { text: `Q${i + 1}（${q.typeLabel}）：${q.title}`, bold: true, margin: [0, 8, 0, 4] as [number, number, number, number] },
            { text: [
              '有效回答 ' + q.responseCount + ' / ' + q.eligibleCount,
              '跳題 ' + q.skippedCount, '留白 ' + q.blankCount, '無效 ' + q.invalidCount,
              ...(q.unknownCount ? ['無法判定是否顯示 ' + q.unknownCount] : []),
              ...(q.npsScore != null ? ['NPS ' + q.npsScore] : []),
            ].join('  ·  '), fontSize: 9, color: '#555', margin: [0,0,0,5] },
            ...q.notes.map(text => ({text,fontSize:10})),
            ...(q.metrics ?? []).map(m=>({text:m.label+' · 平均 '+m.mean.toFixed(2)+' · 中位數 '+m.median,fontSize:10})),
            ...(q.descriptive ? [{text: '平均數 ' + q.descriptive.mean.toFixed(2) + '  ·  中位數 ' +
              q.descriptive.median + '  ·  母體標準差 ' + q.descriptive.stddev.toFixed(2), fontSize: 10 }] : []),
            ...(q.matrixRows ?? []).map(row => ({text: row.label + '（' + row.answered + ' 人） ' +
              row.cells.map(cell => cell.label + ' ' + cell.count + ' 人').join('、'), fontSize: 10})),
            q.type === 'single_choice' || q.type === 'multiple_choice'
              ? (q.optionCounts.length > 0
                  ? barChart(q.optionCounts.map((o, idx) => ({ label: o.label, value: o.count, color: palette[idx % palette.length] })))
                  : { text: '尚無作答', color: '#999', fontSize: 9 })
              : { text: q.encrypted ? '加密原文不開放匯出' : '', color: '#444' },
          ],
        })),
        { text: '備註：本報表為統計摘要；逐筆回覆可匯出至 Excel，加密原文除外。', fontSize: 8, italics: true, color: '#999', margin: [0, 20, 0, 0] as [number, number, number, number] },
      ].filter(Boolean),
      styles: {
        header: { fontSize: 20, bold: true, color: '#0F2A5C' },
        subheader: { fontSize: 14, bold: true },
        sectionHeader: { fontSize: 11, bold: true, color: '#126b8a', margin: [0, 10, 0, 6] as [number, number, number, number] },
      },
      defaultStyle: { font: 'NotoTC', fontSize: 10 },
      pageMargins: [40, 40, 40, 40] as [number, number, number, number],
    };

    // pdfmake 0.3.x: createPdf(doc) → OutputDocumentServer with async getBuffer()
    const pdfDoc = pdfMake.createPdf(docDefinition);
    return pdfDoc.getBuffer();
  }

  /** Excel raw responses 匯出（含 quality score + 完整 metadata） */
  async generateResponsesExcel(
    surveyId: string,
    surveyorId: string,
    options: { cleanOnly?: boolean; minQualityScore?: number } = {},
  ): Promise<Buffer> {
    await this.assertOwnedSurvey(surveyId, surveyorId);

    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'QuanWen';
    workbook.created = new Date();

    // ── Sheet 1: Responses ────────────────────────────────────────
    const sheet = workbook.addWorksheet('Responses');

    const questions = await this.db
      .select()
      .from(surveyQuestions)
      .where(eq(surveyQuestions.surveyId, surveyId))
      .orderBy(surveyQuestions.sortOrder);

    const qIds = questions.map((q) => q.id);
    const options_ = qIds.length > 0
      ? await this.db.select().from(questionOptions).where(inArray(questionOptions.questionId, qIds))
      : [];
    const optionLabelById = this.buildOptionLabelById(options_);
    for (const option of SYNTHETIC_YES_NO_OPTIONS) optionLabelById.set(option.id, option.label);

    let responses = await this.db
      .select()
      .from(surveyResponses)
      .where(and(
        eq(surveyResponses.surveyId, surveyId),
        inArray(surveyResponses.status, ['submitted', 'rewarded']),
      ))
      .orderBy(desc(surveyResponses.submittedAt));

    if (options.cleanOnly) {
      const minScore = options.minQualityScore ?? 70;
      responses = responses.filter((r) => meetsQualityMinimum(r.qualityScore, minScore));
    }

    const respIds = responses.map((r) => r.id);
    const answers = await loadExportAnswers(this.db, surveyId, respIds);
    const answerByResponseQuestion = this.buildAnswerByResponseQuestion(answers);

    // Header row
    const headers = [
      'Response ID',
      'Submitted At',
      'Quality Score',
      'Status',
      'Fill Duration (s)',
      ...questions.map((q, i) => `Q${i + 1}: ${redactPii(q.title)}`),
    ];
    sheet.addRow(headers);
    sheet.getRow(1).font = { bold: true };
    sheet.getRow(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE3F2FD' },
    };

    // Body rows
    for (const r of responses) {
      const row: (string | number)[] = [
        r.id,
        r.submittedAt ? new Date(r.submittedAt).toISOString() : '',
        r.qualityScore ?? '',
        r.status,
        r.fillDurationSeconds ?? '',
      ];
      for (const q of questions) {
        const a = answerByResponseQuestion.get(this.answerKey(r.id, q.id));
        if (!a || isBlankTextAnswer(q, a)) { row.push(''); continue; }
        const hidden = privateField(q);
        if (hidden) { row.push(hidden); continue; }
        if (q.type === 'text' || q.type === 'matrix') row.push(redactExportAnswer(a.textAnswer, q));
        else if (q.type === 'rating') row.push(a.ratingValue ?? '');
        else if (q.type === 'single_choice' || q.type === 'multiple_choice') {
          const ids = Array.isArray(a.selectedOptionIds) ? a.selectedOptionIds as string[] : [];
          const labels = ids.map((id) => optionLabelById.get(id) ?? redactPii(id));
          row.push(choiceCell(labels.join('; '), a.textAnswer));
        }
        else row.push('');
      }
      sheet.addRow(row);
    }

    // Column widths
    sheet.getColumn(1).width = 38;
    sheet.getColumn(2).width = 22;
    sheet.getColumn(3).width = 14;
    sheet.getColumn(4).width = 12;
    sheet.getColumn(5).width = 16;
    for (let i = 0; i < questions.length; i++) {
      sheet.getColumn(6 + i).width = 30;
    }

    // ── Sheet 2: Summary ──────────────────────────────────────────
    const summarySheet = workbook.addWorksheet('Summary');
    summarySheet.addRow(['Metric', 'Value']);
    summarySheet.getRow(1).font = { bold: true };
    summarySheet.addRows(qualitySummaryRows(responses));
    summarySheet.getColumn(1).width = 24;
    summarySheet.getColumn(2).width = 14;

    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  // ── 組裝匯出矩陣（Responses 表頭/資料列 + Summary 列）；ODS 與其他純資料匯出共用 ──
  private async buildResponsesMatrix(
    surveyId: string,
    options: { cleanOnly?: boolean; minQualityScore?: number } = {},
  ): Promise<{ headers: (string | number)[]; body: (string | number)[][]; summary: (string | number)[][] }> {
    const questions = await this.db
      .select()
      .from(surveyQuestions)
      .where(eq(surveyQuestions.surveyId, surveyId))
      .orderBy(surveyQuestions.sortOrder);

    const qIds = questions.map((q) => q.id);
    const options_ = qIds.length > 0
      ? await this.db.select().from(questionOptions).where(inArray(questionOptions.questionId, qIds))
      : [];
    const optionLabelById = this.buildOptionLabelById(options_);
    for (const option of SYNTHETIC_YES_NO_OPTIONS) optionLabelById.set(option.id, option.label);

    let responses = await this.db
      .select()
      .from(surveyResponses)
      .where(and(
        eq(surveyResponses.surveyId, surveyId),
        inArray(surveyResponses.status, ['submitted', 'rewarded']),
      ))
      .orderBy(desc(surveyResponses.submittedAt));

    if (options.cleanOnly) {
      const minScore = options.minQualityScore ?? 70;
      responses = responses.filter((r) => meetsQualityMinimum(r.qualityScore, minScore));
    }

    const respIds = responses.map((r) => r.id);
    const answers = await loadExportAnswers(this.db, surveyId, respIds);
    const answerByResponseQuestion = this.buildAnswerByResponseQuestion(answers);

    const headers: (string | number)[] = [
      'Response ID',
      'Submitted At',
      'Quality Score',
      'Status',
      'Fill Duration (s)',
      ...questions.map((q, i) => `Q${i + 1}: ${redactPii(q.title)}`),
    ];

    const body: (string | number)[][] = responses.map((r) => {
      const row: (string | number)[] = [
        r.id,
        r.submittedAt ? new Date(r.submittedAt).toISOString() : '',
        r.qualityScore ?? '',
        r.status,
        r.fillDurationSeconds ?? '',
      ];
      for (const q of questions) {
        const a = answerByResponseQuestion.get(this.answerKey(r.id, q.id));
        if (!a || isBlankTextAnswer(q, a)) { row.push(''); continue; }
        const hidden = privateField(q);
        if (hidden) { row.push(hidden); continue; }
        if (q.type === 'text' || q.type === 'matrix') row.push(redactExportAnswer(a.textAnswer, q));
        else if (q.type === 'rating') row.push(a.ratingValue ?? '');
        else if (q.type === 'single_choice' || q.type === 'multiple_choice') {
          const ids = Array.isArray(a.selectedOptionIds) ? a.selectedOptionIds as string[] : [];
          row.push(choiceCell(ids.map((id) => optionLabelById.get(id) ?? redactPii(id)).join('; '), a.textAnswer));
        }
        else row.push('');
      }
      return row;
    });

    const summary = qualitySummaryRows(responses);
    return { headers, body, summary };
  }

  /** OpenDocument Spreadsheet (.ods) 匯出：Responses + Summary 兩張表（透過 SheetJS）。 */
  async generateResponsesOds(
    surveyId: string,
    surveyorId: string,
    options: { cleanOnly?: boolean; minQualityScore?: number } = {},
  ): Promise<Buffer> {
    await this.assertOwnedSurvey(surveyId, surveyorId);
    const { headers, body, summary } = await this.buildResponsesMatrix(surveyId, options);

    const XLSX = require('xlsx');
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([headers, ...body]), 'Responses');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Metric', 'Value'], ...summary]), 'Summary');
    return Buffer.from(XLSX.write(wb, { bookType: 'ods', type: 'buffer' }));
  }

  /**
   * JASP / SPSS 友善 Excel 匯出。
   *
   * 設計重點：
   * - Data 第一列使用穩定、短、ASCII 變數名稱（SPSS 匯入更穩定）。
   * - 單選 / 是非題輸出為 1..N 數值代碼，Value Labels sheet 記錄代碼意義。
   * - 多選題拆成每個選項一欄 0/1 dummy variable，方便 JASP/SPSS 直接做交叉表與迴歸。
   * - 評分題保留數值；文字 / 矩陣題保留字串並在 Variables sheet 標記 measure=text。
   */
  async generateStatSoftwareExcel(
    surveyId: string,
    surveyorId: string,
    options: { cleanOnly?: boolean; minQualityScore?: number } = {},
  ): Promise<Buffer> {
    const survey = await this.assertOwnedSurvey(surveyId, surveyorId);
    const { questions, responses, answerByResponseQuestion } = await this.getStatExportRows(surveyId, options);
    const variables = this.buildStatVariables(questions);

    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'QuanWen';
    workbook.created = new Date();
    workbook.subject = 'JASP/SPSS compatible survey data';

    const dataSheet = workbook.addWorksheet('Data');
    dataSheet.addRow(variables.map((variable) => variable.name));
    dataSheet.getRow(1).font = { bold: true };
    dataSheet.views = [{ state: 'frozen', ySplit: 1 }];

    for (const response of responses) {
      const row: StatExportCell[] = [
        response.id,
        response.submittedAt ? new Date(response.submittedAt).toISOString() : '',
        response.fillDurationSeconds ?? '',
        response.qualityScore ?? '',
        response.status === 'rewarded' ? 2 : 1,
      ];

      for (const question of questions) {
        const answer = answerByResponseQuestion.get(this.answerKey(response.id, question.id));
        row.push(...this.statCellsForQuestion(question, answer));
      }

      dataSheet.addRow(row);
    }

    for (const [index, variable] of variables.entries()) {
      const column = dataSheet.getColumn(index + 1);
      column.width = variable.measure === 'text' ? 28 : Math.max(12, variable.name.length + 2);
    }

    const variablesSheet = workbook.addWorksheet('Variables');
    variablesSheet.addRow([
      'variable_name',
      'variable_label',
      'question_id',
      'question_type',
      'measure',
      'missing_values',
      'notes',
    ]);
    variablesSheet.getRow(1).font = { bold: true };
    for (const variable of variables) {
      variablesSheet.addRow([
        variable.name,
        variable.label,
        variable.questionId ?? '',
        variable.questionType,
        variable.measure,
        'blank',
        variable.valueLabels.length > 0 ? 'See Value Labels sheet' : '',
      ]);
    }
    variablesSheet.columns = [
      { width: 24 },
      { width: 44 },
      { width: 38 },
      { width: 18 },
      { width: 12 },
      { width: 16 },
      { width: 28 },
    ];

    const valueLabelsSheet = workbook.addWorksheet('Value Labels');
    valueLabelsSheet.addRow(['variable_name', 'value', 'label']);
    valueLabelsSheet.getRow(1).font = { bold: true };
    for (const variable of variables) {
      for (const valueLabel of variable.valueLabels) {
        valueLabelsSheet.addRow([variable.name, valueLabel.value, valueLabel.label]);
      }
    }
    valueLabelsSheet.columns = [{ width: 24 }, { width: 10 }, { width: 40 }];

    const guideSheet = workbook.addWorksheet('Import Guide');
    guideSheet.addRows([
      ['QuanWen JASP/SPSS 匯入格式'],
      ['問卷', survey.title],
      ['匯出時間', new Date().toISOString()],
      [],
      ['JASP', 'Open → Computer → Browse → 選擇此 .xlsx，使用 Data 工作表。'],
      ['SPSS', 'File → Import Data → Excel，勾選 Read variable names from the first row，使用 Data 工作表。'],
      ['變數說明', 'Variables 工作表記錄題目、題型與量尺；Value Labels 工作表記錄數值代碼。'],
      ['多選題', '每個選項各自一欄。已作答時，1 代表勾選，0 代表未勾選。跳題或整題未答時，各欄留白。'],
      ['缺漏值', '空白代表沒有作答或未審核。'],
    ]);
    guideSheet.getRow(1).font = { bold: true };
    guideSheet.columns = [{ width: 18 }, { width: 90 }];

    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  // ─── Helpers ────────────────────────────────────────────────────

  private async assertOwnedSurvey(surveyId: string, surveyorId: string) {
    const rows = await this.db.select().from(surveys).where(eq(surveys.id, surveyId)).limit(1);
    const s = rows[0];
    if (!s || s.type === 'mutual') throw new NotFoundException('問卷不存在');
    if (s.surveyorId !== surveyorId) throw new ForbiddenException('無權存取');
    return { ...s, title: redactPii(s.title), description: redactPii(s.description) };
  }

  private async computeStats(surveyId: string) {
    const questions = await this.db.select().from(surveyQuestions).where(eq(surveyQuestions.surveyId, surveyId)).orderBy(surveyQuestions.sortOrder);
    const qIds = questions.map((q) => q.id);
    const opts = qIds.length > 0 ? await this.db.select().from(questionOptions).where(inArray(questionOptions.questionId, qIds)) : [];
    const responses = await this.db
      .select()
      .from(surveyResponses)
      .where(and(eq(surveyResponses.surveyId, surveyId), inArray(surveyResponses.status, ['submitted', 'rewarded'])));
    const respIds = responses.map((r) => r.id);
    const answers = await loadExportAnswers(this.db, surveyId, respIds);
    const rules = await this.db.select().from(surveyLogicRules).where(eq(surveyLogicRules.surveyId, surveyId));
    const coverage = questionCoverage(questions, opts, rules, respIds, answers);
    const answersByQuestion = this.groupAnswersByQuestion(answers);
    const optionsByQuestion = this.groupOptionsByQuestion(opts);

    const audited = responses.filter((r) => r.qualityScore != null);
    const avgQuality = audited.length > 0 ? Math.round(audited.reduce((s, r) => s + (r.qualityScore ?? 0), 0) / audited.length) : null;

    const questionStats = questions.map((q,index) => {
      const qAnswers = answersByQuestion.get(q.id) ?? [];
      const qOptions = optionsByQuestion.get(q.id) ?? [];
      const config = typeof q.config === 'object' && q.config !== null && !Array.isArray(q.config)
        ? q.config as Record<string, unknown>
        : {};
      const summary = questionSummary(q, qAnswers, qOptions);
      const optionCounts = summary.optionCounts?.map(({optionId,label,count}) => ({id:optionId,label,count})) ?? [];
      const avgRating = summary.averageRating ?? null;
      const responseCount = summary.totalAnswers;
      return {
        questionId: q.id,
        type: q.type,
        title: redactPii(q.title),
        typeLabel: reportQuestionLabel(q.type, config),
        encrypted: config.encrypted === true,
        number:index+1,excluded:!!privateField(q)||config.isAttentionCheck===true||config.encrypted===true,
        ranking:config.variant==='ranking',estimate:summary.estimate,intervals:summary.intervals,
        responseCount,
        ...coverage(q.id, responseCount),
        notes: summaryNotes(summary),
        metrics: summary.metrics,
        descriptive: summary.descriptive,
        npsScore: summary.npsScore,
        matrixRows: summary.matrixRows,
        optionCounts,
        avgRating,
      };
    });

    return {
      total: responses.length,
      passed: responses.filter((r) => (r.qualityScore ?? 0) >= 80).length,
      suspicious: responses.filter((r) => { const s = r.qualityScore ?? 0; return s >= 50 && s < 80; }).length,
      rejected: responses.filter((r) => (r.qualityScore ?? 0) < 50 && r.qualityScore != null).length,
      unaudited: responses.filter((r) => r.qualityScore == null).length,
      avgQuality,
      questionStats,
    };
  }

  private answerKey(responseId: string, questionId: string): string {
    return `${responseId}:${questionId}`;
  }

  private buildAnswerByResponseQuestion(
    answers: Array<typeof responseAnswers.$inferSelect>,
  ): Map<string, typeof responseAnswers.$inferSelect> {
    const map = new Map<string, typeof responseAnswers.$inferSelect>();
    for (const answer of answers) {
      map.set(this.answerKey(answer.responseId, answer.questionId), answer);
    }
    return map;
  }

  private buildOptionLabelById(
    options: Array<typeof questionOptions.$inferSelect>,
  ): Map<string, string> {
    return new Map(options.map((option) => [option.id, redactPii(option.label)]));
  }

  private async getStatExportRows(
    surveyId: string,
    options: { cleanOnly?: boolean; minQualityScore?: number } = {},
  ): Promise<{
    questions: StatExportQuestion[];
    responses: TabularExportResponse[];
    answerByResponseQuestion: Map<string, typeof responseAnswers.$inferSelect>;
  }> {
    const questions = await this.db
      .select()
      .from(surveyQuestions)
      .where(eq(surveyQuestions.surveyId, surveyId))
      .orderBy(surveyQuestions.sortOrder);

    const qIds = questions.map((q) => q.id);
    const optionRows = qIds.length > 0
      ? await this.db.select().from(questionOptions).where(inArray(questionOptions.questionId, qIds)).orderBy(questionOptions.sortOrder)
      : [];
    const optionsByQuestion = this.groupOptionsByQuestion(optionRows);
    const statQuestions = questions.map((question): StatExportQuestion => ({
      ...question,
      statOptions: this.statOptionsForQuestion(question, optionsByQuestion.get(question.id) ?? []),
    }));

    let responses = await this.db
      .select({
        id: surveyResponses.id,
        submittedAt: surveyResponses.submittedAt,
        qualityScore: surveyResponses.qualityScore,
        status: surveyResponses.status,
        fillDurationSeconds: surveyResponses.fillDurationSeconds,
      })
      .from(surveyResponses)
      .where(and(
        eq(surveyResponses.surveyId, surveyId),
        inArray(surveyResponses.status, ['submitted', 'rewarded']),
      ))
      .orderBy(desc(surveyResponses.submittedAt));

    if (options.cleanOnly) {
      const minScore = options.minQualityScore ?? 70;
      responses = responses.filter((response) => meetsQualityMinimum(response.qualityScore, minScore));
    }

    const responseIds = responses.map((response) => response.id);
    const answers = await loadExportAnswers(this.db, surveyId, responseIds);

    return {
      questions: statQuestions,
      responses,
      answerByResponseQuestion: this.buildAnswerByResponseQuestion(answers),
    };
  }

  private statOptionsForQuestion(
    question: typeof surveyQuestions.$inferSelect,
    options: Array<typeof questionOptions.$inferSelect>,
  ): StatExportOption[] {
    const config = this.recordFromUnknown(question.config);
    if (question.type === 'single_choice' && config.variant === 'yes_no') {
      return SYNTHETIC_YES_NO_OPTIONS.map((option, index) => ({ ...option, sortOrder: index }));
    }
    return options.map((option) => ({
      id: option.id,
      label: redactPii(option.label),
      sortOrder: option.sortOrder,
    }));
  }

  private buildStatVariables(questions: StatExportQuestion[]): StatExportVariable[] {
    const variables = [...BASE_STAT_VARIABLES];

    questions.forEach((question, questionIndex) => {
      const qNumber = questionIndex + 1;
      const fields=metricLabels(this.recordFromUnknown(question.config));
      if(fields.length){
        fields.forEach((label,i)=>variables.push({name:this.statVariableName(qNumber,i+1),
          label:'Q'+qNumber+': '+redactPii(question.title)+' — '+redactPii(label),questionId:question.id,
          questionType:question.type,measure:'scale',valueLabels:[]}));
        return;
      }
      if (question.type === 'multiple_choice') {
        const ranking = this.recordFromUnknown(question.config).variant === 'ranking';
        question.statOptions.forEach((option, optionIndex) => {
          variables.push({
            name: this.statVariableName(qNumber, optionIndex + 1),
            label: `Q${qNumber}: ${redactPii(question.title)} — ${option.label}`,
            questionId: question.id,
            questionType: question.type,
            measure: ranking ? 'ordinal' : 'nominal',
            valueLabels: ranking ? question.statOptions.map((_, i) => ({ value: i + 1, label: '第 ' + (i + 1) + ' 名' })) : [
              { value: 0, label: 'Not selected' },
              { value: 1, label: 'Selected' },
            ],
          });
        });
        return;
      }

      variables.push({
        name: this.statVariableName(qNumber),
        label: `Q${qNumber}: ${redactPii(question.title)}`,
        questionId: question.id,
        questionType: question.type,
        measure: this.measureForQuestion(question.type),
        valueLabels: this.valueLabelsForQuestion(question),
      });
    });

    return variables;
  }

  private statCellsForQuestion(
    question: StatExportQuestion,
    answer: typeof responseAnswers.$inferSelect | undefined,
  ): StatExportCell[] {
    const cfg=this.recordFromUnknown(question.config);
    const fields=metricLabels(cfg);
    if(fields.length){
      const hidden=privateField(question);
      const vector=parseVector(cfg,answer?.textAnswer);
      return fields.map((_,i)=>vector ? hidden ?? vector[i] : '');
    }
    if (answer && isBlankTextAnswer(question, answer)) return [''];
    const hidden = privateField(question);
    if (answer && hidden) {
      return question.type === 'multiple_choice' ? question.statOptions.map(() => hidden) : [hidden];
    }
    if (question.type === 'multiple_choice') {
      const order = this.stringArrayFromUnknown(answer?.selectedOptionIds);
      if (this.recordFromUnknown(question.config).variant === 'ranking')
        return question.statOptions.map(option => order.indexOf(option.id) + 1 || '');
      const selectedIds = new Set(order);
      if (!selectedIds.size) return question.statOptions.map(() => '');
      return question.statOptions.map((option) => selectedIds.has(option.id) ? 1 : 0);
    }

    if (!answer) return [''];

    if (question.type === 'single_choice') {
      const selectedId = this.stringArrayFromUnknown(answer.selectedOptionIds)[0];
      return [this.optionCode(question, selectedId) ?? ''];
    }

    if (question.type === 'rating') {
      return [answer.ratingValue ?? ''];
    }

    return [redactExportAnswer(answer.textAnswer, question)];
  }

  private statVariableName(questionNumber: number, optionNumber?: number): string {
    const q = String(questionNumber).padStart(3, '0');
    if (optionNumber == null) return `q${q}`;
    return `q${q}_opt${String(optionNumber).padStart(3, '0')}`;
  }

  private measureForQuestion(questionType: string): StatExportVariable['measure'] {
    if (questionType === 'single_choice') return 'nominal';
    if (questionType === 'rating') return 'scale';
    if (questionType === 'text' || questionType === 'matrix') return 'text';
    return 'nominal';
  }

  private valueLabelsForQuestion(question: StatExportQuestion): Array<{ value: number; label: string }> {
    if (question.type === 'single_choice') {
      return question.statOptions.map((option, index) => ({
        value: index + 1,
        label: redactPii(option.label),
      }));
    }

    if (question.type === 'rating') {
      const config = this.recordFromUnknown(question.config);
      const { min, max, step } = scaleBounds(config);
      return Array.from({ length: (max - min) / step + 1 }, (_, index) => ({
        value: min + index * step,
        label: String(min + index * step),
      }));
    }

    return [];
  }

  private optionCode(question: StatExportQuestion, optionId: string | undefined): number | null {
    if (!optionId) return null;
    const index = question.statOptions.findIndex((option) => option.id === optionId);
    return index >= 0 ? index + 1 : null;
  }

  private stringArrayFromUnknown(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  }

  private recordFromUnknown(value: unknown): Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? value as Record<string, unknown>
      : {};
  }

  private groupAnswersByQuestion(
    answers: Array<typeof responseAnswers.$inferSelect>,
  ): Map<string, Array<typeof responseAnswers.$inferSelect>> {
    const grouped = new Map<string, Array<typeof responseAnswers.$inferSelect>>();
    for (const answer of answers) {
      const bucket = grouped.get(answer.questionId);
      if (bucket) bucket.push(answer);
      else grouped.set(answer.questionId, [answer]);
    }
    return grouped;
  }

  private groupOptionsByQuestion(
    options: Array<typeof questionOptions.$inferSelect>,
  ): Map<string, Array<typeof questionOptions.$inferSelect>> {
    const grouped = new Map<string, Array<typeof questionOptions.$inferSelect>>();
    for (const option of options) {
      const bucket = grouped.get(option.questionId);
      if (bucket) bucket.push(option);
      else grouped.set(option.questionId, [option]);
    }
    return grouped;
  }

  /**
   * 串流匯出填答 CSV（批次 keyset → pivot → 去識別化 → 防注入 → 寫入 res）。
   * 不全量載入，數千份填答記憶體恆定。見「問卷資料儲存與規模化設計.md §5.2」。
   */
  async streamResponsesCsv(
    surveyId: string,
    surveyorId: string,
    out: Writable,
    exportOpts: { cleanOnly?: boolean; minQualityScore?: number } = {},
  ): Promise<void> {
    await this.assertOwnedSurvey(surveyId, surveyorId);

    const questions = await this.db
      .select({ id: surveyQuestions.id, type: surveyQuestions.type, title: surveyQuestions.title, config: surveyQuestions.config })
      .from(surveyQuestions)
      .where(eq(surveyQuestions.surveyId, surveyId))
      .orderBy(surveyQuestions.sortOrder);

    const qIds = questions.map((q) => q.id);
    const optionRows = qIds.length
      ? await this.db.select().from(questionOptions).where(inArray(questionOptions.questionId, qIds))
      : [];
    const optionLabels: OptionLabelMap = {};
    for (const o of optionRows) optionLabels[o.id] = redactPii(o.label);
    for (const option of SYNTHETIC_YES_NO_OPTIONS) optionLabels[option.id] = option.label;

    const minScore = exportOpts.minQualityScore ?? 70;

    const write = async (chunk: string): Promise<void> => {
      if (!out.write(chunk)) await once(out, 'drain');
    };

    // UTF-8 BOM 讓 Excel 正確辨識中文
    await write('﻿');
    await write(
      toCsvLine([
        'response_id',
        'submitted_at',
        'fill_duration_sec',
        'quality_score',
        ...questionHeaders(questions),
      ]) + '\n',
    );

    const BATCH = 500;
    let cursor: string | null = null;
    for (;;) {
      const base = and(
        eq(surveyResponses.surveyId, surveyId),
        inArray(surveyResponses.status, ['submitted', 'rewarded']),
      );
      const batch = await this.db
        .select({
          id: surveyResponses.id,
          submittedAt: surveyResponses.submittedAt,
          fillDurationSeconds: surveyResponses.fillDurationSeconds,
          qualityScore: surveyResponses.qualityScore,
        })
        .from(surveyResponses)
        .where(cursor ? and(base, gt(surveyResponses.id, cursor)) : base)
        .orderBy(surveyResponses.id)
        .limit(BATCH);
      if (batch.length === 0) break;

      const ids = batch.map((r) => r.id);
      const answers = await loadExportAnswers(this.db, surveyId, ids);
      const byResp = new Map<string, typeof answers>();
      for (const a of answers) {
        const arr = byResp.get(a.responseId) ?? [];
        arr.push(a);
        byResp.set(a.responseId, arr);
      }

      for (const r of batch) {
        if (exportOpts.cleanOnly && !meetsQualityMinimum(r.qualityScore, minScore)) continue;
        const cells = streamAnswerCells(questions, byResp.get(r.id) ?? [], optionLabels);
        await write(
          toCsvLine([
            r.id,
            r.submittedAt ? new Date(r.submittedAt).toISOString() : '',
            r.fillDurationSeconds ?? '',
            r.qualityScore ?? '',
            ...cells,
          ]) + '\n',
        );
      }

      cursor = batch[batch.length - 1].id;
      if (batch.length < BATCH) break;
    }

    out.end();
  }

  /**
   * 串流匯出 Markdown 報告：聚合摘要（總覽 + 逐題分析）。
   * 不揭露 AI 模型名;文字樣本已在 computeStats 階段去識別化前不夾原始 PII（樣本來自答案文字，由匯出層的 redactPii 守住）。
   */
  async streamResponsesMarkdown(
    surveyId: string,
    surveyorId: string,
    out: Writable,
  ): Promise<void> {
    const survey = await this.assertOwnedSurvey(surveyId, surveyorId);
    const stats = await this.computeStats(surveyId);

    const lines: string[] = [];
    lines.push(`# ${survey.title} — 問卷分析報告`);
    lines.push('');
    lines.push(`匯出時間：${new Date().toISOString()}`);
    lines.push('');
    lines.push('## 總覽');
    lines.push('');
    lines.push('| 指標 | 數量 |');
    lines.push('| ---- | ----: |');
    lines.push(`| 總填答 | ${stats.total} |`);
    lines.push(`| 通過（≥80） | ${stats.passed} |`);
    lines.push(`| 灰區（50–79） | ${stats.suspicious} |`);
    lines.push(`| 退件（<50） | ${stats.rejected} |`);
    lines.push(`| 未審核 | ${stats.unaudited} |`);
    lines.push(`| 平均品質分 | ${stats.avgQuality ?? '—'} |`);
    lines.push('');
    lines.push('## 逐題分析');
    for (const [index, q] of stats.questionStats.entries()) {
      lines.push('');
      lines.push(`### Q${index + 1}（${q.typeLabel}）：${q.title}`);
      lines.push(...q.notes);
      for (const m of q.metrics ?? []) lines.push(m.label+' · 平均 '+m.mean.toFixed(2)+' · 中位數 '+m.median);
      lines.push('');
      lines.push(`類型：\`${q.type}\`　回應數：${q.responseCount}`);
      if (q.optionCounts.length > 0) {
        lines.push('');
        lines.push('| 選項 | 計數 |');
        lines.push('| ---- | ----: |');
        for (const o of q.optionCounts) lines.push(`| ${o.label} | ${o.count} |`);
      }
      if (q.avgRating != null) {
        lines.push('');
        lines.push(`平均評分：**${q.avgRating.toFixed(2)}**`);
      }
    }
    lines.push('');
    lines.push('---');
    lines.push('註：本報告由 AI 數據分析產生；填答者個資已遮蔽。');

    if (!out.write(lines.join('\n'))) await once(out, 'drain');
    out.end();
  }

  /**
   * 串流匯出 Excel（exceljs streaming WorkbookWriter）。
   * 與 CSV 相同的批次 keyset + pivot + 去識別化模式；每列 commit 後落地，記憶體恆定。
   */
  async streamResponsesXlsx(
    surveyId: string,
    surveyorId: string,
    out: Writable,
    exportOpts: { cleanOnly?: boolean; minQualityScore?: number } = {},
  ): Promise<void> {
    await this.assertOwnedSurvey(surveyId, surveyorId);

    const questions = await this.db
      .select({ id: surveyQuestions.id, type: surveyQuestions.type, title: surveyQuestions.title, config: surveyQuestions.config })
      .from(surveyQuestions)
      .where(eq(surveyQuestions.surveyId, surveyId))
      .orderBy(surveyQuestions.sortOrder);

    const qIds = questions.map((q) => q.id);
    const optionRows = qIds.length
      ? await this.db.select().from(questionOptions).where(inArray(questionOptions.questionId, qIds))
      : [];
    const optionLabels: OptionLabelMap = {};
    for (const o of optionRows) optionLabels[o.id] = redactPii(o.label);
    for (const option of SYNTHETIC_YES_NO_OPTIONS) optionLabels[option.id] = option.label;

    const minScore = exportOpts.minQualityScore ?? 70;

    // 動態 require 避免 boot 時若未安裝立刻爆
    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: out,
      useSharedStrings: false,
      useStyles: false,
    });
    const sheet = workbook.addWorksheet('Responses');

    const header = [
      'response_id',
      'submitted_at',
      'fill_duration_sec',
      'quality_score',
      ...questionHeaders(questions),
    ];
    sheet.addRow(header).commit();

    const BATCH = 500;
    let cursor: string | null = null;
    for (;;) {
      const base = and(
        eq(surveyResponses.surveyId, surveyId),
        inArray(surveyResponses.status, ['submitted', 'rewarded']),
      );
      const batch = await this.db
        .select({
          id: surveyResponses.id,
          submittedAt: surveyResponses.submittedAt,
          fillDurationSeconds: surveyResponses.fillDurationSeconds,
          qualityScore: surveyResponses.qualityScore,
        })
        .from(surveyResponses)
        .where(cursor ? and(base, gt(surveyResponses.id, cursor)) : base)
        .orderBy(surveyResponses.id)
        .limit(BATCH);
      if (batch.length === 0) break;

      const ids = batch.map((r) => r.id);
      const answers = await loadExportAnswers(this.db, surveyId, ids);
      const byResp = new Map<string, typeof answers>();
      for (const a of answers) {
        const arr = byResp.get(a.responseId) ?? [];
        arr.push(a);
        byResp.set(a.responseId, arr);
      }

      for (const r of batch) {
        if (exportOpts.cleanOnly && !meetsQualityMinimum(r.qualityScore, minScore)) continue;
        const cells = streamAnswerCells(questions, byResp.get(r.id) ?? [], optionLabels);
        sheet
          .addRow([
            r.id,
            r.submittedAt ? new Date(r.submittedAt).toISOString() : '',
            r.fillDurationSeconds ?? '',
            r.qualityScore ?? '',
            ...cells,
          ])
          .commit();
      }

      // Backpressure: after each batch, yield to the event loop so the exceljs
      // internal transform can flush its queued writes to `out`. If `out` still
      // signals it needs to drain (buffer full / slow client), wait until it does
      // before querying and writing the next batch.
      if (out.writableNeedDrain) {
        await once(out, 'drain');
      }

      cursor = batch[batch.length - 1].id;
      if (batch.length < BATCH) break;
    }

    sheet.commit();
    await workbook.commit();
  }
}
