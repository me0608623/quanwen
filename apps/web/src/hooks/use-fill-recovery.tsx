'use client';

import { useEffect, useRef, useState } from 'react';
import type { QuestionnaireModel } from '@/lib/question-progress';
import type { PublicSurvey } from './use-responses';
import { FILL_PREFIX } from '@/lib/draft-storage';

export type FillTimer = { startedAt: string; startToken?: string };
type Form = Pick<PublicSurvey, 'questions'> & Partial<Pick<PublicSurvey, 'id' | 'recoveryId' | 'startToken'>>;
type Snapshot = FillTimer & {
  scope: string;
  time: number;
  page: string;
  answers: Record<string, unknown>;
};
const lifetime = 2 * 60 * 60 * 1000;

function safeFields(model: QuestionnaireModel, form: Form, values: Record<string, unknown>, visibleOnly: boolean) {
  const visible = visibleOnly && new Set(model.getAllQuestions(true).map(q => q.name));
  const allowed = new Set<string>();
  for (const q of form.questions) {
    if (q.config?.encrypted || (visible && !visible.has(q.id))) continue;
    allowed.add(q.id);
    allowed.add(q.id + '-Comment');
  }
  return Object.fromEntries(Object.entries(values).filter(([name]) => allowed.has(name)));
}

function read(key: string, scope: string) {
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw) as Snapshot;
    const age = Date.now() - value.time;
    if (value.scope === scope && age >= 0 && age < lifetime &&
        typeof value.startedAt === 'string' && Number.isFinite(Date.parse(value.startedAt)) &&
        (!value.startToken || typeof value.startToken === 'string') &&
        value.answers && typeof value.answers === 'object' && !Array.isArray(value.answers)) return value;
    sessionStorage.removeItem(key);
  } catch { /* Never block a new response on unavailable or malformed storage. */ }
  return null;
}

export function useFillRecovery(model: QuestionnaireModel, form: Form, preview: boolean) {
  const scope = form.recoveryId ?? '';
  const key = !preview && scope && form.id ? FILL_PREFIX + form.id : '';
  const [pending, setPending] = useState(() => read(key, scope));
  const [status, setStatus] = useState<'ready' | 'saved' | 'failed' | 'resumed'>('ready');
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && !navigator.onLine);
  const timer = useRef<FillTimer>({ startedAt: new Date().toISOString(), startToken: form.startToken });
  const received = useRef(false);
  const protectedFields = form.questions.some(q => q.config?.encrypted);

  useEffect(() => {
    if (preview) return;
    const update = () => setOffline(!navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, [preview]);

  useEffect(() => {
    if (!key || pending) return;
    const save = () => {
      if (received.current) return;
      try {
        const answers = safeFields(model, form, model.data, true);
        if (!Object.keys(answers).length) {
          sessionStorage.removeItem(key);
          setStatus('ready');
          return;
        }
        const snapshot: Snapshot = {
          ...timer.current, scope, time: Date.now(), page: model.currentPage?.name, answers,
        };
        sessionStorage.setItem(key, JSON.stringify(snapshot));
        setStatus('saved');
      } catch {
        try { sessionStorage.removeItem(key); } catch { /* Do not restore a stale revision. */ }
        setStatus('failed');
      }
    };
    // SurveyJS uses onTyping. A backgrounded mobile tab may never get a timer tick.
    model.onValueChanged.add(save);
    model.onCurrentPageChanged.add(save);
    return () => {
      model.onValueChanged.remove(save);
      model.onCurrentPageChanged.remove(save);
    };
  }, [key, scope, pending, model, form]);

  function clear() {
    if (!key) return;
    try { sessionStorage.removeItem(key); } catch { setStatus('failed'); }
  }
  function finish() {
    received.current = true;
    clear();
  }
  function resume() {
    const stored = read(key, scope);
    if (stored) {
      const { startedAt, startToken, answers, page } = stored;
      timer.current = { startedAt, startToken };
      model.restoreAnswers(safeFields(model, form, answers, false), protectedFields ? undefined : page);
      setStatus('resumed');
    }
    setPending(null);
  }

  const notice = preview ? null : (
    <div className="mb-4 text-sm leading-6 text-slate-600">
      {offline && <p role="alert" className="mb-2 rounded-xl bg-amber-50 px-4 py-3 text-amber-900">
        目前離線，仍可繼續填答。請保留此分頁，連線恢復後再按「送出填答」。
      </p>}
      {pending ? (
        <section className="rounded-2xl border border-teal-200 bg-teal-50 p-5 text-teal-950">
          <h2 className="text-base font-semibold">要繼續上次的填答嗎？</h2>
          <p className="mt-1">此分頁有尚未確認送出的答案。選擇重新填寫會清除暫存。</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" className="min-h-11 rounded-xl bg-teal-800 px-5 font-semibold text-white" onClick={resume}>繼續填答</button>
            <button type="button" className="min-h-11 rounded-xl border border-teal-300 px-4" onClick={() => { clear(); setPending(null); }}>重新填寫</button>
          </div>
        </section>
      ) : key && <p role="status">
        {status === 'failed' ? '此瀏覽器無法暫存答案，請勿重新整理或關閉分頁。'
          : status === 'resumed' ? '已接續上次的填答，請確認答案後再送出。'
            : status === 'saved' ? '答案已暫存於此分頁。'
              : '答案只在此分頁暫存，2 小時內可重新整理後續答。'}
      </p>}
      {protectedFields && <p>加密題不會暫存，續答時請重新填寫。</p>}
    </div>
  );
  return { timer, finish, notice, offline, pending: !!pending };
}
