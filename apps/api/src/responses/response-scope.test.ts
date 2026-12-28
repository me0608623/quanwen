import { describe, expect, it } from 'vitest';
import { idBatches, responseScope } from './response-scope';

describe('responseScope', () => {
  it('returns empty result for no rows', () => {
    expect(responseScope([])).toEqual({ ids: [], pendingReview: 0, excluded: 0 });
  });

  it('keeps submitted/rewarded IDs in order, counts pending_review and rejected, ignores unknown', () => {
    const rows = [
      { id: 'a', status: 'submitted' },
      { id: 'b', status: 'pending_review' },
      { id: 'c', status: 'rewarded' },
      { id: 'd', status: 'rejected' },
      { id: 'e', status: 'draft' },
      { id: 'f', status: 'unknown' },
      { id: 'g', status: 'pending_review' },
    ];
    const snapshot = rows.map((r) => ({ ...r }));
    expect(responseScope(rows)).toEqual({ ids: ['a', 'c'], pendingReview: 2, excluded: 1 });
    expect(rows).toEqual(snapshot);
  });
});

describe('idBatches', () => {
  it('returns empty array for no IDs', () => {
    expect(idBatches([])).toEqual([]);
  });

  it('returns a single non-empty chunk below the limit', () => {
    const batches = idBatches(['x', 'x', 'y']);
    expect(batches).toEqual([['x', 'y']]);
  });

  it('deduplicates preserving first order and chunks 20001 IDs to <=10000 without mutation', () => {
    const ids = [
      ...Array.from({ length: 20001 }, (_, i) => `id-${i}`),
      'id-0',
      'id-9999',
      'id-10000',
    ];
    const snapshot = [...ids];
    const batches = idBatches(ids);
    expect(batches.map((b) => b.length)).toEqual([10000, 10000, 1]);
    for (const b of batches) expect(b.length).toBeGreaterThan(0);
    const flat = batches.flat();
    expect(flat).toHaveLength(20001);
    expect(new Set(flat).size).toBe(20001);
    expect(flat).toEqual(Array.from({ length: 20001 }, (_, i) => `id-${i}`));
    expect(batches[0][9999]).toBe('id-9999');
    expect(batches[1][0]).toBe('id-10000');
    expect(batches[2][0]).toBe('id-20000');
    expect(ids).toEqual(snapshot);
  });
});
