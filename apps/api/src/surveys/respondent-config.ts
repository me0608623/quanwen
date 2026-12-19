/** Keep display and routing settings, never expose the answer key to a respondent. */
export function respondentConfig(config: unknown) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return null;
  const visible = { ...config } as Record<string, unknown>;
  if (visible.isAttentionCheck) delete visible.kind;
  delete visible.isAttentionCheck;
  delete visible.correctValue;
  return visible;
}
