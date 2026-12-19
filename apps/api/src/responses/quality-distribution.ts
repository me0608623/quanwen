/** A response belongs to exactly one bucket. Only scored rows contribute to the mean. */
export function qualityDistributionFor(rows: Array<{ status: string; qualityScore: number | null }>) {
  let passed = 0, suspicious = 0, rejected = 0, unaudited = 0;
  let sum = 0, scored = 0;
  for (const { status, qualityScore } of rows) {
    if (qualityScore !== null) {
      sum += qualityScore;
      scored++;
    }
    if (status === 'rejected') rejected++;
    else if (qualityScore === null) unaudited++;
    else if (status === 'pending_review') suspicious++;
    else if (qualityScore < 50) rejected++;
    else if (qualityScore < 80) suspicious++;
    else passed++;
  }
  return { total: rows.length, passed, suspicious, rejected, unaudited,
    avgScore: scored ? Math.round(sum / scored) : null };
}

/** Only scored responses can qualify, including when the requested minimum is zero. */
export function meetsQualityMinimum(score: number | null, minimum: number): boolean {
  return score !== null && Number.isFinite(minimum) && score >= minimum;
}
