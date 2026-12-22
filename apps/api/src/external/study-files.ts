import { BadRequestException } from '@nestjs/common';
import { join } from 'node:path';
import { detailLines } from './research-six';
import { wordFile } from './word';
import { interpret, type VerifiedAdvice } from './interpret';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { scopeNames, studyInput, type Study } from './study';
import { spssData } from '../responses/spss';
import { isContactField } from '../common/pii';
import { displayProbability } from '../analytics/stats-math';

export const fileInput = studyInput.extend({
  format: z.enum(['pdf', 'xlsx', 'sav', 'docx']),
  style: z.enum(['academic', 'business']).optional(),
  revision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  reportId: z.string().uuid().optional(),
});
export const contentTypes = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  sav: 'application/octet-stream',
};
type Format = keyof typeof contentTypes;
const pretty = (n: number | null) => (n === null ? '無法估計' : String(n));
import { weightReadout } from './research-seven';
export function readout({ cross: c, reliability: r, total, weighting }: Study['data']) {
  const out = [total < 30 ? '樣本少於 30 份，僅作探索。' : '結果描述本批樣本，不能推論因果。'];
  if (c) {
    out.push(`Q${c.x} × Q${c.y}，兩題皆有效 ${c.n} 份。`);
    if (c.multi) out.push('含複選題，計入每個選項組合，人次合計可能大於樣本數。');
    if (c.chi)
      out.push(
        `卡方 χ² = ${c.chi.stat}，df = ${c.chi.df}，${c.chi.p === null ? '有預期次數低於 5 的格子，不提供 p 值' : displayProbability(c.chi.p)}。`,
      );
    if (c.welch) out.push(`Welch t = ${c.welch.t}，df = ${c.welch.df}，${displayProbability(c.welch.p)}。`);
    if (c.anova) out.push(`單因子 ANOVA F = ${c.anova.f}，${displayProbability(c.anova.p)}。`);
    if (c.r !== null && c.p !== null) out.push(`Pearson r = ${c.r}，雙尾 ${displayProbability(c.p)}。`);
    if (c.regression)
      out.push(
        `迴歸 Q${c.y} = ${c.regression.intercept} + (${c.regression.coefficients.find((b) => b.index !== null)?.coefficient}) × Q${c.x}，R² = ${c.regression.rSquared}。`,
      );
    if (!c.multi && !c.chi && !c.welch && !c.anova && c.r === null)
      out.push('目前題型、樣本數或變異不足以進行檢定。');
  }
  if (r.ids.length >= 2)
    out.push(`量尺 Q${r.ids.join('、Q')}，完整作答 ${r.n} 份，Cronbach’s α = ${pretty(r.alpha)}。`);
  if (r.ids.length >= 2) {
    if (r.reverse.length) out.push('僅信度分析反向計分 Q' + r.reverse.join('、Q') + '，其他分析保留原分數。');
    if (r.n < 30) out.push('完整樣本少於 30 份，信度估計可能不穩定。');
    for (const item of r.items)
      out.push(
        'Q' +
          item.number +
          ' · 校正題總相關 ' +
          pretty(item.corrected) +
          (r.ids.length > 2 ? '，刪題後 α = ' + pretty(item.without) : '') +
          (item.corrected !== null && item.corrected < 0 ? '。請檢查題意與計分方向。' : ''),
      );
  }
  return [...out, ...weightReadout(weighting)];
}
export async function studyFile(
  study: Study,
  format: Format,
  style: 'business' | 'academic' = 'academic',
  advice?: VerifiedAdvice,
) {
  const { title, data: d, rows } = study;
  if (!d.total || (format === 'sav' && !rows.length)) throw new BadRequestException('沒有可匯出的回覆');
  const questions = d.questions.filter((q) => !isContactField(q.title));
  const desc = scopeNames[d.scope] + ' · ' + d.total + ' 份';
  const brief = interpret(d);
  if (format === 'docx') return wordFile(study, readout(d), style, advice);
  const lines = [
    style === 'academic' ? brief.academic : brief.business,
    brief.bias,
    ...(style === 'business' ? [brief.decision] : []),
    ...readout(d),
    ...brief.warnings,
    ...detailLines(d.analysis, style === 'academic'),
  ];
  if (advice) {
    lines.push(advice.model === 'local' ? '本地摘要' : 'AI 洞察 · ' + advice.model);
    for (const a of advice.items) lines.push('Q' + a.number + ' ' + a.evidence, a.action);
  }
  if (format === 'sav') {
    const variables = questions.map((q) => ({
      ...q,
      type:
        q.kind === 'single'
          ? 'single_choice'
          : q.kind === 'multi'
            ? 'multiple_choice'
            : q.kind === 'scale'
              ? 'rating'
              : 'text',
      config: {
        scaleStart: Number(q.options[0]?.label),
        maxRating: Number(q.options[q.options.length - 1]?.label),
      },
      statOptions: q.options.map((o, i) => ({ id: 'v' + i, label: o.label })),
    }));
    const shuffled = rows.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return spssData(variables, shuffled, (row, q) => {
      const v = row[q.number - 1];
      if (!v.length || v[0] < 0) return;
      return {
        selectedOptionIds: v.map((n) => 'v' + n),
        ratingValue: q.kind === 'scale' ? Number(q.options[v[0]].label) : null,
        textAnswer: null,
      };
    });
  }
  const c = d.cross;
  const grid = c
    ? [
        ['交叉次數', '有效人數', ...d.questions[c.y - 1].options.map((o) => o.label)],
        ...c.matrix.map((v, i) => [d.questions[c.x - 1].options[i].label, c.totals[i], ...v]),
      ]
    : [];
  if (format === 'xlsx') {
    const ExcelJS = await import('exceljs');
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('逐題統計');
    sheet.addRow(['題號', '題目', '已答', '未填或未顯示', '未分類', '平均', '選項', '人數', '百分比']);
    for (const q of questions)
      for (const o of q.options.length ? q.options : [null])
        sheet.addRow([
          q.number,
          q.title,
          q.answered,
          q.missing,
          q.unclassified,
          q.average,
          o?.label,
          o?.count,
          o?.percent == null ? null : o.percent / 100,
        ]);
    sheet.getColumn(9).numFmt = '0.0%';
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    const info = book.addWorksheet('分析方法與結果');
    for (const line of [title, desc, ...lines, '比例分母為各題作答者，複選可超過 100%。'])
      info.addRow([line]);
    info.getColumn(1).width = 95;
    info.getColumn(1).alignment = { wrapText: true };
    if (d.balance) {
      const sh = book.addWorksheet('樣本組成');
      sh.addRows([
        ['Q' + d.balance.question, '樣本 %', d.balance.baseline + ' %', '相差百分點'],
        ...d.balance.rows.map((v) => [v.label, v.actual, v.target, v.gap]),
      ]);
    }
    if (grid.length) book.addWorksheet('交叉表').addRows(grid);
    for (const sh of book.worksheets) {
      sh.getRow(1).font = { bold: true, color: { argb: 'FF265A55' } };
      if (sh !== info) sh.columns.forEach((col, i) => (col.width = i === 1 || i === 6 ? 32 : 16));
    }
    return Buffer.from(await book.xlsx.writeBuffer());
  }
  const pdf = require('pdfmake');
  const font = (w: string) => join(__dirname, '../../assets/fonts/NotoSansTC-' + w + '.ttf');
  pdf.fonts = {
    NotoTC: {
      normal: font('Regular'),
      bold: font('Bold'),
      italics: font('Regular'),
      bolditalics: font('Bold'),
    },
  };
  const content: unknown[] = [
    { text: '券問   /   外部問卷研究報告', color: '#23584e' },
    { text: title, fontSize: 20, bold: true, margin: [0, 9] },
    desc,
    // The bundled Traditional Chinese subset does not include Greek glyphs.
    ...lines.map((line) =>
      line
        .replaceAll('α', 'alpha')
        .replace('卡方 χ²', '卡方統計量')
        .replace('Cronbach’s α', "Cronbach's alpha"),
    ),
    '比例以各題作答者為分母，複選可超過 100%。未填包含未顯示。主題按關鍵字分類。',
  ];
  for (const q of questions)
    content.push(
      {
        text: `Q${q.number}   ${q.title}`,
        id: 'question-' + q.number,
        bold: true,
        color: '#23584e',
        margin: [0, 15, 0, 4],
      },
      `已答 ${q.answered} 人　未填 ${q.missing} 人　未分類 ${q.unclassified} 人${q.average !== null ? '　平均 ' + q.average + ' 分' : ''}`,
      q.options
        .map((o) => o.label + '  ' + o.count + ' 人（' + (o.percent === null ? '—' : o.percent + '%') + '）')
        .join('　'),
    );
  if (c)
    content.push(
      { text: '交叉次數', bold: true, margin: [0, 16, 0, 5] },
      ...grid.map((row) => row.join('　')),
    );
  return Buffer.from(
    await pdf
      .createPdf({
        content,
        pageBreakBefore: (node: { id?: string }, container: { getFollowingNodesOnPage: () => unknown[] }) =>
          Boolean(node.id?.startsWith('question-') && !container.getFollowingNodesOnPage().length),
        defaultStyle: { font: 'NotoTC', fontSize: 11, lineHeight: 1.38 },
        pageMargins: [42, 46, 42, 46],
      })
      .getBuffer(),
  );
}
