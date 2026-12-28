import type { ReactNode } from "react";
import { CloudOff, Wifi } from "lucide-react";

export type Props = {
  state: "waking" | "slow" | "limited" | "offline" | "unavailable";
  cooling: boolean;
  retryAt: number;
  armed: boolean;
  onToggle: () => void;
  onRetry: () => void;
  clock: ReactNode;
};

const time = (ms: number) =>
  new Date(ms).toLocaleTimeString("zh-TW", { hour12: false });

export function ConnectionStrip({
  state,
  cooling,
  retryAt,
  armed,
  onToggle,
  onRetry,
  clock,
}: Props) {
  const retryable = state === "offline" || state === "unavailable";
  const demo =
    state === "slow" || state === "limited" || state === "unavailable";
  const message =
    state === "waking"
      ? "正在連線，請稍候。"
      : state === "slow"
        ? "這次啟動較久，可以先體驗問卷。"
        : state === "offline"
          ? "目前離線，網路恢復後會再檢查。"
          : state === "limited"
            ? `主機限制啟動次數，${time(retryAt)} 自動再試`
            : cooling
              ? `${time(retryAt)} 後可重新連線`
              : "連線中斷，請再試一次。";
  const Icon = retryable ? CloudOff : Wifi;
  return (
    <aside className="qw-strip" data-state={state} aria-label="連線狀態">
      <div className="qw-strip-inner">
        <div className="qw-strip-message">
          <Icon aria-hidden="true" size={16} />
          <span role="status">{message}</span>
          {state === "limited" || (retryable && cooling) ? clock : null}
        </div>
        <div className="qw-strip-actions">
          {demo && (
            <a
              href="/experience"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="先試用問卷（另開分頁）"
            >
              先試用問卷
            </a>
          )}
          {retryable && (
            <button type="button" disabled={cooling} onClick={onRetry}>
              重新連線
            </button>
          )}
          {state === "unavailable" && cooling && (
            <button type="button" aria-pressed={armed} onClick={onToggle}>
              {armed ? "取消預約檢查" : "到時檢查連線"}
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
