import { fieldName } from '../../../../packages/shared-types/survey-fields';
import { preparingImage, customFields, invalidVector, carryOptions } from './advanced-fields';
import type { QuestionCheckboxModel } from 'survey-core';
import { applyEditorSkips } from '../../../../packages/shared-types/survey-routing';
import type { PublicSurvey } from '@/hooks/use-responses';
import { QuestionnaireModel } from './question-progress';
import { extractAnswers, quanswenToSurveyJs } from './surveyjs-adapter';

type Form = Pick<PublicSurvey, 'title' | 'description' | 'questions' | 'logicRules'>;

export function buildFillModel({ title, description, questions, logicRules }: Form) {
  const advanced=questions.filter(q=>fieldName(q.config?.variant));
  const routing=!!logicRules?.length || advanced.length>0;
  const schema = quanswenToSurveyJs({ title, description, questions, externalRouting:routing });
  if (!routing) return new QuestionnaireModel(schema);
  const ordered=[...questions].sort((a,b)=>a.sortOrder-b.sortOrder);
  const carried=advanced.filter(field=>field.config?.variant==='carry');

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
        for (const field of carried) {
          const source=ordered[Number(field.config?.sourceIndex)];
          if(!source)continue;
          const q=this.getQuestionByName(field.id) as QuestionCheckboxModel;
          const choices=carryOptions(source,field,this.getValue(source.id));
          const allowed=new Set(choices.map(o=>o.id));
          const values=Array.isArray(q.value)?q.value.filter((v:string)=>allowed.has(v)):[];
          if(q.choices.length!==choices.length || q.choices.some(o=>!allowed.has(o.value))) {
            q.choices=choices.map(o=>({value:o.id,text:o.label}));
          }
          if(q.value?.length!==values.length && (values.length || q.value?.length)) q.value=values;
        }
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
  for (const field of advanced) {
    const q=model.getQuestionByName(field.id);
    customFields.set(q,field);
    if(['cascade','allocation','price','attachment'].includes(String(field.config?.variant))) q.getTemplate=()=> 'qw-advanced';
  }
  model.onValidateQuestion.add((_, event)=>{
    const c=customFields.get(event.question)?.config;
    if(!c)return;
    if(preparingImage.has(event.question))event.error='圖片處理中，請稍後再送出。';
    const invalid=invalidVector(c,event.value);
    if(invalid)event.error=invalid;
    if(c.variant==='image_multi' && event.value?.length && (event.value.length<Number(c.minSelectedChoices??1) || event.value.length>Number(c.maxSelectedChoices??50)))event.error='請確認圖片選取數量';
  });
  model.onValueChanged.add(() => model.route());
  model.route();
  return model;
}
