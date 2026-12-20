import { api } from './api';
import { FILL_PREFIX, OUTBOX_PREFIX, clearFillDraft } from './draft-storage';
import { getToken } from './token';

export type FillSnapshot = {
  progress?: { answered: number; total: number };
  startedAt: string;
  startToken?: string;
  page?: string;
  answers: Record<string, unknown>;
};
export type DraftVersion = { scope: string; revision: string | null };
type Pending = DraftVersion & {
  id: string;
  revision: string;
  base: string | null;
  previous?: string;
  time: number;
  snapshot: FillSnapshot | null;
};
type SaveTimes = { updatedAt?: string; expiresAt?: string };
type Remote = SaveTimes & {
  revision: string | null;
  snapshot: FillSnapshot | null;
  submitted?: boolean;
};
type View = SaveTimes & {
  phase: 'checking' | 'choose' | 'conflict' | 'editing' | 'submitted' | 'changed';
  status: 'ready' | 'saving' | 'saved' | 'local' | 'failed' | 'readingFailed';
  hasAnswers: boolean;
  code?: string;
};
const day = 24 * 60 * 60 * 1000;

function pendingFor(scope: string) {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(OUTBOX_PREFIX)) continue;
      try {
        const item = JSON.parse(localStorage.getItem(key)!) as Pending;
        if (!item?.time || Date.now() - item.time >= day || item.time > Date.now()) localStorage.removeItem(key);
      } catch { localStorage.removeItem(key); }
    }
    const value = JSON.parse(localStorage.getItem(OUTBOX_PREFIX + scope) ?? 'null') as Pending | null;
    if (value?.scope === scope && value.revision && (!value.snapshot || value.snapshot.answers)) return value;
  } catch { /* The cloud is still usable when browser storage is unavailable. */ }
  return null;
}

// One writer per mounted survey. Only unsent edits survive locally across tab
// closure. A new edit can arrive while the preceding revision is in flight.
export class FillSync {
  private remote: Remote = { revision: null, snapshot: null };
  private pending?: Pending;
  private sending?: Promise<void>;
  private delay?: ReturnType<typeof setTimeout>;
  private epoch = 0;
  private active = false;
  private listener?: () => void;
  private state: View = { phase: 'checking', status: 'ready', hasAnswers: false };
  private readonly path: string;
  private readonly storage: string;
  private localSaved = false;

  constructor(private id: string, private scope: string, private guest?: string) {
    this.path = (guest ? '/public/tasks/' : '/tasks/') + id + '/draft';
    this.storage = OUTBOX_PREFIX + scope;
  }

  subscribe = (fn: () => void) => {
    this.listener = fn;
    return () => { this.listener = undefined; };
  };
  view = () => this.state;

  private update(patch: Partial<View>) {
    this.state = { ...this.state, ...patch };
    this.listener?.();
  }

  private get headers() {
    return this.guest ? { 'x-anon-token': this.guest } : undefined;
  }

  private async request<T>(op: string, data: object = {}) {
    const response = await api.post<T>(this.path, { op, scope: this.scope, ...data },
      { headers: this.headers, timeout: 12000 });
    return response.data;
  }

  start(legacy?: FillSnapshot) {
    this.active = true;
    this.pending = pendingFor(this.scope) ?? undefined;
    this.localSaved = !!this.pending;
    if (!this.pending && legacy) {
      this.pending = this.edit(legacy);
      this.persist();
    }
    void this.read();
    window.addEventListener('online', this.retry);
    window.addEventListener('pagehide', this.leave);
    document.addEventListener('visibilitychange', this.hide);
    return () => {
      if (this.pending && !this.sending) this.leave();
      this.active = false;
      ++this.epoch;
      clearTimeout(this.delay);
      window.removeEventListener('online', this.retry);
      window.removeEventListener('pagehide', this.leave);
      document.removeEventListener('visibilitychange', this.hide);
    };
  }

  private async read() {
    const epoch = ++this.epoch;
    try {
      const remote = await this.request<Remote>('read');
      if (!this.active || epoch !== this.epoch) return;
      if (remote.submitted) return this.finish();
      this.remote = remote;
      this.update({ updatedAt: remote.updatedAt, expiresAt: remote.expiresAt });
      const local = this.pending;
      if (local?.revision === remote.revision) this.ack(local);
      else if (local && local.base !== remote.revision) {
        if (local.previous !== remote.revision) {
          this.update({ phase: 'conflict', status: 'ready', code: undefined });
          return;
        }
        local.base = remote.revision;
        this.persist();
      }
      const snapshot = this.pending ? this.pending.snapshot : remote.snapshot;
      this.update({
        phase: snapshot ? 'choose' : 'editing',
        status: this.pending ? 'local' : snapshot ? 'saved' : 'ready',
        hasAnswers: !!snapshot,
      });
      if (this.pending) void this.flush();
    } catch (err) {
      if (!this.active || epoch !== this.epoch) return;
      if (isStale(err)) this.update({ phase: 'changed' });
      else this.update({ phase: this.pending?.snapshot ? 'choose' : 'editing', status: 'readingFailed' });
    }
  }

  private edit(snapshot: FillSnapshot | null): Pending {
    return { id: this.id, scope: this.scope, snapshot, revision: crypto.randomUUID(), time: Date.now(),
      base: this.remote.revision, previous: this.sending ? this.pending?.previous ?? this.pending?.revision : undefined };
  }

  private persist() {
    try {
      localStorage.setItem(this.storage, JSON.stringify(this.pending));
      this.localSaved = true;
    } catch { this.localSaved = false; }
  }

