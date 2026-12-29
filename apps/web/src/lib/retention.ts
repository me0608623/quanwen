export type Mark = 'saved' | 'later' | 'hidden';

export function filterMarked<T extends { id: string }>(
  rows: T[],
  marks: Record<string, Mark>,
  view: 'all' | Mark,
): T[] {
  return rows.filter((r) => {
    const value = Object.prototype.hasOwnProperty.call(marks, r.id) ? marks[r.id] : undefined;
    return view === 'all' ? value !== 'hidden' : value === view;
  });
}

const DAY = 86_400_000;
export function pace(
  completed: number,
  target: number,
  opened: string | null,
  now: number,
): { percent: number; days: number | null } {
  const ok = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (!ok(completed) || !ok(target) || target < 1) return { percent: 0, days: null };
  const percent = Math.min(100, Math.floor((completed * 100) / target));
  if (completed >= target) return { percent, days: 0 };
  const elapsed = now - Date.parse(opened ?? '');
  if (completed < 3 || !Number.isSafeInteger(elapsed) || elapsed < DAY) return { percent, days: null };
  return { percent, days: Math.ceil(((target - completed) * elapsed) / (DAY * completed)) };
}

const TOPICS = [
  {
    keys: ['校園', '校园', '學校', '学校', '學生', '学生', '宿舍', 'campus', 'school', 'student', 'dorm'],
    list: ['您對校園整體環境的滿意程度為何？', '您使用校園設施的頻率為何？', '您對校園安全有何看法或建議？'],
  },
  {
    keys: [
      '餐廳',
      '餐厅',
      '餐飲',
      '餐饮',
      '用餐',
      '菜單',
      '菜单',
      '餐點',
      'restaurant',
      'dining',
      'food',
      'menu',
    ],
    list: ['您對本次用餐的整體滿意程度為何？', '您等候餐點的時間約為多久？', '您選擇餐廳時最重視哪些因素？'],
  },
  {
    keys: ['產品', '产品', '商品', '功能', 'product', 'item', 'feature', 'purchase'],
    list: ['您使用本產品的頻率為何？', '您對本產品的整體滿意程度為何？', '您對本產品的功能有何看法或建議？'],
  },
];
const GENERIC = [
  '您對本次體驗的整體滿意程度為何？',
  '您使用本服務的頻率為何？',
  '您有哪些看法或建議想與我們分享？',
];

export function suggestions(text: string): string[] {
  const s = text.toLowerCase();
  return [...(TOPICS.find((t) => t.keys.some((k) => s.includes(k)))?.list ?? GENERIC)];
}
