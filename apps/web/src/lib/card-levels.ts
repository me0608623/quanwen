export const levels = [
  { name: '嫩芽', price: 5, ink: '#13493d', glow: '#508359', icon: 'Sprout' },
  { name: '青銅', price: 10, ink: '#582e27', glow: '#a55737', icon: 'Shell' },
  { name: '白銀', price: 20, ink: '#263751', glow: '#637e93', icon: 'MoonStar' },
  { name: '黃金', price: 50, ink: '#593204', glow: '#b07519', icon: 'Sun' },
  { name: '鑽石', price: 100, ink: '#102c68', glow: '#177ea2', icon: 'Gem' },
  { name: '皇冠', price: 500, ink: '#311753', glow: '#97438a', icon: 'Crown' },
] as const;
export function pool(cards?: number[] | null) {
  const quantities = levels.map((_, i) => cards?.[i] ?? 0);
  return {
    quantities,
    count: quantities.reduce((a, b) => a + b, 0),
    cost: quantities.reduce((a, b, i) => a + b * levels[i].price, 0),
  };
}
export const prizeRange = (price: number, count: number) =>
  count === 1 ? String(price) : (price * 4) / 5 + '–' + (price * 6) / 5;