  change(snapshot: FillSnapshot | null) {
    if (!this.active || this.state.phase !== 'editing') return;
    this.pending = this.edit(snapshot);
    this.persist();
    this.update({ hasAnswers: !!snapshot, code: undefined, status: navigator.onLine ? 'saving' : this.localStatus() });
    this.schedule(850);
  }

  private localStatus() { return this.localSaved ? 'local' : 'failed'; }

  private schedule(ms: number) {
    clearTimeout(this.delay);
    if (this.active && navigator.onLine) this.delay = setTimeout(() => void this.flush(), ms);
  }

  private ack(edit: Pending) {
    this.remote = { revision: edit.revision, snapshot: edit.snapshot };
    if (this.pending === edit) {
      this.pending = undefined;
      try {
        if (JSON.parse(localStorage.getItem(this.storage) ?? 'null')?.revision === edit.revision) {
          localStorage.removeItem(this.storage);
        }
        const key = FILL_PREFIX + this.id;
        if (JSON.parse(sessionStorage.getItem(key) ?? 'null')?.scope === this.scope) sessionStorage.removeItem(key);
      } catch { /* Never remove another tab's unsent edits. */ }
      this.update({ status: edit.snapshot ? 'saved' : 'ready' });
    } else if (this.pending) {
      this.pending.base = edit.revision;
      this.pending.previous = undefined;
      this.persist();
    }
  }

  private command(item: Pending) {
    return { revision: item.revision, base: item.base, snapshot: item.snapshot };
  }

  private async write(item: Pending) {
    this.update({ status: 'saving' });
    try {
      const result = await this.request<Remote>('save', this.command(item));
      if (!this.active || this.state.phase === 'submitted') return;
      if (result.submitted) return this.finish();
      if (result.revision !== item.revision) throw new Error('Missing draft receipt');
      this.update({ updatedAt: result.updatedAt, expiresAt: result.expiresAt });
      this.ack(item);
    } catch (err) {
      if (!this.active || this.state.phase === 'submitted') return;
      if (isStale(err)) {
        this.update({ phase: 'checking' });
        await this.read();
      } else {
        this.update({ status: this.localStatus() });
        const status = httpStatus(err);
        if (!status || status >= 500 || status === 429) this.schedule(8000);
      }
    }
  }

  async flush() {
    while (this.sending) await this.sending;
    while (this.active && this.pending && !this.sending && navigator.onLine &&
      (this.state.phase === 'editing' || this.state.phase === 'choose')) {
      clearTimeout(this.delay);
      this.sending = this.write(this.pending);
      try { await this.sending; } finally { this.sending = undefined; }
      if (this.state.status !== 'saving') break;
    }
  }

  retry = () => {
    if (this.state.status === 'readingFailed' && !this.pending) {
      this.update({ phase: 'checking' });
      void this.read();
    }
    else void this.flush();
  };

  private hide = () => { if (document.hidden) void this.flush(); };
  private leave = () => {
    const edit = this.pending;
    if (!edit || !navigator.onLine || this.state.phase !== 'editing') return;
    // Browser keepalive is best effort and size limited. The durable outbox
    // remains until a later read confirms this exact revision.
    const headers = new Headers({ 'Content-Type': 'application/json', ...this.headers });
    if (!this.guest) {
      const token = getToken();
      if (!token) return;
      headers.set('Authorization', 'Bearer ' + token);
    }
    void fetch(api.getUri({ url: this.path }), {
      method: 'POST', headers, keepalive: true, credentials: 'include',
      body: JSON.stringify({ op: 'save', scope: this.scope, ...this.command(edit) }),
    }).catch(() => {});
  };

  choose(choice: 'local' | 'remote' | 'discard') {
    const local = this.pending;
    const snapshot = choice === 'discard' ? null : choice === 'local' && local ? local.snapshot : this.remote.snapshot;
    if (choice === 'remote' && local) {
      this.pending = undefined;
      try {
        if (pendingFor(this.scope)?.revision === local.revision) localStorage.removeItem(this.storage);
      } catch { /* Storage may be blocked. */ }
    }
    this.update({ phase: 'editing', hasAnswers: !!snapshot, status: snapshot ? 'saved' : 'ready', code: undefined });
    if (choice === 'discard' || (choice === 'local' && local)) this.change(snapshot);
    return snapshot;
  }

  async beforeSubmit(): Promise<DraftVersion | null> {
    await this.flush();
    if (!this.active || this.pending || !navigator.onLine || this.state.phase !== 'editing') return null;
    return { scope: this.scope, revision: this.remote.revision };
  }

  submitFailed(err: unknown) {
    if (isStale(err) && this.active) {
      if (!this.pending && this.remote.snapshot) {
        this.pending = this.edit(this.remote.snapshot);
        this.persist();
      }
      this.update({ phase: 'checking' });
      void this.read();
    }
  }

  async issue() {
    const result = await this.request<{ code: string; submitted?: boolean }>('issue', { revision: this.remote.revision });
    if (result.submitted) return this.finish();
    if (!this.pending && this.active) this.update({ code: result.code });
  }

  async redeem(code: string) {
    const result = await this.request<{ token: string }>('redeem', { code });
    return result.token;
  }

  finish() {
    ++this.epoch;
    clearTimeout(this.delay);
    this.pending = undefined;
    try { clearFillDraft(FILL_PREFIX + this.id, this.scope); } catch { /* Storage may be disabled. */ }
    this.update({ phase: 'submitted', hasAnswers: false, code: undefined });
  }
}

function httpStatus(err: unknown) { return (err as { response?: { status?: number } })?.response?.status; }
export function isStale(err: unknown) { return httpStatus(err) === 412; }
