export function titleFilter(query: string): (title: string) => boolean {
  const terms = query.normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return () => true;
  return (title: string) => {
    const normalized = title.normalize('NFKC').toLowerCase();
    return terms.every((term) => normalized.includes(term));
  };
}
