import { hasMatrixSelection } from './matrix-stats';
import { applyEditorSkips } from './editor-skip';
import { looksEncryptedCipher } from '../common/crypto.service';
import type { SurveyLogicRule } from '../db/schema';
import type { Answer, Option, Question } from '../../../../packages/shared-types/survey-routing';

type Saved = {
  responseId: string;
  questionId: string;
  ratingValue: number | null;
  selectedOptionIds: unknown;
  textAnswer: string | null;
};

// Reconstruct only exposure, never decrypt answers. An empty submitted form also
// participates in is_empty/show rules. Do not guess a branch behind ciphertext.
export function questionCoverage(
  questions: Question[],
  options: Option[],
  rules: SurveyLogicRule[],
  responseIds: string[],
  answers: Saved[],
) {
  const skipped = new Map<string, number>();
  const uncertain = new Map<string, number>();
  const filled = new Map<string, number>();
  const byPerson = new Map<string, Map<string, Answer>>();
  const routed = rules.length > 0 || questions.some((q) => (q.config as { skipLogic?: unknown })?.skipLogic || (q.config as {variant?:string})?.variant==='carry');
  const types = new Map(questions.map((q) => [q.id, q.type]));
  for (const a of answers) {
    const choices = Array.isArray(a.selectedOptionIds) ? a.selectedOptionIds : [];
    const type = types.get(a.questionId);
    const present =
      type === 'rating'
        ? a.ratingValue != null
        : type === 'text' || type === 'matrix'
          ? !!a.textAnswer?.trim()
          : choices.length > 0;
    if (!present) continue;
    if (type === 'matrix') {
      try {
        if (!hasMatrixSelection(JSON.parse(a.textAnswer!))) continue;
      } catch {
        /* A malformed non-empty answer is counted as invalid. */
      }
    }
    filled.set(a.questionId, (filled.get(a.questionId) ?? 0) + 1);
    if (!routed) continue;
    const row = byPerson.get(a.responseId) ?? new Map<string, Answer>();
    row.set(a.questionId, {
      ratingValue: a.ratingValue ?? undefined,
      textAnswer: a.textAnswer,
      selectedOptionIds: choices,
    });
    byPerson.set(a.responseId, row);
  }
  if (routed)
    for (const id of responseIds) {
      const row = byPerson.get(id) ?? new Map<string, Answer>();
      const opaque = new Set(
        [...row].filter(([, a]) => looksEncryptedCipher(a.textAnswer ?? null)).map(([key]) => key),
      );
      const visible = new Set(types.keys());
      applyEditorSkips(questions, row, options, visible, rules, opaque);
      const alternate = opaque.size ? new Set(types.keys()) : visible;
      if (opaque.size) {
        applyEditorSkips(
          questions,
          row,
          options,
          alternate,
          rules.filter((r) => !opaque.has(r.triggerQuestionId)),
        );
      }
      for (const q of questions) {
        if (row.has(q.id)) continue;
        if (visible.has(q.id) !== alternate.has(q.id)) uncertain.set(q.id, (uncertain.get(q.id) ?? 0) + 1);
        else if (!visible.has(q.id)) skipped.set(q.id, (skipped.get(q.id) ?? 0) + 1);
      }
    }
  return (id: string, valid: number) => {
    const skippedCount = skipped.get(id) ?? 0;
    const unknownCount = uncertain.get(id) ?? 0;
    const invalidCount = Math.max(0, (filled.get(id) ?? 0) - valid);
    const eligibleCount = responseIds.length - skippedCount - unknownCount;
    return {
      eligibleCount,
      skippedCount,
      unknownCount,
      invalidCount,
      blankCount: Math.max(0, eligibleCount - valid - invalidCount),
    };
  };
}
