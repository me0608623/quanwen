import { useState } from "react";

const TARGETS = [100, 300, 500, 1000, 3000];
const key = (m: string) => "qw:coin-target:" + m;
function initial(member: string, balance: number): number {
  const fallback = TARGETS.find((t) => t > balance) ?? 3000;
  try {
    const saved = Number(localStorage.getItem(key(member)));
    return TARGETS.includes(saved) ? saved : fallback;
  } catch {
    return fallback;
  }
}

function Panel({ member, balance }: { member: string; balance: number }) {
  const [target, setTarget] = useState(() => initial(member, balance));
  const pct = Math.min(100, Math.floor((Math.min(balance,target) * 100) / target));
  const left = Math.max(0, target - balance);
  const choose = (t: number) => {
    if (!TARGETS.includes(t)) return;
    setTarget(t);
    try { localStorage.setItem(key(member), String(t)); } catch { /* storage blocked */ }
  };
  return (
    <section className="rounded-xl border border-[#224b46]/25 bg-[#fffdf5] p-3 text-[#224b46] shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">問幣目標</h2>
        <select aria-label="問幣目標" value={target} onChange={(e) => choose(Number(e.target.value))} className="h-11 rounded-lg border border-[#224b46]/40 bg-white px-3 text-sm">
          {TARGETS.map((t) => (<option key={t} value={t}>{t}</option>))}
        </select>
      </div>
      <div role="progressbar" aria-label="問幣目標進度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="mt-2 h-2 overflow-hidden rounded-full bg-[#224b46]/15">
        <div className="h-full bg-[#224b46]" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-2 text-xs">已累積 {balance} 問幣，{left > 0 ? `還差 ${left} 問幣` : "已達標"}</p>
    </section>
  );
}

export function CoinTarget({ member, balance }: { member: string; balance: number }) {
  if (!member || !Number.isSafeInteger(balance) || balance < 0) return null;
  return <Panel key={member} member={member} balance={balance} />;
}
