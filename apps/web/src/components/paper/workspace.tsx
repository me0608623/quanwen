import type { ReactNode } from 'react';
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
      <button type="button" disabled={busy} onClick={onRequest} className={s.button}>
        {busy ? '分析中…' : action}
      </button>
    </div>
  );
}

export function SurveySearch({ query, onChange }: { query: string; onChange: (value: string) => void }) {
  return (
    <label className={s.search}>
      <Search size={19} aria-hidden />
      <input
        type="search"
        aria-label="搜尋問卷標題"
        placeholder="搜尋問卷標題…"
        value={query}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
