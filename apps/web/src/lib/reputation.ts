export function reputationRights(score: number) {
  if (score >= 90) return '已解鎖所有固定獎勵級距';
  const [next, coins] = score >= 70 ? [90, 200] : score >= 50 ? [70, 100] : [50, 50];
  return `可接每份低於 ${coins} 問幣的任務，再 ${next - score} 分解鎖 ${coins} 問幣`;
}
