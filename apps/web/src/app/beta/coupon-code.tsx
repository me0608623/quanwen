"use client";

import { useCallback, useSyncExternalStore } from "react";

export interface CouponCodeProps {
  status: "active" | "used" | "expired";
  expiresAt: string | null;
  code: string | null;
}

const MAX_DELAY = 2147483647;

export function CouponCode({ status, expiresAt, code }: CouponCodeProps) {
  const deadline = expiresAt === null ? null : Date.parse(expiresAt);
  const subscribe = useCallback(
    (notify: () => void) => {
      if (deadline === null || Number.isNaN(deadline)) return () => undefined;
      let timer: ReturnType<typeof setTimeout>;
      const schedule = () => {
        const remaining = deadline - Date.now();
        if (remaining > 0)
          timer = setTimeout(schedule, Math.min(remaining, MAX_DELAY));
        else notify();
      };
      timer = setTimeout(
        schedule,
        Math.min(Math.max(deadline - Date.now(), 0), MAX_DELAY),
      );
      return () => clearTimeout(timer);
    },
    [deadline],
  );
  const isPast = useSyncExternalStore(
    subscribe,
    () =>
      deadline !== null && !Number.isNaN(deadline) && deadline <= Date.now(),
    () => true,
  );
  const invalid = deadline !== null && Number.isNaN(deadline);
  if (status === "used") return <p>已核銷</p>;
  if (status !== "active" || isPast || invalid) return <p>已到期</p>;
  if (!code) return <p>尚無券碼</p>;
  return (
    <details>
      <summary className="cursor-pointer py-2">顯示示範券碼</summary>
      <code className="break-all">{code}</code>
    </details>
  );
}
