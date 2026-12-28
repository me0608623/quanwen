'use client';

import { type ReactNode, useRef } from 'react';
import { ListChecks, Search } from 'lucide-react';
import s from './workspace.module.css';

export function PaperPage({
  paper,
  title,
  description,
  children,
}: {
  paper: 'dashboard' | 'tasks' | 'mutual' | 'shop';
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <main className={s.page} data-paper={paper}>
      <header className={s.banner}>
        <h1>{title}</h1>
        <p>{description}</p>
      </header>
      <div className={s.content}>{children}</div>
    </main>
  );
}

export function Metric({
  label,
  value,
  suffix,
  extra,
  tone,
}: {
  label: string;
  value: string | number;
  suffix?: string;
  extra?: string;
  tone?: 'complete' | 'review' | 'reward';
}) {
  return (
    <div>
      <p>{label}</p>
      <strong data-tone={tone}>{typeof value === 'number' ? value.toLocaleString('zh-TW') : value}</strong>
      {suffix && <span>{suffix}</span>}
      {extra && <small>{extra}</small>}
    </div>
  );
}

export function AssistantHeader({
  title,
  description,
  action,
  busy,
  onRequest,
}: {
  title: string;
  description: string;
  action: string;
  busy: boolean;
  onRequest: () => void;
}) {
  return (
    <div className={s.assistantHead}>
      <h2>
        <ListChecks aria-hidden size={23} />
        {title}
      </h2>
      <p>{description}</p>
      <button type="button" disabled={busy} aria-busy={busy} onClick={onRequest} className={s.button}>
        {busy ? '分析中…' : action}
      </button>
    </div>
  );
}

export function SurveySearch({ query, onChange }: { query: string; onChange: (value: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className={s.search}>
      <Search size={19} aria-hidden />
      <input
        ref={inputRef}
        type="search"
        aria-label="搜尋問卷標題"
        placeholder="搜尋問卷標題…"
        enterKeyHint="search"
        value={query}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !query) return;
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          onChange('');
        }}
      />
      {query && (
        <button
          type="button"
          className={s.clearSearch}
          aria-label="清除搜尋"
          onClick={() => {
            onChange('');
            inputRef.current?.focus();
          }}
        >
          ×
        </button>
      )}
    </div>
  );
}

export function PaperDivider() {
  return <div className={s.divider} aria-hidden="true">
    <svg viewBox="0 0 76 57" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
      <path d="M3 14 35 24 20 2 52 30 62 18 73 20 65 23 56 37 5 53 29 37Z" fill="currentColor" fillOpacity=".08" />
      <path d="m3 14 40 21 9-5-17-6m8 11-14 2 27 0M20 2l23 33L5 53" />
      <path d="m62 18 3 5 8-3Z" fill="currentColor"/>
    </svg>
  </div>;
}
