type EdgeKey = 'high' | 'congested' | 'growing' | 'connection' | 'queue';

export class WatchEdges {
  private readonly set = new Set<EdgeKey>();

  setActive(key: EdgeKey, active: boolean): string | null {
    const has = this.set.has(key);
    if (active === has) return null;
    if (active) this.set.add(key);
    else this.set.delete(key);
    return `${key}:${active ? 'on' : 'off'}`;
  }

  active(): EdgeKey[] {
    return [...this.set].sort();
  }
}
