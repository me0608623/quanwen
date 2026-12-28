"use client";
import { useEffect, useState } from "react";

export function ConnectionClock({ deadline }: { deadline: number }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const current = Date.now();
      setNow(current);
      const remaining = deadline - current;
      if (Number.isFinite(remaining) && remaining > 0) {
        timer = setTimeout(tick, remaining % 1000 || 1000);
      }
    };
    tick();
    return () => clearTimeout(timer);
  }, [deadline]);
  if (now === null || !Number.isFinite(deadline)) return null;
  const remaining = deadline - now;
  if (!Number.isFinite(remaining) || remaining <= 0) return null;
  const totalSeconds = Math.ceil(remaining / 1000);
  if (totalSeconds > 99 * 60) {
    return (
      <span className="qw-connection-clock" aria-hidden="true">
        99+ 分鐘
      </span>
    );
  }
  const mm = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const ss = String(totalSeconds % 60).padStart(2, "0");
  return (
    <span className="qw-connection-clock" aria-hidden="true">
      {mm}:{ss}
    </span>
  );
}
