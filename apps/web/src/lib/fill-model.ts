import { applyEditorSkips } from '../../../../packages/shared-types/survey-routing';
import type { PublicSurvey } from '@/hooks/use-responses';
import { QuestionnaireModel } from './question-progress';
import { extractAnswers, quanswenToSurveyJs } from './surveyjs-adapter';

type Form = Pick<PublicSurvey, 'title' | 'description' | 'questions' | 'logicRules'>;

export function buildFillModel({ title, description, questions, logicRules }: Form) {
  const schema = quanswenToSurveyJs({ title, description, questions, externalRouting: !!logicRules?.length });
  if (!logicRules?.length) return new QuestionnaireModel(schema);

  const options = questions.flatMap((q) => q.options.map((o) => ({ ...o, questionId: q.id })));
  // Bulk restore can bypass individual change events. Recalculate before
  // navigating, so a fully hidden section is never selected as the resume page.
  class ConditionalForm extends QuestionnaireModel {
    private updating = false;

    override restoreAnswers(answers: Record<string, unknown>, page?: string) {
      this.updating = true;
      try {
        this.data = answers;
      } finally {
        this.updating = false;
      }
      this.route();
      const target = page && this.visiblePages.find((p) => p.name === page);
      if (target) this.currentPage = target;
    }

    route() {
      if (this.updating) return;
      this.updating = true;
      try {
        const visible = new Set(questions.map((q) => q.id));
        const answers = extractAnswers(this.data, questions);
        applyEditorSkips(
          questions,
          new Map(answers.map((a) => [a.questionId, a])),
          options,
          visible,
          logicRules,
        );
        for (const page of this.pages) {
          const fields = page.questions.filter((q) => q.getType() !== 'html');
          const showSection = fields.some((q) => visible.has(q.name));
          for (const q of page.questions) {
            const show = q.name.endsWith('-section')
              ? showSection
              : visible.has(q.name.replace(/-video$/, ''));
            if (q.visible !== show) q.visible = show;
            // An already hidden question may still have stale data after a bulk restore.
            if (!show && q.getType() !== 'html' && q.value != null) q.clearValue();
          }
        }
      } finally {
        this.updating = false;
      }
    }
  }
  const model = new ConditionalForm(schema);
  model.onValueChanged.add(() => model.route());
  model.route();
  return model;
}
