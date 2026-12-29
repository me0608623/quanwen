// A field only counts when it is a safe, nonnegative integer; anything else is ignored per field.
const atLeast = (value: number, min: number): boolean => Number.isSafeInteger(value) && value >= min;

/** Risk flags in fixed order. Pure: never mutates the input and always returns a new array. */
export function riskSignals(input: {
  deviceAccounts: number;
  outbound: number;
  inbound: number;
  dailyEarned: number;
}): string[] {
  const signals: string[] = [];
  if (atLeast(input.deviceAccounts, 3)) signals.push('shared');
  if (atLeast(input.outbound, 3) && atLeast(input.inbound, 3)) signals.push('reciprocal');
  if (atLeast(input.dailyEarned, 300)) signals.push('velocity');
  return signals;
}

/** True when a safe integer amount in 1..100 is mirrored by exactly one credit and one debit entry. */
export function grantBalanced(amount: number, credit: number, debit: number, entries: number): boolean {
  const validAmount = Number.isSafeInteger(amount) && amount > 0 && amount <= 100;
  return validAmount && credit === amount && debit === -amount && entries === 2;
}
