'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { sessionOwner } from '@/lib/session-owner';
import { formatDateTime, TAIPEI_TZ } from '@/lib/datetime';
import { isQuestionAnswered, type QuestionnaireModel } from '@/lib/question-progress';
import type { PublicSurvey } from './use-responses';
import { FillSync, type DraftVersion, type FillSnapshot } from '@/lib/fill-sync';
import { clearFillDraft, consumeResume, FILL_PREFIX, guestKey } from '@/lib/draft-storage';

export type FillTimer = { startedAt: string; startToken?: string; draft?: DraftVersion };
type Form = Pick<PublicSurvey, 'questions'> & Partial<Pick<PublicSurvey, 'id' | 'recoveryId' | 'startToken' | 'fillSync'>>;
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
    if (q.config?.encrypted || q.config?.omitFromDraft || (visible && !visible.has(q.id))) continue;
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

export function useFillRecovery(model: QuestionnaireModel, form: Form, preview: boolean,
  guestToken?: string, onAlreadySubmitted?: () => void) {
  const scope = form.recoveryId ?? '';
  const key = !preview && scope && form.id ? FILL_PREFIX + form.id : '';
  const [cloud] = useState(() => key && form.fillSync ? new FillSync(form.id!, scope, guestToken) : null);
  const view = useSyncExternalStore(cloud?.subscribe ?? noSubscribe, cloud?.view ?? noView, noView);
  const [legacy, setPending] = useState(() => read(key, scope));
  const pending = cloud ? view?.phase !== 'editing' : !!legacy;
  useEffect(() => {
    if (cloud) return cloud.start(legacy ?? undefined);
  }, [cloud, legacy]);
  const [status, setStatus] = useState<'ready' | 'saved' | 'failed' | 'resumed'>('ready');
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && !navigator.onLine);
  const timer = useRef<FillTimer>({ startedAt: new Date().toISOString(), startToken: form.startToken });
  const received = useRef(false);
  useEffect(() => {
    // The submitting page owns its own receipt (including quality review).
    // Only a confirmed response found by draft sync takes the duplicate path.
    if (view?.phase === 'submitted' && !received.current) onAlreadySubmitted?.();
  }, [view?.phase, onAlreadySubmitted]);
  const [owner] = useState(sessionOwner);
  const protectedFields = form.questions.some(q => q.config?.encrypted || q.config?.omitFromDraft);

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
      if (received.current || owner !== sessionOwner()) return;
      try {
        const answers = safeFields(model, form, model.data, true);
        if (cloud) {
          const fields = model.getAllQuestions(true).filter(q => q.getType() !== 'html');
          const answered = fields.filter(q => Object.prototype.hasOwnProperty.call(answers, q.name) && isQuestionAnswered(q)).length;
          // Only count a visible, unanswered required item on the saved page.
          // Never infer an item from answered count across branches.
          const next = fields.find(q => q.page === model.currentPage && q.isRequired && !isQuestionAnswered(q));
          const field = form.questions.find(q => q.id === next?.name);
          const pendingItem = field && !field.config?.encrypted && !field.config?.omitFromDraft &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(field.id)
              ? field.id : undefined;
          cloud.change(Object.keys(answers).length
            ? { ...timer.current, pendingItem, page: model.currentPage?.name, answers, progress: { answered, total: fields.length } } : null);
          return;
        }
        if (!Object.keys(answers).length) {
          clearFillDraft(key, scope);
          setStatus('ready');
          return;
        }
        const snapshot: Snapshot = {
          ...timer.current, scope, time: Date.now(), page: model.currentPage?.name, answers,
        };
        sessionStorage.setItem(key, JSON.stringify(snapshot));
        setStatus('saved');
      } catch {
        try { clearFillDraft(key, scope); } catch { /* Do not restore a stale revision. */ }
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
  }, [key, scope, pending, model, form, cloud, owner]);

  function clear() {
    try { clearFillDraft(key, scope); } catch { setStatus('failed'); }
  }
  function finish() {
    received.current = true;
    cloud?.finish();
    clear();
  }
  function restore(stored?: FillSnapshot | null) {
    if (stored) {
      const { startedAt, startToken, answers, page } = stored;
      timer.current = { startedAt, startToken };
      model.restoreAnswers(safeFields(model, form, answers, false), protectedFields ? undefined : page);
      if (!cloud) setStatus('resumed');
    }
    else if (cloud) {
      timer.current = { startedAt: new Date().toISOString(), startToken: form.startToken };
      model.restoreAnswers({}, model.visiblePages[0]?.name);
    }
    if (!cloud) setPending(null);
  }

  const notice = preview ? null : (
    <div className="mb-2 text-sm leading-6 text-stone-700">
      {offline && <p role="alert" className="mb-2 rounded-xl bg-amber-50 px-4 py-3 text-amber-900">
        目前離線，仍可繼續填答。請保留此分頁，連線恢復後再按「送出填答」。
      </p>}
      {cloud && view ? (
        (view.phase !== 'submitted' || !onAlreadySubmitted) &&
          <CloudNotice sync={cloud} view={view} guest={!!guestToken} id={form.id!} offline={offline} restore={restore} />
      ) : pending ? (
        <section className="rounded-2xl border border-teal-200 bg-teal-50 p-5 text-teal-950">
          <h2 className="text-base font-semibold">要繼續上次的填答嗎？</h2>
          <p className="mt-1">此分頁有尚未確認送出的答案。選擇重新填寫會清除暫存。</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" className="min-h-11 rounded-xl bg-teal-800 px-5 font-semibold text-white" onClick={() => restore(read(key, scope))}>繼續填答</button>
            <button type="button" className="min-h-11 rounded-xl border border-teal-300 px-4" onClick={() => { clear(); setPending(null); }}>重新填寫</button>
          </div>
        </section>
      ) : key && <p role="status">
        {status === 'failed' ? '此瀏覽器無法暫存答案，請勿重新整理或關閉分頁。'
          : status === 'resumed' ? '已接續上次的填答，請確認答案後再送出。'
            : status === 'saved' ? '答案已暫存於此分頁。'
              : '答案只在此分頁暫存，2 小時內可重新整理後續答。'}
      </p>}
      {protectedFields && <p>加密題及標記為個資的欄位不會暫存，續答時請重新填寫。</p>}
    </div>
  );
  return { timer, finish, notice, offline, pending, cloud };
}

