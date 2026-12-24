/**
 * Client-side survey completeness checks for create/edit/publish.
 * Messages are Traditional Chinese for surveyor-facing UX.
 */

import {fieldError,metricRule} from '../../../../packages/shared-types/survey-fields';
import { MAX_SURVEY_QUESTIONS } from './editor-order';

export type SurveyQuestionLike = {
  type: string;
  title: string;
  options?: Array<{ label: string; id?: string }>;
  config?: Record<string, unknown> | null;
};

export type CompletenessIssue = {
  path: string;
  message: string;
  questionIndex?: number;
};

function matrixParts(config?: Record<string, unknown> | null): { rows: string[]; columns: string[] } {
  const matrix = (config?.matrix ?? {}) as { rows?: string[]; columns?: string[] };
  return {
    rows: Array.isArray(matrix.rows) ? matrix.rows : [],
    columns: Array.isArray(matrix.columns) ? matrix.columns : [],
  };
}

/** Validate questions for save (aligns with API Zod: title/option labels non-empty). */
export function validateSurveyQuestions(questions: SurveyQuestionLike[]): CompletenessIssue[] {
  const issues: CompletenessIssue[] = [];

  if (questions.length > MAX_SURVEY_QUESTIONS) issues.push({ path: 'questions', message: '問卷最多可建立 ' + MAX_SURVEY_QUESTIONS + ' 題' });
  questions.forEach((q, i) => {
    const n = i + 1;
    const warn = (detail: string) => issues.push({ path: 'questions.' + i + '.config', questionIndex: i, message: '第 ' + n + ' 題' + detail });
    const c = q.config ?? {};
    const issue = fieldError(q,i,questions);
    if (issue) warn(issue);
    if (c.variant === 'image_choice' || c.variant === 'image_multi') {
      const urls = c.imageUrls;
      if (c.variant === 'image_choice' && q.type !== 'single_choice') {
        warn('圖片題型與選項不相符');
      } else if (c.variant === 'image_multi' && q.type !== 'multiple_choice') {
        warn('圖片題型與選項不相符');
      } else if (!Array.isArray(urls) || urls.length !== (q.options ?? []).length) {
        warn('選項和圖片數量須一致');
      }
      q.options?.forEach((_, index) => {
        const url = Array.isArray(urls) ? urls[index] : undefined;
        if (typeof url !== 'string' || url.length > 2048 ||
            !(/^\/uploads\/[\w-]+\.(jpe?g|png|gif|webp|svg)$/i.test(url) ||
              (/^https:\/\/[^\s\\]+$/i.test(url) && URL.canParse(url)))) warn('選項 ' + (index + 1) + ' 請上傳圖片或填入 HTTPS 圖片網址');
      });
    }
    if (c.variant === 'slider') {
      const { scaleStart: min, maxRating: max, step } = c;
      if (typeof min !== 'number' || typeof max !== 'number' || typeof step !== 'number' ||
          ![min, max, step].every(Number.isInteger) || min < 0 || max > 100 || max <= min || step < 1 || (max - min) % step !== 0)
        warn('請設定 0 至 100 內的整數範圍，間距必須能整除範圍');
    } else if (q.type === 'rating' && c.maxRating !== undefined && (!Number.isInteger(c.maxRating) ||
      Number(c.maxRating) < 2 || Number(c.maxRating) > 10)) warn('評分上限應為 2 至 10 的整數');
    if (c.sectionBreak && !(c.sectionBreak as { name?: string }).name?.trim()) warn('請填寫頁面標題');
    if (q.type === 'text') {
      if (typeof c.minValue === 'number' && typeof c.maxValue === 'number' && c.minValue > c.maxValue) warn('最小值不可超過最大值');
      if (typeof c.maxLength === 'number' && (!Number.isInteger(c.maxLength) || c.maxLength < 1 || c.maxLength > 5000)) warn('字數上限應為 1 至 5000');
    }
    if (Array.isArray(c.skipLogic)) for (const rule of c.skipLogic) {
      if (q.type==='text' && !metricRule(c,rule)) warn('請確認跳題項目與門檻');
      if (!rule.skipToEnd && (!Number.isInteger(rule.skipToQuestionIndex) || rule.skipToQuestionIndex <= i || rule.skipToQuestionIndex >= questions.length))
        warn('請在邏輯頁籤重新選擇後續跳題目標');
      if (q.type === 'rating' && (!Number.isInteger(rule.selectedRating) || rule.selectedRating < Number(c.scaleStart ?? 1) || rule.selectedRating > Number(c.maxRating ?? 5))) warn('跳題分數超出量表範圍');
      if (c.variant === 'slider' && rule.ratingOperator === 'eq' &&
        (rule.selectedRating - Number(c.scaleStart)) % Number(c.step) !== 0) warn('跳題分數需符合滑桿間距');
      if (q.type.endsWith('_choice')) {
        // Match the API and SurveyJS. A reused label cannot repair a deleted option ID.
        const fixedChoice = c.variant === 'yes_no' && ['yes', 'no'].includes(rule.selectedOptionId);
        const found = q.options?.some((o, j) => rule.selectedOptionId
          ? (o.id ?? 'option-' + j) === rule.selectedOptionId
          : rule.selectedOptionLabel === o.label);
        if (!fixedChoice && !found) warn('請重新選擇跳題選項');
      }
    }
    if (!q.title.trim()) {
      issues.push({
        path: `questions.${i}.title`,
        message: `第 ${n} 題尚未填寫題目標題`,
        questionIndex: i,
      });
    }

    // Imported yes/no questions may rely entirely on the built-in yes and no values.
    if ((q.type === 'single_choice' && c.variant !== 'yes_no') || q.type === 'multiple_choice') {
      const opts = q.options ?? [];
      if (q.type === 'multiple_choice') {
        const min = q.config?.minSelectedChoices ?? 1;
        const max = q.config?.maxSelectedChoices ?? opts.length;
        if (opts.length >= 2 && (typeof min !== 'number' || typeof max !== 'number'
          || !Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max > opts.length || min > max)) {
          issues.push({ path: 'questions.' + i + '.config', questionIndex: i,
            message: '第 ' + n + ' 題請確認選取數量，最少不得超過最多，且須介於 1 至 ' + opts.length + ' 項' });
        }
      }
      if (opts.length > 50) warn('最多可設定 50 個選項');
      if (new Set(opts.map(o => o.label.trim()).filter(Boolean)).size < opts.filter(o => o.label.trim()).length) warn('選項不可重複');
      if (opts.length < 2) {
        issues.push({
          path: `questions.${i}.options`,
          message: `第 ${n} 題（選擇題）至少需要 2 個選項`,
          questionIndex: i,
        });
      }
      opts.forEach((o, oi) => {
        if (!o.label.trim()) {
          issues.push({
            path: `questions.${i}.options.${oi}`,
            message: `第 ${n} 題的選項 ${oi + 1} 尚未填寫文字`,
            questionIndex: i,
          });
        }
      });
    }

    if (q.type === 'matrix') {
      const { rows, columns } = matrixParts(q.config);
      const filledRows = rows.filter((r) => r.trim());
      const filledCols = columns.filter((c) => c.trim());
      if ([filledRows, filledCols].some(list => new Set(list.map(v => v.trim())).size !== list.length)) warn('矩陣的列與欄不可有重複名稱');
      if (filledRows.length < 1) {
        issues.push({
          path: `questions.${i}.matrix.rows`,
          message: `第 ${n} 題（矩陣）至少需要 1 個陳述／子題`,
          questionIndex: i,
        });
      }
      if (filledCols.length < 2) {
        issues.push({
          path: `questions.${i}.matrix.columns`,
          message: `第 ${n} 題（矩陣）至少需要 2 個量表選項`,
          questionIndex: i,
        });
      }
      rows.forEach((r, ri) => {
        if (!r.trim()) {
          issues.push({
            path: `questions.${i}.matrix.rows.${ri}`,
            message: `第 ${n} 題的陳述 ${ri + 1} 尚未填寫`,
            questionIndex: i,
          });
        }
      });
      columns.forEach((c, ci) => {
        if (!c.trim()) {
          issues.push({
            path: `questions.${i}.matrix.columns.${ci}`,
            message: `第 ${n} 題的量表選項 ${ci + 1} 尚未填寫`,
            questionIndex: i,
          });
        }
      });
    }
  });

  return issues;
}

/** Extra checks before publish (title + at least one question unless external). */
export function validateSurveyForPublish(input: {
  title: string;
  questions: SurveyQuestionLike[];
  isExternal?: boolean;
}): CompletenessIssue[] {
  const issues: CompletenessIssue[] = [];

  if (!input.title.trim()) {
    issues.push({ path: 'title', message: '請填寫問卷標題後再發布' });
  }

  if (input.isExternal) return issues;

  if (input.questions.length === 0) {
    issues.push({ path: 'questions', message: '問卷至少需要一道題目才能發布' });
    return issues;
  }

  issues.push(...validateSurveyQuestions(input.questions));
  return issues;
}

export function firstCompletenessMessage(issues: CompletenessIssue[]): string | null {
  return issues[0]?.message ?? null;
}
