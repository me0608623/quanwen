'use client';

import { Redo2, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SurveyQuestion } from '@/hooks/use-surveys';
import { draftKey, serializeDraft } from '@/lib/draft-storage';
import { MAX_SURVEY_QUESTIONS } from '@/lib/editor-order';
import { getToken, SESSION_OWNER } from '@/lib/token';
import { useDraftSync } from './use-draft-sync';
import { useMe } from './use-auth';

type Content = { title: string; questions: SurveyQuestion[] };
type Backup<T> = { savedAt: number; revision?: string; content: T };
type Options<T> = {
  scope: string | null;
  revision?: string;
  dirty?: boolean;
  value: T;
  apply: (value: T) => void;
};

function readBackup<T extends Content>(key: string): Backup<T> | null {
  const raw = sessionStorage.getItem(key);
  if (!raw) return null;
  try {
    const backup: Backup<T> = JSON.parse(raw);
    const data = backup.content;
    const age = Date.now() - backup.savedAt;
    if (age >= 0 && age < 86400000 && typeof data?.title === 'string' &&
        Array.isArray(data.questions) && data.questions.length <= MAX_SURVEY_QUESTIONS &&
        data.questions.every(q => typeof q?.type === 'string' && typeof q.title === 'string' &&
          (!q.options || Array.isArray(q.options)))) return backup;
  } catch { /* discard an unreadable record */ }
  sessionStorage.removeItem(key);
  return null;
}

