import type { meanEstimate } from '../analytics/uncertainty';
import type pptxgen from 'pptxgenjs';
import * as path from 'node:path';

type Row = {
  number: number;
  title: string;
  responseCount: number;
  eligibleCount: number;
  skippedCount: number;
  invalidCount: number;
  blankCount: number;
  unknownCount: number;
  typeLabel: string;
  npsScore?: number | null;
  estimate?: ReturnType<typeof meanEstimate>;
  intervals?: ([number, number] | null)[];
  optionCounts: { label: string; count: number }[];
  ranking: boolean;
};
const fixed = (v: number | null | undefined) => (v == null ? '—' : v.toFixed(2));
const percent = (v: number) => (v * 100).toFixed(1) + '%';
const ci = (v: [number, number] | null | undefined, pct = false) =>
  v ? '[' + v.map((x) => (pct ? percent(x) : fixed(x))).join(', ') + ']' : '—';
const top = (q: Row) =>
  q.optionCounts.map((o, i) => ({ ...o, interval: q.intervals?.[i] })).sort((a, b) => b.count - a.count);
const caution = (total: number) =>
  total < 30 ? '有效樣本少於 30 份，結果僅供探索。' : '樣本可能有自選偏差，請勿直接推論至全體。';
const short = (v: string, n: number) =>
  Array.from(v).length > n
    ? Array.from(v)
        .slice(0, n - 1)
        .join('') + '…'
    : v;

export async function researchPdf(title: string, total: number, questions: Row[]): Promise<Buffer> {
  const pdf = require('pdfmake');
  const font = (weight: string) =>
    path.join(__dirname, '..', '..', 'assets', 'fonts', 'NotoSansTC-' + weight + '.ttf');
  pdf.fonts = {
    NotoTC: {
      normal: font('Regular'),
      italics: font('Regular'),
      bold: font('Bold'),
      bolditalics: font('Bold'),
    },
  };
  const content: unknown[] = [
    { text: '券問   /   研究報告', color: '#31625C', fontSize: 11, margin: [0, 0, 0, 10] },
    { text: title, bold: true, fontSize: 21, margin: [0, 0, 0, 12] },
    { text: '本次共納入 ' + total + ' 份已提交或已領獎的答卷。' + caution(total) },
    {
      text: '本報告保留問卷原始題號，排除個資、加密與檢核題。跳題、無法判定是否顯示及無效回答均不列入各題有效作答數。',
      margin: [0, 6, 0, 0],
    },
  ];
  let index = 0;
  const table = (
    caption: string,
    headers: string[],
    widths: (number | string)[],
    rows: string[][],
    note: string,
  ) => {
    if (!rows.length) return;
    content.push(
      { text: '表 ' + ++index, bold: true, margin: [0, 20, 0, 3] },
      { text: caption, italics: true, margin: [0, 0, 0, 6] },
      {
        table: {
          headerRows: 1,
          keepWithHeaderRows: 1,
          widths,
          body: [headers, ...rows].map((r, i) =>
            r.map((text, j) => ({
              text,
              bold: i === 0,
              alignment: j ? 'right' : 'left',
              margin: [1, 3, 1, 3],
            })),
          ),
        },
        layout: {
          vLineWidth: () => 0,
          hLineWidth: (i: number) => (i === 0 || i === 1 || i === rows.length + 1 ? 0.8 : 0),
        },
      },
      { text: '註。' + note, fontSize: 9, margin: [0, 5, 0, 0] },
    );
  };
  const name = (q: Row) => 'Q' + q.number + '　' + q.title;
  table(
    '各題有效樣本與缺漏',
    ['題目', '適用', '有效', '空白', '跳題', '無效', '不明'],
    ['*', 36, 36, 36, 36, 36, 36],
    questions.map((q) => [
      name(q),
      ...[q.eligibleCount, q.responseCount, q.blankCount, q.skippedCount, q.invalidCount, q.unknownCount].map(
        String,
      ),
    ]),
    '不明表示無法還原該份答卷的顯示條件，不列入適用份數。',
  );
  table(
    '數值題的描述統計',
    ['題目', 'n', 'M', 'SD', '95% CI'],
    ['*', 33, 51, 51, 115],
    questions
      .filter((q) => q.estimate)
      .map((q) => [
        name(q),
        String(q.responseCount),
        fixed(q.estimate?.mean),
        fixed(q.estimate?.sd),
        ci(q.estimate?.ci95),
      ]),
    'M 為原始平均數。SD 採樣本標準差，分母為 n − 1。95% CI 為平均數的 t 信賴區間。樣本數不足或無變異時，不列區間。',
  );
  for (const q of questions)
    if (q.responseCount && q.optionCounts.length) {
      table(
        name(q) + (q.ranking ? '（第一名）' : ''),
        ['選項', 'n', '比例', '95% CI'],
        ['*', 50, 65, 132],
        top(q).map((o) => [
          o.label,
          String(o.count),
          percent(o.count / q.responseCount),
          ci(o.interval, true),
        ]),
        '以 ' + q.responseCount + ' 份有效作答為分母。各選項採 Wilson 區間，複選題選取率合計可超過 100%。',
      );
    }
  for (const q of questions.filter((q) => q.npsScore != null))
    content.push({ text: name(q) + '　NPS ' + q.npsScore, margin: [0, 12, 0, 0] });
  if (!questions.length) content.push({ text: '目前沒有可分析的題目。', margin: [0, 18, 0, 0] });
  content.push(
    { text: '解讀限制', bold: true, margin: [0, 18, 0, 4] },
    {
      text: '區間估計以各填答者獨立、可視為隨機抽樣為前提。小型或偏斜樣本的平均數區間須審慎使用。統計關聯不代表因果。',
    },
  );
  return pdf
    .createPdf({
      info: { title: '券問研究報告' },
      content,
      defaultStyle: { font: 'NotoTC', fontSize: 10, lineHeight: 1.35, color: '#202B30' },
      pageMargins: [50, 48, 50, 48],
      footer: (page: number) => ({
        text: String(page),
        alignment: 'right',
        margin: [0, 8, 48, 0],
        fontSize: 9,
      }),
    })
    .getBuffer();
}

