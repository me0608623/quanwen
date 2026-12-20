import { scaleBounds } from '../surveys/scale';
import type { AnswerDto } from './dto/submit-response.dto';

export const STRAIGHT_LINE = '多題或矩陣各列選擇相同位置，請人工複核';
type Question = { id: string; type: string; config: unknown };
const record = (v: unknown): v is Record<string,unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// A pattern is only a reason for review. It never adds penalty points.
export function straightLine(questions: Map<string,Question>, answers: AnswerDto[], options: Map<string,string[]>) {
  const groups = new Map<string,string[]>();
  for (const a of answers) {
    const q = questions.get(a.questionId);
    if (!q) continue;
    const cfg = record(q.config) ? q.config : {};
    let group: string, selected: string;
    if (q.type === 'matrix' && a.textAnswer) {
      let rows: unknown;
      try { rows = JSON.parse(a.textAnswer); } catch { continue; }
      if (!record(rows)) continue;
      const marks = Object.values(rows).flatMap(row => {
        if (typeof row === 'string') return row.trim() ? [JSON.stringify([row])] : [];
        if (!record(row)) return [];
        const cols = Object.keys(row).filter(key => row[key] === true).sort();
        return cols.length ? [JSON.stringify(cols)] : [];
      });
      if (marks.length >= 4 && new Set(marks).size === 1) return true;
      continue;
    } else if (q.type === 'rating' && a.ratingValue != null) {
      const { min,max,step } = scaleBounds(cfg);
      group = ['rating', min,max,step].join('/');
      selected = String(a.ratingValue);
    } else if (a.selectedOptionIds?.length && cfg.variant !== 'ranking') {
      const list = options.get(q.id);
      if (!list || list.length < 2 || a.selectedOptionIds.length >= list.length) continue;
      const indices = a.selectedOptionIds.map(id => list.indexOf(id)).sort();
      if (indices.includes(-1)) continue;
      // A shared display seed only produces the same permutation for the
      // same option count and shuffle mode. Two choices with the last fixed
      // always stay in their original order.
      const mode = cfg.shuffleOption === 'all' ? 'all'
        : cfg.shuffleOption === 'exceptLast' && list.length > 2 ? 'exceptLast' : 'none';
      group = [q.type, list.length, mode].join('/');
      selected = indices.join(',');
    } else continue;
    const values = groups.get(group) ?? [];
    values.push(selected);
    groups.set(group, values);
  }
  return [...groups.values()].some(values => values.length >= 5 && new Set(values).size === 1);
}
