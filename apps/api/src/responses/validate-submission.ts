import { BadRequestException } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import type { AppDb } from '../db';
import { questionOptions, type SurveyLogicRule } from '../db/schema';
import { scaleBounds } from '../surveys/scale';
import { hasMatrixSelection } from './matrix-stats';
import { validateAnswerFormat } from './answer-format';
import { sanitizeProof } from '../mutual/proof-image';
import { applyEditorSkips, needsOptionLabels } from './editor-skip';
import type { AnswerDto } from './dto/submit-response.dto';

type Question = { id: string; sortOrder: number; type: string; config: unknown; isRequired: boolean };

type AnswerValue = {
  textAnswer?: string | null;
  ratingValue?: number | null;
  selectedOptionIds?: unknown;
};

function hasAnswerValue(questionType: string, answer?: AnswerValue): boolean {
  if (!answer) return false;
  if (questionType === 'matrix' && answer.textAnswer) {
    try { return hasMatrixSelection(JSON.parse(answer.textAnswer)); }
    catch { return false; }
  }
  if (questionType === 'rating') return typeof answer.ratingValue === 'number';
  if (questionType === 'single_choice' || questionType === 'multiple_choice') {
    return Array.isArray(answer.selectedOptionIds) && answer.selectedOptionIds.length > 0;
  }
  return typeof answer.textAnswer === 'string' && answer.textAnswer.trim().length > 0;
}

// The DTO and stored rows have different nullability. Both phases must use
// the same denominator and never mark an omitted optional item as a failure.
export function qualityQuestionIds(
  questions: Question[],
  visible: Set<string>,
  answers: Array<AnswerValue & { questionId: string }>,
): Set<string> {
  const byId = new Map(answers.map(a => [a.questionId, a]));
  return new Set(questions.filter(q => visible.has(q.id) &&
    (q.isRequired || hasAnswerValue(q.type, byId.get(q.id)))).map(q => q.id));
}

