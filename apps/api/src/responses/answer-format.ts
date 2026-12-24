import { metricLabels, parseVector } from '../../../../packages/shared-types/survey-fields';
import { BadRequestException } from '@nestjs/common';

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function validateAnswerFormat(
  question: { type: string; config: unknown; isRequired: boolean },
  text?: string,
) {
  if (!text?.trim()) return; // The visible-required check handles empty answers.
  const config = object(question.config) ? question.config : {};
  if (question.type === 'text') {
    if (metricLabels(config).length && !parseVector(config, text))
      throw new BadRequestException('請確認分配總和或價格順序');
    if (typeof config.maxLength === 'number' && text.length > config.maxLength)
      throw new BadRequestException('回答超過字數上限');
    if (config.inputType === 'numeric') {
      const n = Number(text);
      if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text) || !Number.isFinite(n)
        || (typeof config.minValue === 'number' && n < config.minValue)
        || (typeof config.maxValue === 'number' && n > config.maxValue))
        throw new BadRequestException('請輸入符合範圍的數字');
    }
    if (config.inputType === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(text)
      || !Number.isFinite(Date.parse(text)) || new Date(text).toISOString().slice(0, 10) !== text))
      throw new BadRequestException('請輸入有效日期');
    if (config.inputType === 'time' && !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(text))
      throw new BadRequestException('請輸入有效時間');
  }
  if (question.type !== 'matrix' || !object(config.matrix)) return;
  const { rows, columns, multiple } = config.matrix;
  if (!Array.isArray(rows) || !Array.isArray(columns) || !rows.length || !columns.length) return;
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new BadRequestException('矩陣格式有誤'); }
  if (!object(data) || Object.keys(data).some(key => !rows.includes(key))) throw new BadRequestException('矩陣列有誤');
  for (const row of rows) {
    const value = Object.prototype.hasOwnProperty.call(data, row) ? data[row] : undefined;
    if (value === undefined && !question.isRequired) continue;
    if (!multiple && !columns.includes(value)) throw new BadRequestException('請確認矩陣每列的選項');
    if (multiple && (!object(value) || Object.entries(value).some(([key, v]) => !columns.includes(key) || typeof v !== 'boolean')
      || (question.isRequired && !Object.values(value).includes(true))))
      throw new BadRequestException('複選矩陣每列至少須選一項');
  }
}
