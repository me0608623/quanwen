import { createHash } from 'node:crypto';
import { z } from 'zod';
import { isContactField, maskIdentifiers } from '../common/pii';

const choice = z.object({
  type: z.string().optional(),
  options: z.array(z.object({ value: z.string().optional(), isOther: z.boolean().optional() })).optional(),
});
const question = z.object({
  questionId: z.string(),
  required: z.boolean().optional(),
  textQuestion: z.object({ paragraph: z.boolean().optional() }).optional(),
  rowQuestion: z.object({ title: z.string().optional() }).optional(),
  choiceQuestion: choice.optional(),
  scaleQuestion: z.object({ low: z.number().default(0), high: z.number() }).optional(),
  ratingQuestion: z.object({ ratingScaleLevel: z.number() }).optional(),
});
export const formShape = z.object({
  responderUri: z.string().url(),
  items: z.array(
    z.object({
      title: z.string().optional(),
      questionItem: z.object({ question }).optional(),
      questionGroupItem: z
        .object({ questions: z.array(question), grid: z.object({ columns: choice }).optional() })
        .optional(),
    }),
  ),
});
export type Column = {
  key: string;
  title: string;
  kind: 'single' | 'multi' | 'scale' | 'presence';
  values: string[];
  other?: boolean;
  theme?: boolean;
};
export function googleColumns(data: z.infer<typeof formShape>, code: string, themes = false) {
  const columns: Column[] = [];
  function add(q: z.infer<typeof question>, name: string, choices = q.choiceQuestion) {
    if (q.questionId === code) return;
    const title = name.trim() || '未命名題目';
    const col: Column = { key: q.questionId, title, kind: 'presence', values: [] };
    const range =
      q.scaleQuestion ?? (q.ratingQuestion && { low: 1, high: q.ratingQuestion.ratingScaleLevel });
    if (!isContactField(title)) {
      if (themes && q.textQuestion) {
        col.kind = 'multi';
        col.values = topics;
        col.theme = true;
        col.title += '（主題）';
      }
      if (
        choices?.options &&
        choices.options.length <= 100 &&
        ['RADIO', 'CHECKBOX', 'DROP_DOWN'].includes(choices.type ?? '')
      ) {
        const v = choices.options.filter((o) => !o.isOther).map((o) => o.value ?? '');
        if (v.every(Boolean) && new Set(v).size === v.length) {
          col.kind = choices.type === 'CHECKBOX' ? 'multi' : 'single';
          col.values = v;
          col.other = choices.options.some((o) => o.isOther);
        }
      } else if (
        range &&
        Number.isInteger(range.high) &&
        Number.isInteger(range.low) &&
        range.low >= 0 &&
        range.high <= 10 &&
        range.high > range.low
      ) {
        col.kind = 'scale';
        col.values = Array.from({ length: range.high - range.low + 1 }, (_, n) => String(range.low + n));
      }
    }
    columns.push(col);
  }
  for (const item of data.items) {
    if (item.questionItem) add(item.questionItem.question, item.title ?? '');
    const group = item.questionGroupItem;
    if (group)
      for (const row of group.questions)
        add(row, [item.title, row.rowQuestion?.title].filter(Boolean).join(' · '), group.grid?.columns);
  }
  return columns;
}

export const topics = ['價格', '服務', '品質', '速度', '操作體驗', '其他'];
export function classify(v: string) {
  if (!v.trim()) return [];
  const labels = [
    /價格|費用|貴|便宜|划算|折扣|定價|price/i,
    /服務|態度|店員|客服|親切|service/i,
    /品質|質感|耐用|口味|新鮮|quality/i,
    /時間|快速|太慢|等候|速度|排隊|延遲|speed/i,
    /介面|操作|流程|好用|方便|難用|功能|易用/,
  ].flatMap((pattern, i) => (pattern.test(v) ? [topics[i]] : []));
  return labels.length ? labels : ['其他'];
}
const safeLabel = (v: string) => maskIdentifiers(v.replace(/QW[A-F0-9]{24}/gi, '[識別碼]')).slice(0, 120);
type SummaryQuestion = {
  title: string;
  kind: Column['kind'];
  answered: number;
  unclassified: number;
  options: { label: string; count: number }[];
};
export type Summary = { signature: string; total: number; changed: boolean; questions: SummaryQuestion[] };
export const emptySummary = (): Summary => ({ signature: '', total: 0, changed: false, questions: [] });
export function prepare(stats: Summary, columns: Column[]) {
  // Never mix incompatible form revisions. Keep the last known counts and continue checking rewards.
  const sig = createHash('sha256').update(JSON.stringify(columns)).digest('hex');
  if (
    (stats.signature && stats.signature !== sig) ||
    columns.length > 500 ||
    columns.reduce((n, c) => n + c.values.length, 0) > 5000
  ) {
    stats.changed = true;
    return false;
  }
  stats.changed = false;
  if (!stats.total) {
    stats.signature = sig;
    stats.questions = columns.map((col) => ({
      title: safeLabel(col.title),
      kind: col.kind,
      answered: 0,
      unclassified: 0,
      options: [...col.values.map(safeLabel), ...(col.other ? ['其他（自填）'] : [])].map((label) => ({
        label,
        count: 0,
      })),
    }));
  }
  return true;
}
const text = z.object({ textAnswers: z.object({ answers: z.array(z.object({ value: z.string() })) }) });
const files = z.object({ fileUploadAnswers: z.object({ answers: z.array(z.unknown()).min(1) }) });
export function readValues(columns: Column[], answers: Record<string, unknown> = {}) {
  return columns.map(({ key, kind, theme }) => {
    const v = answers[key];
    const a = text.safeParse(v);
    if (!a.success) return kind === 'presence' && files.safeParse(v).success ? ['1'] : [];
    const values = a.data.textAnswers.answers.map((item) => item.value).filter((s) => s.trim().length > 0);
    if (theme) return classify(values.join(' '));
    return kind === 'presence' && values.length ? ['1'] : values;
  });
}
export function tally(stats: Summary, columns: Column[], values: string[][]) {
  stats.total++;
  columns.forEach((col, i) => {
    const q = stats.questions[i],
      picked = values[i];
    if (!picked?.length) return;
    q.answered++;
    if (q.kind === 'presence') return;
    const indices = new Set(
      picked.map((v) => {
        const idx = col.values.indexOf(v);
        return idx < 0 && col.other ? col.values.length : idx;
      }),
    );
    if (indices.has(-1) || (col.kind !== 'multi' && indices.size !== 1)) {
      q.unclassified++;
      return;
    }
    for (const n of indices) q.options[n].count++;
  });
}

export function report({ total, changed, questions }: Summary) {
  return {
    total,
    changed,
    questions: questions.map((q, i) => {
      const n = q.answered - q.unclassified;
      return {
        ...q,
        number: i + 1,
        missing: total - q.answered,
        average:
          q.kind === 'scale' && n
            ? Number((q.options.reduce((s, o) => s + Number(o.label) * o.count, 0) / n).toFixed(2))
            : null,
        options: q.options.map((o) => ({
          ...o,
          percent: q.answered ? Number(((o.count * 100) / q.answered).toFixed(1)) : null,
        })),
      };
    }),
  };
}
