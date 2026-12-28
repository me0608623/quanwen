"use client";
import { useCallback, useSyncExternalStore } from "react";

// One timer per deadline. Expiry enables a manual retry without making a request.
export function useCoolingDown(deadline: number) {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (!deadline) return () => {};
      let timer: number;
      const schedule = () => {
        const remaining = deadline - Date.now();
        if (remaining <= 0) return changed();
        timer = window.setTimeout(schedule, Math.min(remaining, 2_147_483_647));
      };
      schedule();
      return () => window.clearTimeout(timer);
    },
    [deadline],
  );
  return useSyncExternalStore(
    subscribe,
    () => deadline > Date.now(),
    () => false,
  );
}
