'use client';
import Link from 'next/link';
import { useState } from 'react';
import { validateSurveyForPublish, type SurveyQuestionLike } from '@/lib/survey-completeness';
import { validMinutes } from '@/components/survey-editor/completion-time-field';
import p from './member-guide.module.css';

const lessons = [
  [
    '從研究目的開始',
    '先寫下想了解的一件事，再用範本建立題目。每題只問一件事。',
    '挑選範本',
    '/dashboard/surveys/new#templates',
  ],
  [
    '先決定要找誰',
    '設定受眾和回收目標，再估算能觸及的會員。小群體會隱藏人數。',
    '設定問卷',
    '/dashboard/surveys/new',
  ],
  ['安排獎勵', '問卷可採自願填答。若要發放問幣，請先確認可用餘額和預算。', '管理問幣', '/center'],
  [
    '自己先走一遍',
    '在編輯器切換手機預覽，試走各條跳題路徑。儲存後到問卷管理確認發布。',
    '建立問卷',
    '/dashboard/surveys/new',
  ],
] as const;
export function Starter() {
  const [i, select] = useState(0);
  const lesson = lessons[i]!;
  return (
    <section className={p.guide} aria-label="第一次發問卷">
      <div>
        <small>第一次發問卷　／　{String(i + 1).padStart(2, '0')}　共四步</small>
        <h2 aria-live="polite">{lesson[0]}</h2>
        <p>{lesson[1]}</p>
      </div>
      <div className={p.tools}>
        <Link href={lesson[3]}>{lesson[2]} ↗</Link>
        {i > 0 && <button onClick={() => select(i - 1)}>上一步</button>}
        <button onClick={() => select((i + 1) % lessons.length)}>{i === 3 ? '回到開頭' : '下一步'}</button>
      </div>
    </section>
  );
}
export function EditorGuide({
  title,
  questions,
  current,
  minutes,
  go,
  move,
  preview,
}: {
  title: string;
  questions: SurveyQuestionLike[];
  current: number;
  minutes: string;
  go: (i: number) => void;
  move: (from: number, to: number) => void;
  preview: () => void;
}) {
  const issues = validateSurveyForPublish({ title, questions });
  if (!validMinutes(minutes))
    issues.unshift({ path: 'minutes', message: '請確認填答時間介於 1 到 180 分鐘' });
  const [from, setFrom] = useState(0),
    [to, setTo] = useState(0);
  const n = questions.length;
  const focus = (id: string) => {
    const el = document.getElementById(id);
    el?.scrollIntoView({ block: 'center' });
    el?.focus({ preventScroll: true });
  };
  return (
    <section className={p.check} aria-label="問卷檢查">
      <div className={p.tools}>
        <strong>題目檢查 · {n} 題</strong>
        <button type="button" onClick={preview}>
          手機試填
        </button>
      </div>
      {issues.length ? (
        <details open={issues.length <= 3}>
          <summary>還有 {issues.length} 項要確認</summary>
          {issues.map((issue, i) => (
            <button
              key={i}
              className={p.issue}
              type="button"
              onClick={() =>
                issue.questionIndex !== undefined
                  ? go(issue.questionIndex)
                  : focus(
                      issue.path === 'title'
                        ? 'member-title'
                        : issue.path === 'minutes'
                          ? 'completion-time'
                          : 'questions-workspace',
                    )
              }
            >
              {issue.message} ↗
            </button>
          ))}
        </details>
      ) : (
        <p>基本題目檢查通過。請試填跳題路徑，並在發布前確認受眾與預算。</p>
      )}
      {n > 1 && (
        <details>
          <summary>快速移題 · 目前第 {Math.min(current + 1, n)} 題</summary>
          <div className={p.tools}>
            <label>
              第{' '}
              <select
                aria-label="移動哪一題"
                value={Math.min(from, n - 1)}
                onChange={(e) => setFrom(Number(e.target.value))}
              >
                {questions.map((_, i) => (
                  <option key={i} value={i}>
                    {i + 1}
                  </option>
                ))}
              </select>{' '}
              題
            </label>
            <label>
              移到{' '}
              <select
                aria-label="目標題號"
                value={Math.min(to, n - 1)}
                onChange={(e) => setTo(Number(e.target.value))}
              >
                {questions.map((_, i) => (
                  <option key={i} value={i}>
                    {i + 1}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={Math.min(from, n - 1) === Math.min(to, n - 1)}
              onClick={() => {
                move(Math.min(from, n - 1), Math.min(to, n - 1));
                setFrom(Math.min(to, n - 1));
              }}
            >
              移動
            </button>
          </div>
        </details>
      )}
    </section>
  );
}
