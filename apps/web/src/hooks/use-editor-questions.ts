import { useCallback, useState, type SetStateAction } from 'react';
import type { SurveyQuestion } from './use-surveys';

// Object spreads preserve this key through edits and reordering. JSON omits it
// from draft snapshots and API requests, leaving persisted question IDs intact.
export const questionKey = Symbol('questionKey');
type EditorQuestion = SurveyQuestion & { [questionKey]?: string };

function identify(items: EditorQuestion[], next = 0) {
  const used = new Set<string>();
  const questions = items.map(question => {
    let key = question[questionKey] ?? (question.id && 'saved:' + question.id);
    // A duplicate is inserted after its source and inherits the source's key.
    if (!key || used.has(key)) key = 'local:' + next++;
    used.add(key);
    return { ...question, [questionKey]: key };
  });
  return { questions, next };
}

export function useEditorQuestions(initial: () => SurveyQuestion[] = () => []) {
  const [state, setState] = useState(() => identify(initial()));
  const setQuestions = useCallback((action: SetStateAction<SurveyQuestion[]>) => {
    setState(previous => {
      const items = typeof action === 'function' ? action(previous.questions) : action;
      return items === previous.questions ? previous : identify(items, previous.next);
    });
  }, []);
  // Multiple uploads can finish before the next render. Apply each change to
  // the latest version of its question, even if its position has changed.
  const updateQuestion = (index: number, change: SetStateAction<SurveyQuestion>) => {
    const key = state.questions[index]?.[questionKey];
    if (!key) return;
    setQuestions(items => items.map((current: EditorQuestion, sortOrder) => {
      if (current[questionKey] !== key) return current;
      const next = typeof change === 'function' ? change(current) : change;
      return { ...next, sortOrder };
    }));
  };
  return [state.questions, setQuestions, updateQuestion] as const;
}
