"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  closedDisconnected,
  recheckClosedOnce,
  closedState,
  closedRetryAt,
  ensureClosedReady,
  subscribeClosed,
} from "@/lib/closed-ready";

import { useCoolingDown } from "@/lib/use-cooling-down";
import { scheduleRecheck } from "@/lib/recheck-once";
import { ConnectionClock } from "./connection-clock";
import { ConnectionStrip } from "./connection-strip";
import "./connection-strip.css";

export function ClosedConnection() {
  const state = useSyncExternalStore(
    subscribeClosed,
    closedState,
    () => "idle" as const,
  );
  const retryAt = useSyncExternalStore(subscribeClosed, closedRetryAt, () => 0);
  const cooling = useCoolingDown(state === "unavailable" ? retryAt : 0);
  // Tie the visitor's consent to this particular cooldown only.
  const [scheduled, schedule] = useState<number | null>(null);
  const armed = state === "unavailable" && scheduled === retryAt;
  useEffect(() => {
    if (!armed || !scheduled) return;
    return scheduleRecheck(scheduled, () => {
      schedule(null);
      if (closedState() === "unavailable" && closedRetryAt() === scheduled)
        void recheckClosedOnce();
    });
  }, [armed, scheduled]);
  const reconnecting = useRef(false);
  const client = useQueryClient();
  // Refetch only on an explicit recovery or a return from offline. Listening
  // to every successful probe can loop when health is up but a query fails.
  const reconnect = useCallback(async () => {
    if (reconnecting.current) return;
    reconnecting.current = true;
    try {
      if (!(await ensureClosedReady(true))) return;
      await client.refetchQueries(
        {
          type: "active",
          predicate: (q) => q.state.status === "error",
        },
        { cancelRefetch: false },
      );
    } finally {
      reconnecting.current = false;
    }
  }, [client]);
  useEffect(() => {
    if (document.visibilityState !== "visible") return;
    if (closedState() === "offline" || closedState() === "unavailable")
      void reconnect();
    else void ensureClosedReady();
  }, [reconnect]);
  useEffect(() => {
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      if (armed && closedState() === "unavailable") return;
      if (closedState() === "offline" || closedState() === "unavailable")
        void reconnect();
      else void ensureClosedReady();
    };
    window.addEventListener("online", wake);
    window.addEventListener("offline", closedDisconnected);
    document.addEventListener("visibilitychange", wake);
    return () => {
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", closedDisconnected);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [reconnect, armed]);

  if (state === "ready" || state === "idle" || state === "checking")
    return null;
  return (
    <ConnectionStrip
      state={state}
      cooling={cooling}
      retryAt={retryAt}
      armed={armed}
      onToggle={() => schedule(armed ? null : retryAt)}
      onRetry={() => void reconnect()}
      clock={<ConnectionClock deadline={retryAt} />}
    />
  );
}
