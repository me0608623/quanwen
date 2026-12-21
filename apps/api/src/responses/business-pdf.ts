import * as path from 'node:path';
import { redactPii } from '../surveys/analysis/anonymizer';
import type { BusinessReport } from './business-report';

const ink = '#142f42',
  green = '#08675F',
  muted = '#506779',
  pale = '#EAF5F2';
const fmt = (x: number) => x.toLocaleString('zh-TW', { maximumFractionDigits: 1 });
const rate = (n: number, d: number) => (d ? ((n / d) * 100).toFixed(1) + '%' : '—');
const per = (n: number, d: number) => (d ? fmt(n / d) : '—');
const date = (s: string) =>
  new Date(s).toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
export function safeLabel(value: string, length = 46) {
  const text = redactPii(value.replace(/QW-[A-F0-9]{20}/gi, '[券碼]'))
    .replace(/[\p{C}\s]+/gu, ' ')
    .trim();
  return Array.from(text).length > length
    ? Array.from(text).slice(0, length).join('') + '…'
    : text || '未命名';
}
const heading = (text: string) => ({ text, fontSize: 14, bold: true, color: ink, margin: [0, 20, 0, 8] });
const note = (text: string) => ({ text, color: muted, fontSize: 9.5, lineHeight: 1.4, margin: [0, 6, 0, 0] });
function table(head: string[], widths: (string | number)[], rows: string[][]) {
  return {
    table: {
      headerRows: 1,
      dontBreakRows: true,
      widths,
      body: [head, ...rows].map((row, i) =>
        row.map((text, j) => ({
          text,
          bold: !i || j === 0,
          alignment: j ? 'right' : 'left',
          color: i ? ink : '#FFFFFF',
          fontSize: 9.5,
          margin: [4, 5, 4, 5],
          fillColor: i === 0 ? ink : i % 2 ? '#EFF4F7' : '#FAFCFD',
        })),
      ),
    },
    layout: 'noBorders',
  };
}
function tiles(rows: string[][]) {
  return {
    table: {
      widths: ['*', '*', '*'],
      body: [
        rows.map(([label, value, desc]) => ({
          fillColor: pale,
          stack: [
            { text: label, fontSize: 10, color: green, bold: true },
            { text: value, bold: true, fontSize: 21, color: ink, margin: [0, 2, 0, 2] },
            { text: desc, fontSize: 9, color: muted },
          ],
          margin: [10, 11, 7, 11],
        })),
      ],
    },
    layout: 'noBorders',
  };
}

