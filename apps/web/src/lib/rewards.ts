const numbers = new Intl.NumberFormat('zh-TW');

export function wenCoins(value: number): string {
  return numbers.format(value) + ' 問幣';
}

// Keep historical notes immutable. Only normalize system-generated reward amounts.
export function rewardNote(text: string): string {
  return text.replace(/NT\$\s*([\d,]+)/gi, '$1 問幣');
}

// Legacy payment records retain their original settlement currency.
export function transactionAmount(type: string, value: number): string {
  if (type.startsWith('points_')) return numbers.format(value) + ' 積分';
  if (type.startsWith('withdraw_') || type === 'deposit') return 'NT$' + numbers.format(value);
  return wenCoins(value);
}
