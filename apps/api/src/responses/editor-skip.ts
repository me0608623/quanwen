export { applyEditorSkips, needsOptionLabels } from '../../../../packages/shared-types/survey-routing';
import type { SurveyLogicRule } from '../db/schema';
import type { BranchRule } from '../../../../packages/shared-types/survey-routing';

// Only return fields needed for routing. No raw SQL rows, question config or answer keys.
export function respondentRules(rules: SurveyLogicRule[]): BranchRule[] {
  return rules.map(({ triggerQuestionId, targetQuestionId, condition, value, action, sortOrder }) => ({
    triggerQuestionId, targetQuestionId, condition, action, sortOrder,
    value: condition === 'is_empty' || condition === 'is_not_empty' ? null : value,
  }));
}