const noSubscribe = () => () => {};
const noView = () => null;
const primary = 'min-h-11 rounded-xl bg-teal-800 px-4 py-2 font-semibold text-white disabled:opacity-60';
const secondary = 'min-h-11 rounded-xl border border-teal-300 bg-white px-4 py-2 font-semibold text-teal-900';

function CloudNotice({ sync, view, guest, id, offline, restore }: {
  sync: FillSync; view: ReturnType<FillSync['view']>; guest: boolean; id: string; offline: boolean;
  restore: (snapshot: FillSnapshot | null) => void;
}) {
  const [entry, setEntry] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { phase, status, hasAnswers } = view;
  // Only a same-tab quick link skips the prompt. Conflicts always need a choice.
  useEffect(() => {
    if (phase === 'checking') return;
    if (consumeResume(id, guest) && phase === 'choose') restore(sync.choose('local'));
  }, [phase, id, guest, restore, sync]);

  const canIssue = guest && hasAnswers && status === 'saved' && !view.peerUpdated;
  const canRedeem = guest && !hasAnswers && status === 'ready' && phase === 'editing';
  async function transfer(redeem: boolean) {
    setBusy(true);
    setError('');
    try {
      if (!redeem) await sync.issue();
      else {
        const token = await sync.redeem(code.toUpperCase().replace(/[\s-]/g, ''));
        if (!token?.startsWith('qw1.')) throw new Error();
        localStorage.setItem(guestKey(id), token);
        window.location.reload();
      }
    } catch {
      setError(redeem ? '無法接續，請檢查續答碼是否有效，或在原裝置重新取得。' : '無法取得續答碼，請確認網路和草稿版本後再試。');
    } finally { setBusy(false); }
  }
  if (phase === 'checking') return <p role="status">正在確認雲端草稿…</p>;
  if (phase === 'changed' || phase === 'submitted') return (
    <p role="alert">{phase === 'submitted' ? '這份問卷已經填過了。' : '問卷版本或填答身分已變更。'}
      <button className={secondary} onClick={() => window.location.reload()}>重新整理</button>
    </p>
  );
  const conflict = phase === 'conflict';
  const messages = {
    ready: '作答後自動儲存，草稿保留 24 小時。',
    saving: '正在同步草稿…',
    saved: '草稿已同步至雲端，自最後儲存起保留 24 小時。',
    local: '草稿已保留在此裝置，尚未同步至雲端。',
    failed: '草稿尚未儲存，請保留此分頁並重試。',
    readingFailed: '暫時無法讀取雲端草稿，請檢查網路連線。',
  };
  return (
    <section className="space-y-2 rounded-lg border border-[#dedccb] bg-[#f4f4ea] px-4 py-2 text-[#39472c]">
      {view.peerUpdated && <div role="status" className="flex flex-wrap items-center justify-between gap-2">
        <span>其他分頁或裝置的填答進度已變更，送出前請先確認。</span>
        <button type="button" className={secondary} disabled={offline || status === 'saving'} onClick={sync.review}>
          檢查最新進度
        </button>
      </div>}
      {phase === 'choose' || conflict ? (
        <>
          <h2 className="text-base font-semibold">{conflict ? '其他分頁或裝置已更新草稿' : '要繼續上次的填答嗎？'}</h2>
          <p>{conflict ? '請選擇要保留的版本。所選版本會取代另一份草稿。' : '繼續填答可復原答案和頁碼。重新填寫會清除這份草稿。'}</p>
          {conflict && view.comparison && <div className="grid gap-2 sm:grid-cols-2">
            {(['remote','local'] as const).map(key => {
              const progress = view.comparison?.[key];
              const time = key === 'local' ? view.comparison!.localTime : view.updatedAt;
              return <div key={key} className="rounded-lg border border-stone-200 bg-white p-3">
                <strong>{key === 'remote' ? '雲端' : '此裝置'}</strong>
                <p>{progress ? '已答 ' + progress.answered + ' / ' + progress.total + ' 題' : '無進度紀錄'}</p>
                {!!time && <p className="text-xs">{new Date(time).toLocaleString('zh-TW', { timeZone: TAIPEI_TZ, dateStyle: 'short', timeStyle: 'medium', hour12: false })}</p>}
              </div>;
            })}
          </div>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primary} onClick={() => restore(sync.choose(conflict ? 'remote' : 'local'))}>
              {conflict ? '使用雲端版本' : '繼續填答'}
            </button>
            <button type="button" className={secondary} onClick={() => restore(sync.choose(conflict ? 'local' : 'discard'))}>
              {conflict ? '保留此裝置版本' : '重新填寫'}
            </button>
          </div>
        </>
      ) : null}
      {!conflict && <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status">{messages[status]}{!guest && status === 'saved' && ' 在其他裝置使用同一帳號開啟問卷即可。'}</p>
        {!offline && !view.peerUpdated && ['local', 'failed', 'readingFailed'].includes(status) &&
          <button type="button" className={secondary} onClick={sync.retry}>重試同步</button>}
        {!offline && canIssue && <button type="button" className={secondary} disabled={busy} onClick={() => void transfer(false)}>
          {view.code ? '更新續答碼' : '取得續答碼'}
        </button>}
        {!offline && canRedeem && <button type="button" className={secondary} onClick={() => setEntry(!entry)}>
          {entry ? '取消' : '輸入續答碼'}
        </button>}
      </div>}
      {status === 'saved' && view.updatedAt && view.expiresAt && (
        <p className="text-xs leading-5 text-[#455333]">最後儲存 {formatDateTime(view.updatedAt)} · 草稿到期 {formatDateTime(view.expiresAt)}</p>
      )}
      {canIssue && view.code && <div>
        <output className="block break-all font-mono text-base font-semibold tracking-wide">{view.code.match(/.{5}/g)?.join('-')}</output>
        <p>在另一台裝置開啟同一份問卷，選「輸入續答碼」。限用一次，10 分鐘內有效。修改答案後請重新取得，請勿分享給他人。</p>
      </div>}
      {entry && canRedeem && <div className="flex flex-wrap gap-2">
        <input className="min-h-11 min-w-0 flex-1 basis-52 rounded-xl border border-teal-300 bg-white px-3 font-mono text-base"
          autoComplete="off" placeholder="輸入 20 碼" aria-label="續答碼" value={code} onChange={e => setCode(e.target.value)} />
        <button className={primary} type="button" disabled={busy || offline || !/^[\da-f]{20}$/i.test(code.replace(/[\s-]/g, ''))}
          onClick={() => void transfer(true)}>接續草稿</button>
      </div>}
      {error && <p role="alert" className="text-red-800">{error}</p>}
    </section>
  );
}
