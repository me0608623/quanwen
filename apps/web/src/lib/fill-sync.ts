import { sessionOwner } from './session-owner';
import { api } from './api';
import { FILL_PREFIX, OUTBOX_PREFIX, clearFillDraft } from './draft-storage';
import { getToken } from './token';

export type FillSnapshot = {
  pendingItem?: string;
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
  peerUpdated?: boolean;
  comparison?: { local?: FillSnapshot['progress']; remote?: FillSnapshot['progress']; localTime: number };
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
  private readonly owner = sessionOwner();
  private running = false;
  private get active() {
    return this.running && this.owner === sessionOwner();
  }
  private listener?: () => void;
  private state: View = { phase: 'checking', status: 'ready', hasAnswers: false };
  private readonly path: string;
  private readonly storage: string;
  private localSaved = false;
  private superseded = false;
  private writingRevision?: string;

  // Only publish a revision or a completion signal. Answers and credentials
  // stay out of the transient cross-tab notification.
  private get signalKey() { return 'qw_fill_update:' + this.scope; }

  private notify(value: string) {
    try {
      localStorage.setItem(this.signalKey, value);
      localStorage.removeItem(this.signalKey);
    } catch { /* The server still checks the revision on save and submit. */ }
  }

  private onStorage = (event: StorageEvent) => {
    if (!this.active || this.state.phase === 'submitted' || this.state.phase === 'changed') return;
    if (event.key === this.storage && this.pending && !this.ownsPending()) {
      this.update({ status: 'failed', peerUpdated: true });
    }
    if (event.key !== this.signalKey || !event.newValue || event.newValue === this.remote.revision) return;
    this.update({ peerUpdated: true, code: undefined });
    if (event.newValue === 'submitted') {
      // A storage event alone is never authority to erase a draft.
      void this.request<Remote>('read').then(result => {
        if (this.active && result.submitted) this.finish(false);
      }).catch(() => { /* Recheck before allowing submission. */ });
    }
  };

  private offline = () => {
    if (this.pending) this.update({ status: this.localStatus() });
  };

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
    if (!this.active) throw new Error('填答身分已變更');
    const response = await api.post<T>(this.path, { op, scope: this.scope, ...data },
      { headers: this.headers, timeout: 12000 });
    if (!this.active) throw new Error('填答身分已變更');
    return response.data;
  }

  start(legacy?: FillSnapshot) {
    if (this.owner !== sessionOwner()) return () => {};
    this.running = true;
    this.pending = pendingFor(this.scope) ?? undefined;
    this.localSaved = !!this.pending;
    this.superseded = false;
    // A failed initial read must not turn an offline edit into a new draft.
    // Its saved base remains the server precondition until a read succeeds.
    if (this.pending) this.remote = { revision: this.pending.base, snapshot: null };
    if (!this.pending && legacy) {
      this.pending = this.edit(legacy);
      this.persist();
    }
    void this.read();
    window.addEventListener('online', this.resume);
    window.addEventListener('pageshow', this.pageshow);
    window.addEventListener('offline', this.offline);
    window.addEventListener('storage', this.onStorage);
    window.addEventListener('pagehide', this.leave);
    document.addEventListener('visibilitychange', this.hide);
    return () => {
      if (this.pending && !this.sending) this.leave();
      this.running = false;
      ++this.epoch;
      clearTimeout(this.delay);
      window.removeEventListener('online', this.resume);
      window.removeEventListener('pageshow', this.pageshow);
      window.removeEventListener('offline', this.offline);
      window.removeEventListener('storage', this.onStorage);
      window.removeEventListener('pagehide', this.leave);
      document.removeEventListener('visibilitychange', this.hide);
    };
  }

  private async read(compare = false) {
    const epoch = ++this.epoch;
    try {
      const remote = await this.request<Remote>('read');
      if (!this.active || epoch !== this.epoch) return;
      if (remote.submitted) return this.finish(false);
      // Checking progress is not an edit. Only build a comparison if the
      // server really moved, retaining the original save time of this copy.
      if (compare && !this.pending && this.remote.snapshot) {
        if (remote.revision === this.remote.revision) {
          this.update({ phase: 'editing', status: 'saved', peerUpdated: false });
          return;
        }
        this.pending = { ...this.edit(this.remote.snapshot), time: Date.parse(this.state.updatedAt ?? '') };
        this.localSaved = false;
      }
      this.remote = remote;
      this.update({ updatedAt: remote.updatedAt, expiresAt: remote.expiresAt, peerUpdated: false });
      const local = this.pending;
      if (local?.revision === remote.revision) this.ack(local);
      else if (local && local.base !== remote.revision) {
        if (local.previous !== remote.revision) {
          this.update({ phase: 'conflict', status: 'ready', code: undefined, comparison: {
            local: local.snapshot?.progress, remote: remote.snapshot?.progress, localTime: local.time,
          } });
          return;
        }
        this.rebase(local, remote.revision);
      }
      const snapshot = this.pending ? this.pending.snapshot : remote.snapshot;
      this.update({
        phase: snapshot ? 'choose' : 'editing',
        status: this.pending ? this.localStatus() : snapshot ? 'saved' : 'ready',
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
      base: this.remote.revision, previous: this.writingRevision ?? this.pending?.previous };
  }

  private ownsPending() {
    if (!this.localSaved) return !this.superseded;
    try {
      if (JSON.parse(localStorage.getItem(this.storage) ?? 'null')?.revision !== this.pending?.revision) {
        this.localSaved = false;
        this.superseded = true;
      }
    } catch { this.localSaved = false; }
    return !this.superseded;
  }

  private persist() {
    this.superseded = false;
    try {
      localStorage.setItem(this.storage, JSON.stringify(this.pending));
      this.localSaved = true;
    } catch { this.localSaved = false; }
  }

  private rebase(item: Pending, base: string) {
    item.base = base;
    item.previous = undefined;
    // A receipt only updates metadata. Another tab may have replaced the
    // queued answers or sign-out may have cleared them while we waited.
    if (this.ownsPending() && this.localSaved) this.persist();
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

  private clearLocalCopy(edit: Pending) {
    try {
      const stored = JSON.parse(localStorage.getItem(this.storage) ?? 'null');
      if (stored?.scope === this.scope && stored.revision === edit.revision) {
        localStorage.removeItem(this.storage);
      }
    } catch { /* Never remove another tab's unsent edits. */ }
    // A legacy tab copy would be imported again on the next visit, even
    // after the respondent chose to keep the cloud version.
    try {
      const key = FILL_PREFIX + this.id;
      if (JSON.parse(sessionStorage.getItem(key) ?? 'null')?.scope === this.scope) sessionStorage.removeItem(key);
    } catch { /* Session storage can be unavailable independently. */ }
  }

  private ack(edit: Pending) {
    this.remote = { revision: edit.revision, snapshot: edit.snapshot };
    this.update({ peerUpdated: false });
    if (this.pending === edit) {
      this.pending = undefined;
      this.clearLocalCopy(edit);
      this.update({ status: edit.snapshot ? 'saved' : 'ready' });
    } else if (this.pending) {
      this.rebase(this.pending, edit.revision);
      if (!navigator.onLine || this.superseded) this.update({ status: this.localStatus(), peerUpdated: this.superseded });
    }
  }

  private command(item: Pending) {
    const {pendingItem, ...snapshot} = item.snapshot ?? {};
    return { revision: item.revision, base: item.base, snapshot: item.snapshot ? snapshot : null,
      ...(!this.guest && pendingItem && {pendingItem}) };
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
      this.notify(item.revision);
    } catch (err) {
      if (!this.active || this.state.phase === 'submitted') return;
      if (isStale(err)) {
        this.update({ phase: 'checking' });
        await this.read();
      } else {
        this.update({ status: this.localStatus() });
        const status = httpStatus(err);
        if (!status || status >= 500 || status === 429 || status === 408) {
          // The server may have committed this exact edit before the socket
          // closed. A later edit must recognise the missing receipt.
          if (this.pending === item && !item.previous) {
            item.previous = item.revision;
            if (this.ownsPending() && this.localSaved) this.persist();
          }
          this.schedule(8000);
        }
      }
    }
  }

  async flush() {
    while (this.sending) await this.sending;
    while (this.active && this.pending && !this.sending && navigator.onLine &&
      (this.state.phase === 'editing' || this.state.phase === 'choose')) {
      clearTimeout(this.delay);
      if (!this.ownsPending()) {
        this.update({ status: 'failed', peerUpdated: true });
        break;
      }
      this.writingRevision = this.pending.revision;
      this.sending = this.write(this.pending);
      try { await this.sending; } finally {
        this.sending = undefined;
        this.writingRevision = undefined;
      }
      if (this.state.status !== 'saving') break;
    }
  }

  retry = () => {
    if (this.state.status === 'readingFailed' && !this.pending) {
      this.update({ phase: 'checking' });
      void this.read(!!this.remote.snapshot);
    }
    else void this.flush();
  };

  private probing = false;
  private pageshow = (e: PageTransitionEvent) => { if (e.persisted) void this.resume(); };
  private hide = () => { if (document.hidden) void this.flush(); else void this.resume(); };

  // On return from another device, a restored browser tab or lost connection,
  // compare versions. Never inject a different copy into an active editor.
  private resume = async () => {
    if (!this.active || !navigator.onLine || this.probing || this.sending) return;
    if (this.pending || this.state.status === 'readingFailed') return this.retry();
    if (this.state.phase !== 'editing' && this.state.phase !== 'choose') return;
    const epoch = this.epoch;
    const base = this.remote.revision;
    this.probing = true;
    try {
      const latest = await this.request<Remote>('read');
      if (!this.active || epoch !== this.epoch) return;
      if (latest.submitted === true) return this.finish(false);
      if (base !== this.remote.revision || this.pending || this.sending) return;
      if (latest.revision !== base) this.update({ peerUpdated: true, code: undefined });
    } catch (error) {
      if (this.active && epoch === this.epoch && isStale(error)) this.update({ phase: 'changed' });
    } finally {
      this.probing = false;
    }
  };
  private leave = () => {
    const edit = this.pending;
    if (!this.active || !edit || !navigator.onLine || this.state.phase !== 'editing' || !this.ownsPending()) return;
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
    if (!this.active) return null;
    const local = this.pending;
    const snapshot = choice === 'discard' ? null : choice === 'local' && local ? local.snapshot : this.remote.snapshot;
    if (choice === 'local' && local && this.state.phase === 'choose') {
      // Resuming does not edit the answers. Keep the revision, its predecessor
      // and its original deadline even if the read failed or a save is pending.
      this.update({ phase: 'editing', hasAnswers: !!snapshot, status: this.sending ? 'saving' : this.localStatus() });
      if (!this.sending) void this.flush();
      return snapshot;
    }
    if (choice === 'remote' && local) {
      this.pending = undefined;
      this.clearLocalCopy(local);
    }
    this.update({ phase: 'editing', hasAnswers: !!snapshot, status: snapshot ? 'saved' : 'ready', code: undefined });
    if (choice === 'discard' || (choice === 'local' && local)) this.change(snapshot);
    return snapshot;
  }

  async beforeSubmit(): Promise<DraftVersion | null> {
    await this.flush();
    if (!this.active || this.pending || !navigator.onLine || this.state.phase !== 'editing') return null;
    if (this.state.status === 'readingFailed') { this.retry(); return null; }
    if (this.state.peerUpdated || pendingFor(this.scope)) {
      this.review();
      return null;
    }
    return { scope: this.scope, revision: this.remote.revision };
  }

  review = () => {
    if (!this.active || this.sending || this.state.phase === 'submitted') return;
    // Prefer an outstanding edit over a stale server copy. Reading a conflict
    // must never publish the old form into a different tab's outbox.
    const queued = pendingFor(this.scope);
    if (queued && (!this.pending || this.superseded)) {
      this.pending = queued;
      this.localSaved = true;
      this.superseded = false;
    }
    const compare = this.state.phase === 'editing';
    this.update({ phase: 'checking', peerUpdated: false });
    void this.read(compare);
  };

  submitFailed(err: unknown) {
    if (isStale(err)) this.review();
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

  finish(broadcast = true) {
    if (this.state.phase === 'submitted') return;
    ++this.epoch;
    clearTimeout(this.delay);
    this.pending = undefined;
    try { clearFillDraft(FILL_PREFIX + this.id, this.scope); } catch { /* Storage may be disabled. */ }
    this.update({ phase: 'submitted', hasAnswers: false, code: undefined });
    if (broadcast) this.notify('submitted');
  }
}

function httpStatus(err: unknown) { return (err as { response?: { status?: number } })?.response?.status; }
export function isStale(err: unknown) { return httpStatus(err) === 412; }
