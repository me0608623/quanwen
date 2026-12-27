/**
 * QuanWen Design System 2.0 - paper tones.
 * Every tone is a readonly [ink, wash] pair applied to paper surfaces.
 */
export const paperTones = {
  brand: ['#21483d', '#faf4e7'],
  dashboard: ['#174672', '#dcebf4'],
  tasks: ['#12584e', '#d9eee6'],
  mutual: ['#943e35', '#fae2da'],
  shop: ['#ab3423', '#fce4d8'],
  wallet: ['#79531c', '#f8ebc9'],
  analysis: ['#443e78', '#eae6f6'],
  response: ['#304443', '#f7f6f1'],
} as const satisfies Record<string, readonly [string, string]>;

type PaperToneName = keyof typeof paperTones;

/**
 * Resolve the paper tone name for a route path. Segments are matched exactly,
 * so query strings, hashes and trailing slashes never affect the result.
 */
export function paperTone(path: string): PaperToneName {
  const segments = path.replace(/[?#].*/, '').split('/').filter(Boolean);
  const [head = '', second = ''] = segments;
  const fourth = segments[3] ?? '';

  if (head === 'dashboard' && second === 'surveys' && fourth === 'stats') return 'analysis';
  if (head === 'products' && second === 'analysis') return 'analysis';
  if (head === 'dashboard') return 'dashboard';
  if (head === 'tasks' && second !== '' && second !== 'history' && second !== 'drafts') {
    return 'response';
  }
  if (head === 'tasks' || head === 'unfinished') return 'tasks';
  if (head === 's' && second !== '') return 'response';
  if (head === 'mutual') return 'mutual';
  if (head === 'shop') return 'shop';
  if (head === 'wallet' || head === 'earnings') return 'wallet';
  return 'brand';
}

/** The paper tone of `path` expressed as css custom properties. */
export function paperVars(path: string): { '--sheet-ink': string; '--sheet-wash': string } {
  const [ink, wash] = paperTones[paperTone(path)];
  return { '--sheet-ink': ink, '--sheet-wash': wash };
}
