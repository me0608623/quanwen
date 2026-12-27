import type { ReactNode } from "react";

function clampPercent(percent: number): number {
  if (!Number.isFinite(percent)) return 0;
  return Math.min(100, Math.max(0, Math.round(percent)));
}

export function AnswerProgress({ percent }: { percent: number }) {
  const value = clampPercent(percent);
  return (
    <span
      className="qw-progress"
      role="progressbar"
      aria-label="填答進度"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
    >
      <span className="qw-percent" style={{ fontVariantNumeric: "tabular-nums" }}>
        {value}%
      </span>
      <span className="qw-track" aria-hidden="true">
        <span
          className="qw-fill"
          style={{ transform: `scaleX(${value / 100})` }}
        />
      </span>
    </span>
  );
}

export function PaperSeal({ children }: { children: ReactNode }) {
  return (
    <span className="qw-seal">
      {children}
      <svg
        className="qw-seal-stamp"
        aria-hidden="true"
        focusable="false"
        width="14"
        height="14"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
      >
        <path d="M8 1a7 7 0 1 0 0 14a7 7 0 1 0 0-14" />
        <path d="M8 4.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7" />
      </svg>
    </span>
  );
}
