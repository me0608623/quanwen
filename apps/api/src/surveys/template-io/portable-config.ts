export function portableConfig(
  raw: unknown,
  options: readonly { id: string }[],
): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {};
  }

  const config: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  const skipLogic = config.skipLogic;
  if (!Array.isArray(skipLogic)) {
    return config;
  }

  const indexById = new Map<string, number>();
  options.forEach((option, index) => {
    indexById.set(option.id, indexById.has(option.id) ? -1 : index);
  });

  const toPortableOptionId = (value: unknown): unknown => {
    if (typeof value !== 'string') {
      return value;
    }
    const index = indexById.get(value);
    return index === undefined || index < 0 ? value : 'option-' + String(index);
  };

  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

  config.skipLogic = skipLogic.map((rule) =>
    isRecord(rule) && typeof rule.selectedOptionId === 'string' ? { ...rule, selectedOptionId: toPortableOptionId(rule.selectedOptionId) } : rule,
  );

  return config;
}
