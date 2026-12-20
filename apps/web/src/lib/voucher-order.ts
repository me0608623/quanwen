import { SESSION_OWNER } from './token';

type Payment = 'coins' | 'points';
export interface VoucherOrder {
  requestId: string;
  owner: string | null;
  itemId: string;
  payment: Payment;
  expectedCost: number;
  retry: boolean;
}

// Keep only the reference for an unresolved confirmation. No voucher code,
// login token or personal details are needed to recover a lost response.
function key(order: Pick<VoucherOrder, 'owner' | 'itemId' | 'payment' | 'expectedCost'>) {
  return ['qw:order', order.owner, order.itemId, order.payment, order.expectedCost].join(':');
}

export function openOrder(itemId: string, payment: Payment, expectedCost: number): VoucherOrder {
  const owner = localStorage.getItem(SESSION_OWNER);
  const details = { owner, itemId, payment, expectedCost };
  try {
    const pending = sessionStorage.getItem(key(details));
    if (owner && pending && /^[0-9a-f-]{36}$/.test(pending)) {
      return { ...details, requestId: pending, retry: true };
    }
  } catch { /* The dialog retains the reference in memory. */ }
  return { ...details, requestId: crypto.randomUUID(), retry: false };
}

export class VoucherSessionError extends Error {}

export function recordPending(order: VoucherOrder) {
  if (!order.owner || localStorage.getItem(SESSION_OWNER) !== order.owner) {
    throw new VoucherSessionError('帳號已變更，請重新登入後再兌換。');
  }
  try { sessionStorage.setItem(key(order), order.requestId); }
  catch { /* A retry in this dialog still uses the same request ID. */ }
}

export function finishOrder(order: VoucherOrder) {
  try {
    const name = key(order);
    if (sessionStorage.getItem(name) === order.requestId) sessionStorage.removeItem(name);
  } catch { /* Do not turn a confirmed transaction into an error. */ }
}

export function uncertainResult(error: unknown) {
  if (error instanceof VoucherSessionError) return false;
  const status = (error as { response?: { status?: number } })?.response?.status;
  return !status || status >= 500 || status === 408;
}
