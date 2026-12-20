'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { History } from 'lucide-react';
import { serializeDraft } from '@/lib/draft-storage';
import { api } from '@/lib/api';
import { getToken, SESSION_OWNER } from '@/lib/token';

type Version = { version: number; title: string; savedAt: string; committed: boolean };
type Listing = { versions: Version[]; revision?: string; temporary: boolean };
type Session = {
  url: string; owner: string; loaded?: Promise<void>; listing?: Listing;
  writing?: Promise<void>; last?: string; blocked?: boolean; committed?: boolean; resolvedRevision?: string;
};
type State = 'loading' | 'ready' | 'conflict' | 'choice' | 'error' | 'saving' | 'saved' | 'reading';
const button = 'inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm font-medium hover:bg-muted disabled:opacity-40';
const label = (v: Version) => '第 ' + v.version + ' 版 · ' +
  new Date(v.savedAt).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function useDraftSync<T>({ owner, scope, json, edited, pending, revision, apply, clearLocal }: {
  owner?: string; scope: string | null; json: string; edited: boolean; pending: boolean;
  revision?: string; apply: (value: T) => void; clearLocal: () => void;
}) {
  const current = useRef<Session | null>(null);
  const [state, setState] = useState<State>('loading');
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(0);
  const [view, setView] = useState<Pick<Session, 'owner' | 'url' | 'listing' | 'last' | 'blocked'>>();
  function snapshot(s: Session) {
    setView({ owner: s.owner, url: s.url, last: s.last, blocked: s.blocked,
      listing: s.listing && { ...s.listing, versions: s.listing.versions.map(v => ({ ...v })) } });
  }
  const active = (s: Session) => current.current === s && !!getToken() &&
    localStorage.getItem(SESSION_OWNER) === s.owner;

  async function load(s: Session, conflict = false) {
    if (!active(s)) return;
    setState('loading');
    setOpen(false);
    try {
      const { data } = await api.get<Listing>(s.url, { timeout: 12000 });
      if (!active(s)) return;
      s.listing = data;
      const head = data.versions[0];
      s.blocked = conflict || (!!head && !head.committed);
      snapshot(s);
      setSelected(0);
      setState(conflict ? 'conflict' : s.blocked ? 'choice' : 'ready');
    } catch {
      if (active(s)) setState('error');
    }
  }

  const loadSession = useEffectEvent(load);
  useEffect(() => {
    if (!owner || !scope) return;
    const s: Session = { url: '/editor-drafts/' + scope, owner };
    current.current = s;
    s.loaded = loadSession(s);
    return () => { current.current = null; };
  }, [owner, scope]);

  function failed(s: Session, error: unknown) {
    if (!active(s)) return;
    if ((error as { response?: { status?: number } }).response?.status === 409) {
      s.blocked = true;
      s.loaded = load(s, true);
    } else setState('error');
  }

  async function save(s: Session, content: string) {
    await s.loaded;
    while (s.writing) await s.writing;
    if (!active(s) || !s.listing || s.blocked || pending) throw new Error('請先確認草稿版本');
    if (s.last === content && !s.committed) return;
    const list = s.listing;
    setState('saving');
    s.writing = api.post<Version>(s.url, {
      expectedVersion: list.versions[0]?.version ?? 0,
      revision: scope === 'new' ? undefined : s.resolvedRevision ?? revision,
      content: JSON.parse(content),
    }, { timeout: 15000 }).then(({ data }) => {
      if (!active(s)) return;
      list.versions = [data, ...list.versions].slice(0, 30);
      s.last = content;
      s.committed = false;
      snapshot(s);
      setState('saved');
    }).catch(err => { failed(s, err); throw err; })
      .finally(() => { s.writing = undefined; });
    await s.writing;
  }

  const saveLatest = useEffectEvent(save);
  useEffect(() => {
    const s = current.current;
    if (!s || pending || !active(s)) return;
    if (state === 'error') {
      const retry = () => { s.loaded = loadSession(s, !!s.blocked); };
      const timer = setTimeout(retry, 20000);
      window.addEventListener('online', retry);
      return () => { clearTimeout(timer); window.removeEventListener('online', retry); };
    }
    if (!['ready', 'saved'].includes(state) || s.blocked || s.last === json ||
        (!edited && (s.last === undefined || s.committed))) return;
    const timer = setTimeout(() => { void saveLatest(s, json).catch(() => {}); }, 1250);
    return () => clearTimeout(timer);
  }, [owner, scope, json, edited, pending, revision, state, view]);

  async function prepareSave() {
    const s = current.current;
    if (!s || !active(s) || state === 'reading') throw new Error('尚未載入草稿');
    await save(s, json);
    if (!active(s)) throw new Error('請重新登入');
    return { editorVersion: s.listing!.versions[0].version, editorRevision: scope === 'new' ? undefined : s.resolvedRevision ?? revision };
  }

  function saved() {
    const s = current.current;
    if (s?.listing?.versions[0]) {
      s.listing.versions[0].committed = true;
      s.committed = true;
      s.resolvedRevision = undefined;
      snapshot(s);
      setState('ready');
    }
  }

  const session = view;
  const listing = session?.owner === owner && session?.url === '/editor-drafts/' + scope ? session?.listing : undefined;
  const head = listing?.versions[0];
  const busy = state === 'loading' || state === 'saving' || state === 'reading';

  async function restore(version: number, historical: boolean) {
    const s = current.current;
    if (!s || !active(s) || busy) return;
    setState('reading');
    try {
      const { data } = await api.get<{ content: T }>(s.url + '/' + version, { timeout: 12000 });
      if (!active(s)) return;
      if (s.blocked && !head?.committed && !historical && s.listing?.revision !== revision) historical = true;
      clearLocal();
      apply(data.content);
      if (s.blocked) s.resolvedRevision = s.listing?.revision;
      s.blocked = false;
      s.last = historical ? undefined : serializeDraft(data.content);
      s.committed = false;
      setOpen(false);
      setSelected(0);
      setState(historical ? 'ready' : 'saved');
      snapshot(s);
    } catch (err) { failed(s, err); }
  }

  const controls = owner && scope && <>
    {head && <button className={button} type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
      <History className="size-4" aria-hidden />版本紀錄
    </button>}
    <span aria-live="polite" className="py-1 text-xs text-muted-foreground">
      {state === 'error' ? '同步失敗，將自動重試' : state === 'saving' ? '同步中…' :
        state === 'reading' || state === 'loading' ? '讀取草稿中…' :
        state === 'saved' && session?.last === json && head ? '已同步 · 第 ' + head.version + ' 版' : ''}
    </span>
    {listing?.temporary && <span className="text-xs text-muted-foreground">預覽暫存，服務重啟後清除</span>}
    {session?.blocked && listing && !busy && <div role="alert" className="mb-2 flex w-full flex-wrap items-center gap-1 rounded-lg bg-muted p-2 text-sm">
      <span className="min-w-0 flex-1 basis-44 break-words">
        {state === 'choice' ? '找到未完成的草稿' : '其他裝置已更新，已暫停同步'}{head && ' · ' + label(head) + ' ' + head.title}
      </span>
      {head && <button className={button + ' text-primary'} type="button" onClick={() => restore(head.version, head.committed)}>
        {head.committed ? '取回已儲存版本' : '繼續最新草稿'}
      </button>}
      <button className={button} type="button" onClick={() => {
        const s = current.current;
        if (!s || !active(s)) return;
        s.resolvedRevision = listing.revision;
        s.blocked = false;
        s.last = undefined;
        snapshot(s);
        setState('ready');
      }}>保留目前內容</button>
    </div>}
    {open && head && <div className="mb-2 flex w-full flex-wrap items-center gap-2 rounded-lg border p-2 text-sm">
      <select className="h-11 min-w-0 max-w-full flex-1 basis-48 rounded-md border bg-background px-2" aria-label="選擇草稿版本"
        value={selected || head.version} onChange={e => setSelected(Number(e.target.value))}>
        {listing!.versions.map(v => <option key={v.version} value={v.version}>{label(v)} · {v.title || '未命名問卷'}</option>)}
      </select>
      <button type="button" disabled={busy} className={button + ' text-primary'} onClick={() => restore(selected || head.version, true)}>還原此版本</button>
      <span className="w-full text-xs text-muted-foreground">保留最近 30 版。還原後會新增版本，可用復原回到剛才的內容。</span>
    </div>}
  </>;
  return { controls, prepareSave, saved, failed: (error: unknown) => {
    if (current.current && (error as { response?: { status?: number } }).response?.status === 409) failed(current.current, error);
  } };
}
