import type { QuestionOption, SurveyQuestion } from '@/hooks/use-surveys';

export const originalIndex = Symbol('originalIndex');

type Tagged = QuestionOption & { [originalIndex]?: number };

export function optionKey(o: Tagged, i: number): string | number {
  return o[originalIndex] ?? (o.id == null ? i : 'id:' + o.id);
}

function imageCapable(q: SurveyQuestion): boolean {
  if (q.type === 'single_choice') return q.config?.variant === 'image_choice';
  if (q.type === 'multiple_choice') return q.config?.variant === 'image_multi';
  return false;
}

function previousUrls(q: SurveyQuestion): unknown[] {
  const prev: unknown = q.config?.imageUrls;
  return Array.isArray(prev) ? (prev as unknown[]) : [];
}

export function withOptionImage(
  q: SurveyQuestion,
  key: string | number,
  url: string,
): SurveyQuestion {
  if (!imageCapable(q)) return q;
  const opts: QuestionOption[] = q.options ?? [];
  const matches = opts.filter((o, i) => optionKey(o as Tagged, i) === key);
  if (matches.length !== 1) return q;
  const prev = previousUrls(q);
  const imageUrls = opts.map((o, i) => {
    if (optionKey(o as Tagged, i) === key) return typeof url === 'string' ? url : '';
    const raw: unknown = prev[i];
    return typeof raw === 'string' ? raw : '';
  });
  return { ...q, config: { ...q.config, imageUrls } };
}
