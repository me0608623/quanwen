export interface BranchRule {
  triggerQuestionId: string;
  targetQuestionId: string;
  condition:
    | 'eq'
    | 'neq'
    | 'gt'
    | 'gte'
    | 'lt'
    | 'lte'
    | 'contains'
    | 'not_contains'
    | 'is_empty'
    | 'is_not_empty';
  value: string | null;
  action: 'skip' | 'hide' | 'show';
  sortOrder: number;
}
export type Question = { id: string; type: string; config?: unknown; sortOrder: number };
export type Answer = { textAnswer?: string | null; selectedOptionIds?: string[]; ratingValue?: number };
export type Option = { id: string; questionId: string; label: string };
export function needsOptionLabels(question: Question): boolean;
export function applyEditorSkips(
  questions: Question[],
  answers: Map<string, Answer>,
  options: Option[],
  visible: Set<string>,
  logicRules?: BranchRule[],
  encryptedTriggers?: Set<string>,
  skipped?: Set<string>,
): void;
