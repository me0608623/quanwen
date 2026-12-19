// Survey definitions are validated on save. Bound even historical JSON before building buckets.
export function scaleBounds(config: Record<string, unknown>) {
  if (config.variant === 'nps') return { min: 0, max: 10, step: 1 };
  if (config.variant === 'slider') {
    const min = Number(config.scaleStart), max = Number(config.maxRating), step = Number(config.step);
    if ([min, max, step].every(Number.isInteger) && min >= 0 && max <= 100 && max > min
      && step > 0 && (max - min) % step === 0) return { min, max, step };
    return { min: 0, max: 100, step: 1 };
  }
  const raw = config.maxRating ?? config.max_rating;
  const max = typeof raw === 'number' && Number.isFinite(raw) ? Math.max(2, Math.min(10, Math.round(raw))) : 5;
  return { min: config.scaleStart === 0 ? 0 : 1, max, step: 1 };
}