// Both standard and mutual forms apply the two rule formats before required checks.
export async function validateSubmission(db: AppDb, surveyQRows: Question[], answers: AnswerDto[],
  loadedOptions?: Array<Pick<typeof questionOptions.$inferSelect, 'id' | 'questionId' | 'label'>>) {
  // Validate that every submitted questionId belongs to this survey.
  // Without this check, a user could submit questionIds from other surveys,
  // corrupting analytics without a DB-level error.
  const validQuestionIds = new Set(surveyQRows.map((q) => q.id));
  const invalidIds = answers
    .filter((a) => a.questionId && !validQuestionIds.has(a.questionId))
    .map((a) => a.questionId);
  if (invalidIds.length > 0) {
    throw new BadRequestException('填答包含不屬於此問卷的題目');
  }
  if (new Set(answers.map((answer) => answer.questionId)).size !== answers.length) {
    throw new BadRequestException('同一題目只能提交一份答案');
  }
  const questionsById = new Map(surveyQRows.map((question) => [question.id, question]));
  for (const answer of answers) {
    if (answer.ratingValue === undefined) continue;
    const question = questionsById.get(answer.questionId)!;
    if (question.type !== 'rating') {
      throw new BadRequestException('只有評分題可以提交評分答案');
    }
    const config = typeof question.config === 'object' && question.config !== null && !Array.isArray(question.config)
      ? question.config as Record<string, unknown>
      : {};
    const { min, max, step } = scaleBounds(config);
    if ((answer.ratingValue - min) % step !== 0) throw new BadRequestException('評分答案不符合設定的間距');
    if (answer.ratingValue < min || answer.ratingValue > max) {
      throw new BadRequestException(`評分答案必須介於 ${min} 至 ${max} 之間`);
    }
  }
  for (const a of answers) {
    const cfg = questionsById.get(a.questionId)?.config as {variant?:string}|null;
    if (a.textAnswer && cfg?.variant !== 'attachment' && a.textAnswer.length > 5000)
      throw new BadRequestException('文字回答過長');
  }
  const choiceIds = answers.filter(a => a.selectedOptionIds?.length).map(a => a.questionId);
  const carry = surveyQRows.some(q=>(q.config as {variant?:string})?.variant==='carry');
  const labels = new Map<string,string>();
  const optionOrder = new Map<string, string[]>();
  if (choiceIds.length) {
    const optionRows = loadedOptions ?? await db
      .select({ id: questionOptions.id, questionId: questionOptions.questionId, label: questionOptions.label })
      .from(questionOptions)
      .where(inArray(questionOptions.questionId, choiceIds)).orderBy(questionOptions.sortOrder, questionOptions.id);
    for (const option of optionRows) {
      if (carry) labels.set(option.id,option.label.trim());
      const list = optionOrder.get(option.questionId) ?? [];
      list.push(option.id);
      optionOrder.set(option.questionId, list);
    }
    const optionQuestionIds = new Map(optionRows.map((option) => [option.id, option.questionId]));
    for (const answer of answers) {
      if (!answer.selectedOptionIds?.length) continue;
      const question = questionsById.get(answer.questionId)!;
      if (question.type !== 'single_choice' && question.type !== 'multiple_choice') {
        throw new BadRequestException('只有選擇題可以提交選項答案');
      }
      if (question.type === 'multiple_choice') {
        const { minSelectedChoices: min, maxSelectedChoices: max } = (question.config ?? {}) as Record<string, unknown>;
        if ((question.config as { variant?: string })?.variant === 'ranking' &&
            answer.selectedOptionIds.length !== optionRows.filter(o => o.questionId === question.id).length)
          throw new BadRequestException('排序題請排列全部選項');
        if (typeof min === 'number' && answer.selectedOptionIds.length < min)
          throw new BadRequestException('多選題至少須選 ' + min + ' 項');
        if (typeof max === 'number' && answer.selectedOptionIds.length > max)
          throw new BadRequestException('多選題最多可選 ' + max + ' 項');
      }
      if (question.type === 'single_choice' && answer.selectedOptionIds.length !== 1) {
        throw new BadRequestException('單選題只能提交一個選項');
      }
      const config = typeof question.config === 'object' && question.config !== null && !Array.isArray(question.config)
        ? question.config as Record<string, unknown>
        : {};
      if (
        question.type === 'single_choice'
        && config.variant === 'yes_no'
        && answer.selectedOptionIds.every((optionId) => optionId === 'yes' || optionId === 'no')
      ) {
        continue;
      }
      if (
        new Set(answer.selectedOptionIds).size !== answer.selectedOptionIds.length
        || answer.selectedOptionIds.some((optionId) => optionQuestionIds.get(optionId) !== answer.questionId)
      ) {
        throw new BadRequestException('選項答案不屬於對應題目');
      }
    }
  }

  const answersByQuestionId = new Map(answers.map(answer => [answer.questionId, answer]));
  const visibleIds = new Set(validQuestionIds);
  async function visibleAnswers(logicRules: SurveyLogicRule[] = []) {
    const labelSources = surveyQRows.filter(needsOptionLabels).map(q => q.id);
    const options = labelSources.length ? loadedOptions ?? await db
      .select({ id: questionOptions.id, questionId: questionOptions.questionId, label: questionOptions.label })
      .from(questionOptions)
      .where(inArray(questionOptions.questionId, labelSources)) : [];
    applyEditorSkips(surveyQRows, answersByQuestionId, options, visibleIds, logicRules);
    if (answers.some(a => !visibleIds.has(a.questionId)
      && hasAnswerValue(questionsById.get(a.questionId)!.type, a))) {
      throw new BadRequestException('填答包含了依據跳題邏輯應被隱藏的題目');
    }
    if (surveyQRows.some(q => visibleIds.has(q.id) && q.isRequired
      && !hasAnswerValue(q.type, answersByQuestionId.get(q.id)))) {
      throw new BadRequestException('尚有必填題目未作答');
    }
    const visible = answers.filter(a => visibleIds.has(a.questionId));
    for (const answer of visible) {
      const q = questionsById.get(answer.questionId)!;
      const cfg = q.config as {variant?:string; sourceIndex?:number}|null;
      if (cfg?.variant==='carry' && answer.selectedOptionIds?.length) {
        const source = [...surveyQRows].sort((a,b)=>a.sortOrder-b.sortOrder)[cfg.sourceIndex ?? -1];
        const allowed = new Set(answersByQuestionId.get(source?.id)?.selectedOptionIds?.map(id=>labels.get(id)));
        if (answer.selectedOptionIds.some(id=>!labels.has(id)||!allowed.has(labels.get(id))))
          throw new BadRequestException('只能核選前題已選項目');
      }
      if (cfg?.variant==='attachment' && answer.textAnswer) {
        if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(answer.textAnswer) || answer.textAnswer.length>40000)
          throw new BadRequestException('請重新選擇圖片檔案');
        const bytes = Buffer.from(answer.textAnswer.split(',')[1],'base64');
        if (bytes[0]!==255 || bytes[1]!==216) throw new BadRequestException('圖片格式不符');
        const clean = await sanitizeProof(bytes);
        answer.textAnswer='data:image/webp;base64,'+clean.toString('base64');
      }
      validateAnswerFormat(q, answer.textAnswer);
    }
    // Do not persist an empty optional grid as a response, including on mutual forms.
    const answered = visible.filter(a => questionsById.get(a.questionId)!.type !== 'matrix' || hasAnswerValue('matrix', a));
    if (!answered.some(a => hasAnswerValue(questionsById.get(a.questionId)!.type, a))) {
      throw new BadRequestException('請至少回答一題再送出');
    }
    return answered;
  }
  return { questionsById, visibleIds, visibleAnswers, optionOrder };
}
