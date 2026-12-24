export function findOtherOption<T extends { label: string }>(
  options: T[],
  variant?: unknown,
): T | undefined {
  const excluded = new Set([
    'image_choice',
    'image_multi',
    'carry',
    'ranking',
    'cascade',
    'yes_no',
  ]);
  if (typeof variant === 'string' && excluded.has(variant)) return undefined;
  const pattern = /^\s*(?:其他|其它)\s*(?:\([^)]*\)|（[^）]*）)?\s*[:：]?\s*$/;
  for (const option of options) {
    if (pattern.test(option.label)) return option;
  }
  return undefined;
}

export function imageChoiceError(
  config: Record<string, unknown>,
  value: unknown,
): string | undefined {
  if (config.variant !== 'image_multi') return undefined;
  const isEmpty =
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0);
  if (isEmpty) return undefined;

  const min = typeof config['minSelectedChoices'] === 'number' ? config['minSelectedChoices'] : 1;
  const max = typeof config['maxSelectedChoices'] === 'number' ? config['maxSelectedChoices'] : 50;

  const valid =
    Array.isArray(value) &&
    Array.from(value).every((item) => typeof item === 'string' && item.trim() !== '') &&
    new Set(value).size === value.length &&
    value.length >= min &&
    value.length <= max;
  return valid ? undefined : '請確認圖片選取數量';
}
