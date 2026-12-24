import type { SurveyModel } from 'survey-core';
import { isQuestionAnswered } from './question-progress';

export function findRequired(model: SurveyModel) {
  const next = model.getAllQuestions(true).find(q =>
    q.getType() !== 'html' && q.isRequired && !isQuestionAnswered(q));
  if (next) focusQuestion(model, next.name);
}

export function focusQuestion(model: SurveyModel, name: string, onFocus?: (name: string) => void) {
  const q = model.getQuestionByName(name);
  if (!q || !q.isVisible) return;
  const page = model.getPageByQuestion(q);
  if (page && page !== model.currentPage) {
    // Respect validation on every intervening page.
    const target = model.visiblePages.indexOf(page);
    if (target < 0) return;
    while (model.currentPageNo > target) {
      const before = model.currentPageNo;
      model.prevPage();
      if (model.currentPageNo >= before) return;
    }
    while (model.currentPageNo < target) {
      const before = model.currentPageNo;
      if (!model.nextPage() || model.currentPageNo <= before) return;
    }
  }
  // SurveyJS may consider an input under the fixed mobile bar visible.
  // Focus without choosing an option, then align the whole question.
  const focus = () => {
    if (!q.isVisible || page !== model.currentPage) return;
    const root = document.getElementById(q.id);
    if (!root?.isConnected) return;
    q.focus(false, true);
    if (!root.contains(document.activeElement)) {
      root.querySelector<HTMLElement>('select:enabled, input:enabled:not([type="hidden"]), textarea:enabled, button:enabled')?.focus({ preventScroll: true });
    }
    root.scrollIntoView?.({ block: 'start', behavior: 'instant' });
    onFocus?.(name);
  };
  if (document.getElementById(q.id)) focus();
  else requestAnimationFrame(focus);
}
