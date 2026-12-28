const BATCH_SIZE = 10000;

export function responseScope(rows: readonly { id: string; status: string }[]): {
  ids: string[];
  pendingReview: number;
  excluded: number;
} {
  const ids: string[] = [];
  let pendingReview = 0;
  let excluded = 0;
  for (const row of rows) {
    if (row.status === 'submitted' || row.status === 'rewarded') ids.push(row.id);
    else if (row.status === 'pending_review') pendingReview++;
    else if (row.status === 'rejected') excluded++;
  }
  return { ids, pendingReview, excluded };
}

export function idBatches(ids: readonly string[]): string[][] {
  const unique = [...new Set(ids)];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += BATCH_SIZE) {
    batches.push(unique.slice(i, i + BATCH_SIZE));
  }
  return batches;
}
