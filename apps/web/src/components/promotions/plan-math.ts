export type Plan = {
  tier: 'standard' | 'express' | 'urgent' | 'critical';
  days: number | null;
  unitReward: number;
  fee: number;
  ceiling: number | null;
};
export type Scenario = { target: number; valid: number; fullTerm: boolean };
export function price(plan: Plan, s: Scenario) {
  const unit = plan.unitReward + plan.fee;
  const reserve = s.target * unit;
  const paid = s.valid * unit;
  const blocked = plan.ceiling !== null && reserve > plan.ceiling;
  const subsidy = !blocked && plan.tier === 'critical' && s.fullTerm && s.valid < s.target ? paid : 0;
  const net = paid - subsidy;
  return { unit, reserve, paid, blocked, subsidy, net, fees: plan.fee * s.valid, refund: reserve - net };
}
type Quote = ReturnType<typeof price>;

// All direct-cost inputs are assumptions in equivalent coins. Advertising
// points and the seller's reserved funds are never revenue for the platform.
export function platformResult(q: Quote, valid: number, fixed: number, variable: number) {
  const direct = fixed + variable * valid;
  const gross = q.fees - q.subsidy - direct;
  return {
    direct,
    gross,
    rate: q.fees ? (100 * gross) / q.fees : null,
    requiredFee: valid ? Math.ceil((direct + q.subsidy) / valid) : null,
  };
}
export function shopResult(q: Quote, redemptions: number, sale: number, cost: number, gift: number) {
  const contribution = sale - cost - gift;
  const revenue = sale * redemptions;
  const gross = contribution * redemptions;
  return {
    gross,
    rate: revenue ? (100 * gross) / revenue : null,
    after: gross - q.net,
    breakEven:
      contribution > 0 ? Math.ceil(q.net / contribution) : q.net === 0 && contribution === 0 ? 0 : null,
  };
}
