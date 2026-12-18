import { Model } from 'survey-core';

// SurveyJS normally counts every cell in a multi-select matrix separately.
// Count the same visible top-level questions as the respondent sidebar.
export class QuestionnaireModel extends Model {
  override getProgressInfo() {
    const fields = this.getAllQuestions(true).filter(q => q.getType() !== 'html');
    const answered = fields.filter(q => !q.isEmpty());
    return {
      questionCount: fields.length,
      answeredQuestionCount: answered.length,
      requiredQuestionCount: fields.filter(q => q.isRequired).length,
      requiredAnsweredQuestionCount: answered.filter(q => q.isRequired).length,
    };
  }
}
