"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  closedDisconnected,
  closedState,
  closedRetryAt,
  ensureClosedReady,
  subscribeClosed,
} from "@/lib/closed-ready";

export function ClosedConnection() {
  const state = useSyncExternalStore(
    subscribeClosed,
    closedState,
    () => "idle" as const,
  );
  const retryAt = useSyncExternalStore(subscribeClosed, closedRetryAt, () => 0);
  const client = useQueryClient();
  // Refetch only on an explicit recovery or a return from offline. Listening
  // to every successful probe can loop when health is up but a query fails.
  const reconnect = useCallback(async () => {
    if (await ensureClosedReady(true)) {
      await client.refetchQueries(
        {
          type: "active",
          predicate: (q) => q.state.status === "error",
        },
        { cancelRefetch: false },
      );
    }
  }, [client]);
  useEffect(() => {
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      if (closedState() === "offline" || closedState() === "unavailable")
        void reconnect();
      else void ensureClosedReady();
    };
    wake();
    window.addEventListener("online", wake);
    window.addEventListener("offline", closedDisconnected);
    document.addEventListener("visibilitychange", wake);
    return () => {
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", closedDisconnected);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [reconnect]);

  if (state === "ready" || state === "idle" || state === "checking")
    return null;
  const waiting = state === "waking" || state === "slow" || state === "limited";
  const message = {
    waking: "封測服務正在啟動，連線後會自動繼續。",
    slow: "這次啟動較久，仍在嘗試連線。請保留此頁。",
    limited:
      "服務暫時限制啟動次數，預計 " +
      new Date(retryAt).toLocaleTimeString("zh-TW", { hour12: false }) +
      " 再檢查。請保留此頁，最多等待 12 分鐘。",
    offline: "目前離線。請保留此頁，恢復網路後會自動檢查連線。",
    unavailable: "封測服務暫時無法連線。請保留此頁，稍後再試。",
  }[state];
  return (
    <div
      role="status"
      aria-live="polite"
      className="sticky top-0 z-40 flex flex-wrap items-center justify-center gap-x-3 bg-[#f4ecda] px-4 py-2 text-sm leading-6 text-[#493d29]"
    >
      {waiting && (
        <span
          aria-hidden
          className="mr-2 h-4 w-4 rounded-full border-2 border-[#c8b897] border-t-[#224b46] motion-safe:animate-spin"
        />
      )}
      <span>{message}</span>
      {!waiting && (
        <button
          type="button"
          className="min-h-11 font-bold underline underline-offset-4"
          onClick={() => void reconnect()}
        >
          重新連線
        </button>
      )}
    </div>
  );
}