export async function businessDeck(title: string, total: number, questions: Row[]) {
  const Pptx = require('pptxgenjs') as typeof pptxgen;
  const deck = new Pptx();
  deck.layout = 'LAYOUT_WIDE';
  deck.author = '券問 QuanWen';
  deck.title = title;
  const ink = '1F3742',
    teal = '146862',
    accent = 'AF502E',
    paper = 'FAF7EF';
  const text = (
    s: pptxgen.Slide,
    t: string,
    x: number,
    y: number,
    w: number,
    h: number,
    size: number,
    color = ink,
    bold = false,
  ) => {
    s.addText(t, {
      x,
      y,
      w,
      h,
      fontSize: size,
      color,
      bold,
      fontFace: 'Microsoft JhengHei',
      margin: 0,
      fit: 'shrink',
      valign: 'middle',
      breakLine: false,
    });
  };
  let page = 0;
  const sheet = (label: string) => {
    const s = deck.addSlide();
    s.background = { color: paper };
    text(s, '券問   /   ' + label, 0.72, 0.4, 10, 0.34, 14, teal, true);
    text(s, String(++page).padStart(2, '0'), 12, 0.4, 0.65, 0.34, 14, teal);
    s.addShape(deck.ShapeType.line, {
      x: 0.72,
      y: 0.96,
      w: 11.88,
      h: 0,
      line: { color: 'BDD1C8', width: 1 },
    });
    text(s, caution(total), 0.72, 6.68, 11.88, 0.4, 13, teal);
    return s;
  };
  const cover = sheet('企業調查摘要');
  text(cover, short(title, 70), 0.72, 1.35, 11.8, 2, 34, ink, true);
  text(cover, String(total), 0.72, 3.7, 5, 1.15, 64, accent, true);
  text(cover, '份有效答卷', 0.76, 5, 5, 0.54, 24);
  text(
    cover,
    '共 ' + questions.length + ' 題可供分析\n只納入已提交或已領獎的答卷。\n個資、加密及檢核題不列入。',
    6.25,
    3.6,
    6.25,
    2.1,
    19,
  );
  const available = questions.filter((q) => q.responseCount > 0);
  for (const q of available) {
    const s = sheet('Q' + q.number + '   /   ' + q.typeLabel);
    text(s, short(q.title, 76), 0.72, 1.18, 11.88, 1.15, 25, ink, true);
    const choices = top(q).slice(0, 5);
    if (choices.length) {
      text(
        s,
        (q.ranking ? '第一名占比' : '選取比例') + '　前 ' + choices.length + ' 項',
        0.72,
        2.48,
        10,
        0.45,
        17,
        teal,
        true,
      );
      choices.forEach((o, i) => {
        const share = o.count / q.responseCount,
          y = 3.1 + 0.56 * i;
        text(s, short(o.label, 21), 0.72, y, 4.75, 0.43, 15);
        s.addShape(deck.ShapeType.rect, {
          x: 5.6,
          y: y + 0.09,
          w: 5.1,
          h: 0.24,
          line: { transparency: 100 },
          fill: { color: 'E3E8DF' },
        });
        if (share)
          s.addShape(deck.ShapeType.rect, {
            x: 5.6,
            y: y + 0.09,
            w: 5.1 * share,
            h: 0.24,
            line: { transparency: 100 },
            fill: { color: teal },
          });
        text(s, percent(share), 11.04, y, 1.5, 0.43, 16, ink, true);
      });
    } else {
      const value =
        q.npsScore != null
          ? 'NPS ' + q.npsScore
          : q.estimate
            ? '平均 ' + fixed(q.estimate.mean)
            : q.responseCount + ' 份回答';
      text(s, value, 0.72, 2.7, 11.8, 1.3, 48, accent, true);
      text(
        s,
        q.estimate ? '平均數 95% 信賴區間　' + ci(q.estimate.ci95) : '本頁只顯示作答數，保留填答者隱私。',
        0.72,
        4.25,
        11.8,
        0.68,
        18,
      );
    }
    text(
      s,
      '有效回答 ' + q.responseCount + ' 份　適用 ' + q.eligibleCount + ' 份　跳題 ' + q.skippedCount + ' 份',
      0.72,
      6.04,
      11.8,
      0.4,
      15,
    );
  }
  const last = sheet('後續追蹤');
  text(last, '下一輪調查建議', 0.72, 1.45, 11.8, 0.8, 32, ink, true);
  const missed = [...questions].sort((a, b) => b.blankCount - a.blankCount)[0];
  const lines = [
    total < 30 ? '先擴大樣本，再比較不同客群的需求。' : '核對受眾組成，確認是否涵蓋主要客群。',
    missed?.blankCount
      ? '優先檢查 Q' + missed.number + ' 的題意，共有 ' + missed.blankCount + ' 份適用答卷未作答。'
      : '留意各題的適用人數，避免把條件跳題當成漏答。',
    '選擇一項改善措施，下次用相同題目與受眾條件追蹤成效。',
  ];
  lines.forEach((v, i) => text(last, '0' + (i + 1) + '     ' + v, 0.72, 2.7 + i, 11.75, 0.75, 20));
  return (await deck.write({ outputType: 'nodebuffer', compression: true })) as Buffer;
}
