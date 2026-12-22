import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  Table,
  TableRow,
  TableCell,
  WidthType,
} from 'docx';
import { detailLines } from './research-six';
import { scopeNames, type Study } from './study';
import { interpret, type VerifiedAdvice } from './interpret';

export async function wordFile(
  { data: d, title }: Study,
  lines: string[],
  style: 'academic' | 'business',
  advice?: VerifiedAdvice,
) {
  const lead = interpret(d),
    academic = style === 'academic';
  const header = (text: string) =>
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      keepNext: true,
      spacing: { before: 300, after: 100 },
      children: [new TextRun({ text, color: '255E55', bold: true, size: 28 })],
    });
  const para = (text: string) =>
    new Paragraph({
      spacing: { after: 120, line: 335 },
      children: [new TextRun({ text, size: 22, color: '2F3D42' })],
    });
  const table = (rows: string[][]) =>
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: rows.map(
        (row, i) =>
          new TableRow({
            tableHeader: i === 0,
            children: row.map(
              (text) =>
                new TableCell({
                  shading: { fill: i === 0 ? 'DBE9E1' : i % 2 ? 'FAF8F3' : 'FFFFFF' },
                  children: [para(text)],
                }),
            ),
          }),
      ),
    });
  const content: (Paragraph | Table)[] = [
    para('券問 QuanWen  /  ' + (academic ? '學術研究報告' : '企業決策摘要')),
    new Paragraph({ text: title, heading: HeadingLevel.TITLE }),
    para(scopeNames[d.scope] + '  ·  ' + d.total + ' 份  /  資料版本 ' + d.revision.slice(0, 12)),
    header(academic ? '研究結果' : '建議與行動'),
    para(academic ? lead.academic : lead.business),
    header('樣本組成與限制'),
    para(
      `全部來源 ${d.counts.all} 份，券問媒合 ${d.counts.matched} 份，核對有效 ${d.counts.valid} 份。有效樣本包含在媒合樣本內，媒合樣本包含在全部來源內。`,
    ),
    para(lead.bias),
    ...lead.warnings.map(para),
  ];
  content.push(
    header(academic ? '研究設計與估計' : '受眾與問卷品質'),
    ...detailLines(d.analysis, academic).map(para),
  );
  if (d.balance)
    content.push(
      table([
        ['Q' + d.balance.question, '樣本 %', d.balance.baseline + ' %', '相差百分點'],
        ...d.balance.rows.map((r) => [
          r.label,
          ...[r.actual, r.target, r.gap].map((v) => (v === null ? '—' : String(v))),
        ]),
      ]),
    );
  content.push(header('統計明細'), ...(academic ? [] : [para(lead.academic)]), ...lines.map(para));
  const c = d.cross;
  if (c && d.questions[c.y - 1].options.length <= 6)
    content.push(
      table([
        ['Q' + c.x + ' / Q' + c.y, '人數', ...d.questions[c.y - 1].options.map((o) => o.label)],
        ...c.matrix.map((row, i) => [
          d.questions[c.x - 1].options[i].label,
          String(c.totals[i]),
          ...row.map(String),
        ]),
      ]),
    );
  if (advice) {
    content.push(
      header(advice.model === 'local' ? '本地摘要' : 'AI 洞察 · ' + advice.model),
      para('題號與數字來自同一統計版本。' + (advice.reason ?? '')),
    );
    for (const a of advice.items)
      content.push(para('Q' + a.number + ' ' + a.title + '　' + a.evidence), para(a.action));
  }
  content.push(header('逐題統計'), para('百分比依各題作答人數計算。複選與主題可重複計數。未填包含未顯示。'));
  for (const q of d.questions) {
    content.push(
      para(
        `Q${q.number}  ${q.title}　已答 ${q.answered}，未填 ${q.missing}，未分類 ${q.unclassified}` +
          (q.average === null ? '' : '，平均 ' + q.average + ' 分'),
      ),
    );
    if (q.options.length)
      content.push(
        para(
          q.options
            .map(
              (o) => o.label + ' ' + o.count + ' 人（' + (o.percent == null ? '—' : o.percent + '%') + '）',
            )
            .join('　'),
        ),
      );
  }
  return Packer.toBuffer(new Document({ creator: '券問 QuanWen', title, sections: [{ children: content }] }));
}