export function businessDocument(report: BusinessReport, sample = false) {
  const { campaigns, stores } = report;
  const sum = (
    key:
      | 'target'
      | 'valid'
      | 'pending'
      | 'gross'
      | 'reimbursed'
      | 'points'
      | 'issued'
      | 'redeemed'
      | 'fresh'
      | 'known',
  ) => campaigns.reduce((s, c) => s + c[key], 0);
  const valid = sum('valid'),
    issued = sum('issued'),
    used = sum('redeemed'),
    net = sum('gross') - sum('reimbursed'),
    known = sum('known');
  const scope = campaigns[0].trial ? '封閉試填 · 僅供演練' : '一般活動 · 不含封閉試填';
  const title = sample ? '示範資料  /  ' + scope : scope;
  const name = safeLabel(report.name, 35);
  const advice = !issued
    ? '尚未發券。請先確認活動已開放，並檢查有效交卷及發券條件。'
    : !used
      ? '已有發券，尚未核銷。請檢查券面使用期限、門市兌換說明及店員操作流程。'
      : known < used
        ? '有 ' +
          fmt(used - known) +
          ' 筆核銷未登記客別。建議門市核銷時一併記錄新客或回訪，方便評估獲客成效。'
        : '請對照各活動的核銷率與每份有效成本，搭配門市實際交易毛利評估下期投放。';
  return {
    pageSize: 'A4',
    pageMargins: [42, 74, 42, 62],
    defaultStyle: { font: 'NotoTC', fontSize: 11, color: ink },
    info: { title: '券問｜企業成效報告', author: 'QuanWen' },
    header: () => ({
      margin: [42, 28, 42, 0],
      columns: [
        { text: '券問   /   QuanWen', bold: true, color: green, fontSize: 13 },
        { text: title, alignment: 'right', fontSize: 10, color: green },
      ],
    }),
    footer: (i: number, n: number) => ({
      margin: [42, 17, 42, 0],
      columns: [
        { text: '資料截至 ' + date(report.asOf) + '  ·  台灣時間', color: muted, fontSize: 9 },
        { text: '企業成效報告     ' + i + '  /  ' + n, alignment: 'right', color: muted, fontSize: 9 },
      ],
    }),
    content: [
      { text: '企業成效報告', bold: true, fontSize: 27 },
      {
        text: name + '   /   ' + fmt(campaigns.length) + ' 場活動',
        color: green,
        fontSize: 13,
        bold: true,
        margin: [0, 5, 0, 16],
      },
      tiles([
        ['有效填答', fmt(valid) + ' 份', '目標 ' + fmt(sum('target')) + ' 份'],
        ['核銷率', rate(used, issued), fmt(used) + ' 張核銷  /  ' + fmt(issued) + ' 張發出'],
        ['到店人數', fmt(report.visitors) + ' 人', '跨活動不重複計算'],
      ]),
      heading('填答與到店表現'),
      table(
        ['指標', '計算依據', '結果'],
        ['*', 200, 82],
        [
          [
            '有效回收達成率',
            fmt(valid) + ' 份有效  /  ' + fmt(sum('target')) + ' 份目標',
            rate(valid, sum('target')),
          ],
          ['尚待審核', '尚未計入有效回收', fmt(sum('pending')) + ' 份'],
          [
            '新客核銷占比',
            fmt(sum('fresh')) + ' 筆新客  /  ' + fmt(known) + ' 筆已知客別',
            rate(sum('fresh'), known),
          ],
          [
            '每位到店者平均核銷',
            fmt(used) + ' 張  /  ' + fmt(report.visitors) + ' 人',
            per(used, report.visitors),
          ],
        ],
      ),
      heading('活動投入'),
      table(
        ['項目', '計算依據', '金額或點數'],
        ['*', 177, 104],
        [
          [
            '問卷淨支出',
            fmt(sum('gross')) + ' 支出扣除 ' + fmt(sum('reimbursed')) + ' 保證退款',
            fmt(net) + ' 問幣',
          ],
          ['每份有效成本', '問卷淨支出  /  有效填答', valid ? per(net, valid) + ' 問幣' : '—'],
          ['每次核銷成本', '問卷淨支出  /  核銷張數', used ? per(net, used) + ' 問幣' : '—'],
          ['廣告消耗', '獨立計算，未併入問幣', fmt(sum('points')) + ' 點'],
        ],
      ),
      heading('下一步建議'),
      { text: advice, lineHeight: 1.4 },
      note(
        '問卷支出含已入帳的獎勵與手續費。預留款、未使用預算及門市贈品成本不計入。活動進行中或仍有待審件時，數字可能變動。無分母以「—」表示。',
      ),
      { text: '活動與門市明細', pageBreak: 'before', bold: true, fontSize: 22 },
      { text: name, color: green, margin: [0, 5, 0, 0] },
      heading('各活動回收與核銷'),
      table(
        ['活動與上架日期', '有效 / 目標', '發券', '核銷', '核銷率', '到店人數'],
        ['*', 72, 40, 40, 51, 56],
        campaigns.map((c) => [
          safeLabel(c.title) + '\n' + date(c.published).slice(0, 10),
          fmt(c.valid) + ' / ' + fmt(c.target),
          fmt(c.issued),
          fmt(c.redeemed),
          rate(c.redeemed, c.issued),
          fmt(c.visitors),
        ]),
      ),
      note('有效填答以通過審核的交卷為準。核銷率取已核銷張數除以發券張數，含已過期的發券。'),
      heading('各活動成本'),
      table(
        ['活動', '問卷淨支出', '每份有效成本', '廣告點數'],
        ['*', 88, 85, 66],
        campaigns.map((c) => [
          safeLabel(c.title),
          fmt(c.gross - c.reimbursed),
          per(c.gross - c.reimbursed, c.valid),
          fmt(c.points),
        ]),
      ),
      note('問卷淨支出和每份有效成本以問幣計算。廣告點數僅列入與該問卷連結的廣告。'),
      heading('各門市核銷'),
      ...(stores.length
        ? [
            table(
              ['門市', '核銷張數', '到店人數', '新客 / 已知', '新客占比'],
              ['*', 60, 62, 82, 60],
              stores.map((r) => [
                safeLabel(r.store, 30),
                fmt(r.redeemed),
                fmt(r.visitors),
                fmt(r.fresh) + ' / ' + fmt(r.known),
                rate(r.fresh, r.known),
              ]),
            ),
          ]
        : [{ text: '尚無門市核銷紀錄。' }]),
      note(
        '到店人數按核銷帳號去重。同一人可到訪多家門市，各列人數不可直接加總。新客占比按已登記客別的核銷筆數計算，未知客別排除。',
      ),
    ],
  };
}
export async function businessPdf(report: BusinessReport, sample = false): Promise<Buffer> {
  const pdfMake = require('pdfmake');
  const font = (style: string) =>
    path.join(__dirname, '..', '..', 'assets', 'fonts', 'NotoSansTC-' + style + '.ttf');
  pdfMake.fonts = {
    NotoTC: {
      normal: font('Regular'),
      bold: font('Bold'),
      italics: font('Regular'),
      bolditalics: font('Bold'),
    },
  };
  return pdfMake.createPdf(businessDocument(report, sample)).getBuffer();
}