// Snapshots only include the editor fields passed by each page, never answers,
// login tokens, fee acknowledgement or acceptance of lottery terms.
export function useEditorRecovery<T extends Content>({ scope, revision, dirty, value, apply }: Options<T>) {
  const { data: me } = useMe();
  const owner = me?.id;
  const key = owner && scope ? draftKey(owner, scope) : null;
  const json = serializeDraft(value);
  const [initial] = useState(json);
  const changed = dirty ?? json !== initial;
  const [pending, setPending] = useState<Backup<T> | null>(null);
  const [status, setStatus] = useState<'saving' | 'saved' | 'error' | null>(null);
  const history = useRef({ current: value, json, past: [] as T[], future: [] as T[] });
  const [actions, setActions] = useState({ undo: false, redo: false });
  const typing = useRef<{ field: Element; time: number } | null>(null);
  const cancelWrite = useRef<(() => void) | null>(null);
  const flushWrite = useRef<(() => void) | null>(null);
  useEffect(() => () => flushWrite.current?.(), []);
  const ready = useRef<string | null>(null);
  const [revisionAtEdit, setRevisionAtEdit] = useState(revision);
  const [loaded, setLoaded] = useState<string | null>(null);

  function syncButtons() {
    const h = history.current;
    setActions({ undo: !!h.past.length, redo: !!h.future.length });
  }

  useEffect(() => {
    setPending(null);
    setStatus(null);
    ready.current = key;
    if (key) {
      try { setPending(readBackup<T>(key)); }
      catch { setStatus('error'); }
    }
    setLoaded(key);
  }, [key]);

  useEffect(() => {
    const h = history.current;
    if (!scope || dirty === false) {
      setRevisionAtEdit(revision);
      if (h.json === json && !h.past.length && !h.future.length) return;
      history.current = { current: value, json, past: [], future: [] };
      typing.current = null;
      syncButtons();
      return;
    }
    if (h.json === json) return;
    const field = document.activeElement;
    const isTyping = field instanceof HTMLTextAreaElement ||
      (field instanceof HTMLInputElement && ['text', 'number', 'url', 'search'].includes(field.type));
    const now = Date.now();
    if (!isTyping || typing.current?.field !== field || now - typing.current.time > 600 ||
        value.questions.length !== h.current.questions.length) {
      h.past.push(h.current);
      if (h.past.length > 30) h.past.shift();
    }
    typing.current = isTyping ? { field, time: now } : null;
    h.future = [];
    h.current = value;
    h.json = json;
    syncButtons();
  }, [value, json, scope, dirty, revision]);

  useEffect(() => {
    if (!key || key !== loaded || pending) return;
    if (!changed) {
      try { sessionStorage.removeItem(key); setStatus(null); }
      catch { setStatus('error'); }
      return;
    }
    setStatus('saving');
    let done = false;
    const flush = () => {
      if (done || ready.current !== key) return;
      done = true;
      try {
        const active = localStorage.getItem(SESSION_OWNER);
        if (!getToken() || (active && active !== owner)) return;
        sessionStorage.setItem(key, JSON.stringify({
          content: JSON.parse(json), savedAt: Date.now(), revision: revisionAtEdit,
        }));
        setStatus('saved');
      } catch { setStatus('error'); }
    };
    flushWrite.current = flush;
    const timer = setTimeout(flush, 350);
    cancelWrite.current = () => { done = true; clearTimeout(timer); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      clearTimeout(timer);
      done = true;
    };
  }, [changed, key, loaded, owner, pending, json, revisionAtEdit]);

  function travel(back: boolean) {
    const h = history.current;
    const next = (back ? h.past : h.future).pop();
    if (!next) return;
    (back ? h.future : h.past).push(h.current);
    h.current = next;
    h.json = serializeDraft(next);
    typing.current = null;
    syncButtons();
    apply(next);
  }

  useEffect(() => {
    if (!scope) return;
    const shortcut = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || !(e.ctrlKey || e.metaKey) ||
          e.key.toLowerCase() !== 'z' || (e.target instanceof Element &&
            e.target.closest('input, textarea, select, [contenteditable], [role="dialog"]'))) return;
      e.preventDefault();
      travel(!e.shiftKey);
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  });

  function remove() {
    cancelWrite.current?.();
    setPending(null);
    setStatus(null);
    try { if (key) sessionStorage.removeItem(key); }
    catch { setStatus('error'); }
  }

  const remote = useDraftSync<T>({
    owner, scope, json, edited: changed, pending: !!pending || loaded !== key,
    revision: dirty ? revisionAtEdit : revision, apply, clearLocal: remove,
  });

  // A save may finish after the user has made another edit.
  function saved(savedRevision?: string) {
    remote.saved(savedRevision);
    // Edits made during this save are based on our own confirmed revision.
    if (savedRevision) setRevisionAtEdit(savedRevision);
    if (history.current.json !== json) return false;
    remove();
    return true;
  }

  const button = 'inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-md px-2 text-sm font-medium hover:bg-muted disabled:opacity-40';
  const controls = scope && (
    <div className="mb-3 flex flex-wrap items-center gap-1 border-b border-border bg-background">
      <button type="button" className={button} disabled={!actions.undo} onClick={() => travel(true)}>
        <Undo2 className="size-4" aria-hidden />復原
      </button>
      <button type="button" className={button} disabled={!actions.redo} onClick={() => travel(false)}>
        <Redo2 className="size-4" aria-hidden />重做
      </button>
      {remote.controls}
      <span role="status" className="ml-auto py-1 text-xs text-muted-foreground">
        {pending ? '上次編輯尚未儲存' : status === 'error' ? '暫存失敗，請手動儲存' :
          status === 'saving' ? '暫存中…' : status === 'saved' ? '此分頁已暫存' : ''}
      </span>
      {pending && <div className="mb-2 flex w-full flex-wrap items-center gap-1 rounded-lg bg-muted p-2 text-sm">
        <span className="min-w-0 flex-1 basis-40 break-words">
          {pending.revision !== revision ? '伺服器版本已變更，還原後請核對內容。' : '找到此分頁的暫存。'}
          {pending.content.title.slice(0, 42) || '未命名問卷'}
        </span>
        <button type="button" className={button + ' text-primary'} onClick={() => {
          setPending(null);
          apply(pending.content);
        }}>還原暫存</button>
        <button type="button" className={button} onClick={remove}>捨棄暫存</button>
      </div>}
    </div>
  );
  return { controls, saved, changed, prepareSave: remote.prepareSave, failed: remote.failed };
}
