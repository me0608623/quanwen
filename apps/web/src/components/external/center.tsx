'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight, Check, Copy, Gift, RefreshCw, Tickets, Plus, Link2 } from 'lucide-react';
import { PaperPage } from '@/components/paper/workspace';
import p from '@/components/paper/workspace.module.css';
import { useMe } from '@/hooks/use-auth';
import { useWallet } from '@/hooks/use-wallet';
import { api } from '@/lib/api';
import { extractApiError } from '@/lib/extract-error';
import s from './center.module.css';
import { GoogleGuide, participantLink, Rehearsal } from './connection';
import { Reviews, browserSignal } from './review';
import { SyncDesk } from './sync-desk';
import { ExternalReport } from './report';

type Campaign = {
  id: string;
  title: string;
  link: string;
  mode: 'fixed' | 'draw';
  amount: number;
  capacity: number;
  slots: number;
  deadline: string;
  expired: boolean;
  settled_at: string | null;
  refunded: number | null;
  google: boolean;
  review_all?: boolean;
  sheet: boolean;
  connected: boolean;
  research: boolean;
  prefill_key: string | null;
  form_outline: Record<string, number> | null;
  sync_detail: { next: string; busy: boolean; more: boolean; pages: number; rows: number } | null;
  collecting: boolean;
  last_sync: string | null;
  grant_expires?: string | null;
  grant_at?: string | null;
  source_count?: number | null;
  issued_at?: string | null;
  conflicts?: number;
  filled?: boolean;
  sync_error: string | null;
  form_id: string | null;
  issued: number | null;
  verified: number;
  paid: number;
  code: string | null;
  verified_at: string | null;
  paid_at: string | null;
  review_state: 'pending' | 'approved' | 'declined' | 'appealed' | 'rejected' | null;
  review_reason: string | null;
  review_at: string | null;
  decision: string | null;
  reviewing: number | null;
  rejected: number | null;
  audit_result: {
    ok: boolean;
    problems: string[];
    prizes: number;
    amount: number;
    budget: number;
    remaining: number;
    refund: number;
    restored: number;
  } | null;
  audited_at: string | null;
  commitment: string;
};
function CampaignOutcome({ c }: { c: Campaign }) {
  const budget = c.amount * c.slots;
  const disbursed = c.paid * c.amount;
  const reserved = c.settled_at ? 0 : budget - disbursed;
  const openDraw = c.mode === 'draw' && !c.settled_at;
  const mismatch =
    c.audit_result?.ok === false ||
    disbursed + reserved + (c.refunded ?? 0) !== budget ||
    reserved < 0 ||
    c.paid > c.verified;
  const rate = c.issued
    ? ((100 * c.verified) / c.issued).toLocaleString('zh-TW', { maximumFractionDigits: 1 }) + '%'
    : '—';
  const cost = mismatch
    ? '待對帳'
    : !c.verified
      ? '—'
      : openDraw
        ? '待開獎'
        : (disbursed / c.verified).toLocaleString('zh-TW', { maximumFractionDigits: 2 }) + ' 問幣';
  return (
    <section aria-label="活動成效" className={s.outcome}>
      <dl>
        {[
          ['領碼核對率', rate],
          ['每份核對成本', cost],
          ['已入帳人數', c.paid + ' 人'],
        ].map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <details>
        <summary>查看計算方式與預算</summary>
        <p>
          核對 {c.verified} 份 ÷ 領碼 {c.issued} 人。待複核或申訴 {c.reviewing ?? 0} 份，未通過{' '}
          {c.rejected ?? 0} 份。
        </p>
        <p>每份成本為已發放問幣 ÷ 已核對份數。未媒合的來源回覆不列入，抽獎於開獎後計算。</p>
        <p>
          總預算 {budget} 問幣 · 已發 {disbursed} · 預留 {reserved} · 已退 {c.refunded ?? 0}
        </p>
        <p>
          {mismatch
            ? '金額有差異，請先對帳。'
            : c.audit_result?.ok
              ? '已完成帳務核對。'
              : '依活動紀錄試算，請使用下方「立即對帳」核實。'}
        </p>
      </details>
    </section>
  );
}
type Result = {
  id: string;
  seed: string;
  tickets: { ticket: string; score: string; mine: boolean; won: boolean }[];
};
type Refresh = () => Promise<void>;
const date = (v: string) =>
  new Date(v).toLocaleString('zh-TW', {
    month: 'numeric',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

function Overview({
  items,
  filter,
  change,
}: {
  items: Campaign[];
  filter: string;
  change: (key: string) => void;
}) {
  const active = items.filter((c) => !c.settled_at);
  const sum = (f: (c: Campaign) => number) => items.reduce((v, c) => v + f(c), 0).toLocaleString('zh-TW');
  const metrics = [
    ['收樣中', active.filter((c) => !c.expired && (!c.google || c.connected) && !c.filled).length + ' 場'],
    ['研究來源回覆', sum((c) => c.source_count ?? 0) + ' 份'],
    ['已核對', sum((c) => c.verified) + ' 份'],
    ['待複核或申訴', sum((c) => c.reviewing ?? 0) + ' 份'],
    ['已發放', sum((c) => c.paid * c.amount) + ' 問幣'],
    ['仍預留', sum((c) => (c.settled_at ? 0 : (c.slots - c.paid) * c.amount)) + ' 問幣'],
  ];
  return (
    <section className={s.overview} aria-label="收樣與獎勵總覽">
      <div className={s.actions}>
        <h2 className={s.heading}>收樣與獎勵總覽</h2>
        <label>
          篩選活動　
          <select value={filter} onChange={(e) => change(e.target.value)}>
            <option value="all">全部活動</option>
            <option value="live">尚未結算</option>
            <option value="held">待複核或申訴</option>
            <option value="issues">同步或對帳異常</option>
            <option value="draw">抽獎活動</option>
          </select>
        </label>
      </div>
      <dl>
        {metrics.map(([label, v]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p className={s.hint}>
        總計含全部活動。抽獎 {items.filter((c) => c.mode === 'draw' && c.settled_at).length} 場已結算，
        {active.filter((c) => c.mode === 'draw').length} 場待開獎。研究來源回覆僅計啟用進階研究的活動。
      </p>
    </section>
  );
}

export function ExternalCenter({ manage = false, id }: { manage?: boolean; id?: string }) {
  const { data: me } = useMe();
  const client = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState('');
  const view = manage ? 'mine' : 'join';
  const q = useQuery({
    queryKey: ['external', me?.id, view, id],
    enabled: !!me,
    queryFn: async ({ signal }) =>
      (await api.get<{ items: Campaign[]; google: boolean }>('/external', { params: { view, id }, signal }))
        .data,
    refetchInterval: (query) =>
      query.state.data?.items.some(
        (c) =>
          !c.settled_at &&
          (manage ? c.sync_detail?.more || c.sync_detail?.busy : c.code && !c.paid_at && !c.verified_at),
      )
        ? 15000
        : 60000,
    retry: 1,
  });
  async function refresh() {
    await Promise.all([
      client.invalidateQueries({ queryKey: ['external'] }),
      client.invalidateQueries({ queryKey: ['wallet'] }),
    ]);
  }
  useEffect(() => {
    if (!manage || !me?.id || !location.hash) return;
    const value = location.hash.slice(1);
    const params = new URLSearchParams(value);
    if (!params.has('state') && value !== 'cancelled') return;
    history.replaceState(history.state, '', location.pathname);
    if (value === 'cancelled') {
      setNotice('已取消 Google 授權。');
      return;
    }
    setNotice('正在確認表單與識別碼欄位…');
    void api
      .post('/external/google/complete', { state: params.get('state'), code: params.get('code') })
      .then(async () => {
        // The initial list can still be loading from before the grant. Invalidation alone
        // can reuse its in-flight promise and render the disconnected snapshot for a minute.
        const key = ['external', me.id, 'mine'];
        await client.cancelQueries({ queryKey: key });
        await client.invalidateQueries({ queryKey: key });
        setNotice('授權完成，系統將自動同步。');
      })
      .catch((e) => setNotice(extractApiError(e, '連線失敗，請重新授權。')));
  }, [manage, me?.id, client]);
  const items = q.data?.items ?? [];
  const [filter, changeFilter] = useState('all');
  const issues = (c: Campaign) => !!(c.sync_error || c.conflicts || c.audit_result?.ok === false);
  const shown = items.filter(
    (c) =>
      !manage ||
      filter === 'all' ||
      (filter === 'live' && !c.settled_at) ||
      (filter === 'issues' && issues(c)) ||
      (filter === 'held' && !!c.reviewing) ||
      (filter === 'draw' && c.mode === 'draw'),
  );
  const failures = items.filter((c) => !c.settled_at && c.sync_error);
  const formOpen = manage && q.data && (creating || !items.length);
  return (
    <PaperPage
      paper={manage ? 'dashboard' : 'tasks'}
      title={manage ? '外部問卷獎勵與抽獎' : '外部問卷獎勵'}
      description={
        manage ? '沿用原有表單，從核對答卷到發放問幣' : '帶著專屬識別碼填答，回來查詢核對與開獎結果'
      }
    >
      <div className={s.wrap}>
        <nav className={s.actions}>
          <Link href={manage ? '/dashboard' : id ? '/tasks/external' : '/tasks'} className={s.back}>
            <ArrowLeft size={17} />
            {manage ? '我的問卷' : id ? '全部活動' : '填問卷'}
          </Link>
          <div className={s.actions}>
            <button className={p.button} disabled={q.isFetching} onClick={() => void refresh()}>
              <RefreshCw size={16} />
              更新狀態
            </button>
            {manage && !!items.length && (
              <button className={p.primary} onClick={() => setCreating(!creating)}>
                <Plus size={17} />
                {creating ? '收起表單' : '新增活動'}
              </button>
            )}
          </div>
        </nav>
        {manage && !!items.length && <Overview items={items} filter={filter} change={changeFilter} />}
        {manage && me?.role === 'admin' && <Reviews member={me.id} refresh={refresh} />}
        {manage && failures.length > 0 && (
          <p role="alert" className={s.note}>
            {failures.length} 個活動同步異常。
            <a className={s.back} onClick={() => changeFilter('all')} href={'#campaign-' + failures[0].id}>
              查看並修復
            </a>
          </p>
        )}
        {notice && (
          <p role="status" className={s.note}>
            {notice}
          </p>
        )}
        {q.isError || (!me && !q.isPending) ? (
          <p role="alert">活動暫時無法載入，請再試一次。</p>
        ) : !q.data ? (
          <p role="status">正在取得活動…</p>
        ) : (
          <div className={formOpen ? s.columns : s.list}>
            {formOpen && (
              <Create
                google={q.data.google}
                refresh={async () => {
                  await refresh();
                  setCreating(false);
                  changeFilter('all');
                }}
              />
            )}
            {!items.length ? (
              manage ? (
                <Guide />
              ) : (
                <section className={s.empty}>
                  <Tickets size={36} />
                  <h2>{id ? '目前無法參加這個活動' : '目前沒有可參加的外部問卷'}</h2>
                  <p>
                    {id
                      ? '活動可能已截止、尚未連線，或是由你建立。'
                      : '你參加過的活動和開獎結果也會保留在這裡。'}
                  </p>
                  <Link href="/tasks" className={p.button}>
                    瀏覽其他問卷 <ArrowUpRight size={17} />
                  </Link>
                </section>
              )
            ) : (
              <section className={s.list}>
                <h2 className={s.heading}>
                  {manage ? '我的活動' : id ? '活動詳情' : '可參加與已參加的活動'}{' '}
                  <small>{shown.length} 筆</small>
                </h2>
                {!shown.length && (
                  <p className={s.hint}>
                    沒有符合條件的活動。
                    <button className={s.back} onClick={() => changeFilter('all')}>
                      顯示所有活動
                    </button>
                  </p>
                )}
                {shown.map((c) => (
                  <Card key={c.id} member={me?.id ?? ''} c={c} owner={manage} refresh={refresh} />
                ))}
              </section>
            )}
          </div>
        )}
      </div>
    </PaperPage>
  );
}

function Guide() {
  return (
    <aside className={s.guide}>
      <Tickets size={34} />
      <h2>發放獎勵前，先加一題</h2>
      <ol>
        <li>
          <b>在外部表單新增必填簡答</b>
          <p>題目命名為「券問識別碼」。請填答者將券問提供的專屬代碼貼入這一題。</p>
        </li>
        <li>
          <b>分享活動連結</b>
          <p>參加者登入券問後領碼，再前往原表單作答。直接分享原表單將無法取得代碼。</p>
        </li>
        <li>
          <b>核對回覆，發放問幣</b>
          <p>人工核對時，從已交卷的回覆複製代碼，並填入固定的回覆編號。Google 同步模式會自動比對。</p>
        </li>
      </ol>
      <p className={s.note}>每個帳號在同一活動只可參加一次。問幣會先預留，額滿或結算時退還未用部分。</p>
    </aside>
  );
}

function Create({ google, refresh }: { google: boolean; refresh: Refresh }) {
  const wallet = useWallet();
  const [mode, setMode] = useState('fixed'),
    [method, setMethod] = useState('manual');
  const auto = method !== 'manual',
    sheet = method === 'sheet';
  const [capacity, cap] = useState('10'),
    [amount, coins] = useState('5'),
    [slots, winners] = useState('1');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const requestId = useRef('');
  const [source, setSource] = useState('');
  const n = Number(mode === 'fixed' ? capacity : slots),
    budget = n * Number(amount);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      requestId.current ||= crypto.randomUUID();
      await api.post('/external', {
        title: data.get('title'),
        link: data.get('link'),
        mode,
        amount: Number(amount),
        capacity: Number(capacity),
        slots: n,
        days: Number(data.get('days')),
        google: auto,
        reviewAll: method === 'google' && data.get('reviewAll') === 'on',
        sheet,
        research: data.get('research') === 'on',
        requestId: requestId.current,
      });
      await refresh();
    } catch (e) {
      setError(extractApiError(e, '尚未確認是否建立成功，請更新狀態。'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className={s.panel} onSubmit={submit}>
      <h2>
        <Gift size={22} />
        建立獎勵活動
      </h2>
      <label>
        活動名稱
        <input name="title" required maxLength={80} placeholder="例如｜夏日飲品偏好調查" />
      </label>
      <label>
        外部填答網址
        <input
          name="link"
          onChange={(e) => setSource(e.target.value)}
          type="url"
          pattern="https://.+"
          maxLength={1500}
          required
          placeholder="https://…"
        />
      </label>
      <label>
        核對方式
        <select value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="manual">人工核對 · 適用各種表單</option>
          <option value="google" disabled={!google}>
            Google 表單自動同步{!google ? '（尚未設定）' : ''}
          </option>
          <option value="sheet" disabled={!google}>
            Google 試算表自動同步 · 人工複核
          </option>
        </select>
      </label>
      <p className={s.hint}>
        {sheet
          ? '先貼外部公開作答網址。建立後連接 Google 試算表，系統會自動同步，複核後才發獎。'
          : auto
            ? '請貼上完整的 /viewform 網址，建立後再授權。授權完成前不會開放參加。'
            : '請先在原表單加入「券問識別碼」必填簡答。人工模式由你確認交卷，無法自動查驗外部回覆。'}
      </p>
      {method === 'google' && (
        <label className={s.consent}>
          <input name="reviewAll" type="checkbox" />
          先逐筆確認有效名單，再發放或列入抽獎
        </label>
      )}
      <GoogleGuide source={source} automatic={auto && !sheet} />
      <label className={s.consent}>
        <input type="checkbox" name="research" />
        啟用進階研究分析（選填）
      </label>
      <p className={s.hint}>
        請確認已告知所有填答者並取得同意。啟用後會按回覆編號摘要保存選項代碼、量尺及文字主題分類，含未領獎的來源回覆，供分組分析與去識別匯出。不保存自由文字原文。活動建立後無法追溯開啟。
      </p>
      <fieldset className={s.choice}>
        <legend>獎勵方式</legend>
        {['fixed', 'draw'].map((v, i) => (
          <label key={v}>
            <input type="radio" name="mode" checked={mode === v} onChange={() => setMode(v)} />
            {i ? '問幣抽獎' : '每份發放'}
          </label>
        ))}
      </fieldset>
      <div className={s.pair}>
        <label>
          有效份數上限
          <input
            type="number"
            min="1"
            max="500"
            value={capacity}
            required
            onChange={(e) => cap(e.target.value)}
          />
        </label>
        <label>
          {mode === 'fixed' ? '每份問幣' : '每名問幣'}
          <input
            type="number"
            min="1"
            max="1000"
            required
            value={amount}
            onChange={(e) => coins(e.target.value)}
          />
        </label>
        {mode === 'draw' && (
          <label>
            中獎名額
            <input
              type="number"
              min="1"
              max={capacity}
              value={slots}
              required
              onChange={(e) => winners(e.target.value)}
            />
          </label>
        )}
        <label>
          開放天數
          <input type="number" min="1" max="90" required name="days" defaultValue="7" />
        </label>
      </div>
      <div className={s.note}>
        <strong>預留 {budget.toLocaleString()} 問幣</strong>
        {wallet.data && <span> · 可用 {wallet.data.cashBalance.toLocaleString()}</span>}
        <p>
          每份達 100 問幣可能需要平台複核。單筆達 500 或累計預留達 10,000 問幣，至少等待 15
          分鐘並由平台獨立複核。 依核對順序計入，額滿且核對完成後結算。
          {auto ? '截止後完成最後同步才結算。' : '截止後保留 24 小時人工核對。'}
          未用問幣退回錢包。
        </p>
      </div>
      {error && <p role="alert">{error}</p>}
      <Rehearsal
        key={source + method + mode + amount + capacity + slots}
        source={source}
        automatic={auto}
        sheet={sheet}
        amount={Number(amount)}
        slots={Number(slots)}
        capacity={Number(capacity)}
        draw={mode === 'draw'}
      />
      <button className={p.primary} disabled={busy}>
        {busy ? '建立中…' : '預留問幣並建立活動'}
      </button>
    </form>
  );
}

function Card({
  c,
  owner,
  refresh,
  member,
}: {
  member: string;
  c: Campaign;
  owner: boolean;
  refresh: Refresh;
}) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [error, setError] = useState('');
  const [renew, renewGrant] = useState(false);
  const [result, setResult] = useState<Result>();
  const [flag, mark] = useState(false);
  const url = '/external/' + c.id;
  const join = (typeof window === 'undefined' ? '' : window.location.origin) + '/tasks/external/' + c.id;
  const closed = !!c.settled_at,
    draw = c.mode === 'draw',
    paused = c.google && !c.connected && !closed;
  const available =
    !closed && !c.expired && !paused && !c.filled && c.verified + (c.reviewing ?? 0) < c.capacity;
  async function act(fn: () => Promise<string>, reload = true) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      setMessage(await fn());
      if (reload) await refresh();
    } catch (e) {
      const reason = extractApiError(e, '操作未完成，請更新狀態後再試。');
      if (c.google && reason.includes('連線未啟用或正在同步')) {
        setMessage('本次沒有另開同步，請查看最新進度。若已中斷連線，請重新授權。');
        await refresh();
      } else setError(reason);
    } finally {
      setBusy(false);
    }
  }
  async function post(path: string, body: Record<string, string> = {}, msg = '已更新') {
    await api.post(url + path, body);
    return msg;
  }
  function copy(value: string) {
    void act(async () => {
      try {
        await navigator.clipboard.writeText(value);
        return '已複製';
      } catch {
        return '請手動複製 ' + value;
      }
    }, false);
  }
  const status = closed ? '已結算' : paused ? '等待授權' : c.expired ? '截止核對中' : '開放中';
  const reviewLabel =
    c.review_state && c.review_state !== 'approved'
      ? { pending: '等待複核', declined: '可提出申訴', appealed: '申訴審理中', rejected: '未通過複核' }[
          c.review_state
        ]
      : null;
  const personal = c.paid_at
    ? draw
      ? '已中獎'
      : '已入帳'
    : c.verified_at
      ? closed
        ? '未中獎'
        : '已取得抽獎資格'
      : closed
        ? '未取得資格'
        : c.code
          ? '待核對'
          : status;
  return (
    <article id={'campaign-' + c.id} className={s.panel} aria-label={c.title}>
      <div className={s.actions}>
        <span className={s.meta}>
          <Link2 size={16} />
          {new URL(c.link).hostname} ·{' '}
          {c.sheet
            ? '試算表同步 · 人工複核'
            : c.google
              ? c.review_all
                ? 'Google 同步 · 逐筆複核'
                : 'Google 自動同步'
              : '人工核對'}
        </span>
        <strong className={s.tag}>
          {owner
            ? !closed && c.reviewing && c.verified + c.reviewing >= c.capacity
              ? '名額待複核'
              : status
            : (reviewLabel ?? personal)}
        </strong>
      </div>
      <h2>{c.title}</h2>
      <div className={s.actions}>
        <strong className={s.prize}>
          {draw ? '抽 ' + c.slots + ' 名 · 每名' : '每份'} {c.amount} 問幣
        </strong>
        <span>
          已核對 {c.verified} / {c.capacity} 份
        </span>
      </div>
      <progress value={c.verified} max={c.capacity} aria-label="已核對份數" />
      <p className={s.hint}>
        截止於 {date(c.deadline)} · 依核對順序，額滿即{draw ? '開獎' : '截止'}
      </p>
      {owner ? (
        <>
          <p>
            已領碼 {c.issued} 人 · 已發放 {c.paid * c.amount} 問幣 ·{' '}
            {closed ? '已退回 ' + c.refunded : '仍預留 ' + (c.slots - c.paid) * c.amount} 問幣
          </p>
          <CampaignOutcome c={c}/>
          {c.research && (
            <p className={s.hint}>
              已記錄 {c.source_count ?? 0} 份來源回覆，含未媒合與未核對樣本。獎勵依核對結果結算。
            </p>
          )}
          {available && (
            <div className={s.row}>
              <button className={p.button} disabled={busy} onClick={() => copy(join)}>
                <Copy size={16} />
                複製活動連結
              </button>
              <a className={s.back} href={join}>
                活動網址 <ArrowUpRight size={15} />
              </a>
            </div>
          )}
          {c.prefill_key && <p className={s.hint}>已設定識別碼預填，開啟外部表單後請確認填入位置。</p>}
          {c.google && <SyncDesk member={member} url={url} closed={closed} />}
          {c.form_outline && (
            <p className={s.hint}>
              {c.sheet ? '已驗證試算表欄位' : '已驗證必填識別碼'} · 單選 {c.form_outline.single ?? 0} · 複選{' '}
              {c.form_outline.multi ?? 0} · 量尺 {c.form_outline.scale ?? 0} · 其他{' '}
              {c.form_outline.presence ?? 0}（矩陣按列）
            </p>
          )}
          {c.google && !closed && (
            <>
              {c.last_sync && <p>上次完整同步於 {date(c.last_sync)}</p>}
              {c.connected && (
                <div className={s.note}>
                  <p className={s.hint}>
                    {c.grant_expires
                      ? 'Google 授權到期時間 ' + date(c.grant_expires) + '，到期前一天會發出站內提醒。'
                      : 'Google 未提供確切授權期限。' +
                        (c.grant_at ? '上次授權於 ' + date(c.grant_at) + '。' : '') +
                        '可提前重新授權原來源。'}
                  </p>
                  <button className={s.back} type="button" onClick={() => renewGrant(!renew)}>
                    {renew ? '取消重新授權' : '重新授權原來源'}
                  </button>
                </div>
              )}
              {c.sync_detail && (
                <p className={s.hint}>
                  {c.sync_error
                    ? '等待重試 · ' + date(c.sync_detail.next)
                    : c.sync_detail.busy
                      ? '同步中'
                      : c.sync_detail.more
                        ? '分頁同步中'
                        : '下次同步 ' + date(c.sync_detail.next)}{' '}
                  · 本輪已讀 {c.sync_detail.pages} 頁、{c.sync_detail.rows} 份
                </p>
              )}
              {!!c.conflicts && <p role="alert">有 {c.conflicts} 筆來源異動，請展開同步紀錄逐筆檢查。</p>}
              {c.sync_error && (
                <p role="alert">
                  {c.sync_error}{' '}
                  {c.connected
                    ? '可重試或中斷後重新連接原來源。'
                    : '請重新授權原來源，系統會從活動開始補同步。'}
                </p>
              )}
              {c.connected && !renew ? (
                <div className={s.row}>
                  <button
                    className={p.primary}
                    disabled={busy || !!c.sync_detail?.busy}
                    onClick={() =>
                      void act(async () => {
                        const { data } = await api.post(url + '/sync');
                        return (
                          '本次新增 ' +
                          data.accepted +
                          ' 份' +
                          (data.held ? '，待複核 ' + data.held + ' 份' : '') +
                          (data.more ? '，剩餘回覆將繼續同步。' : '。')
                        );
                      })
                    }
                  >
                    立即同步
                  </button>
                  <button
                    className={p.button}
                    disabled={busy || !!c.sync_detail?.busy}
                    onClick={() =>
                      void act(async () => {
                        const { data } = await api.post(url + '/replay');
                        return (
                          '已從活動起點補同步，新增 ' +
                          data.accepted +
                          ' 份，待複核 ' +
                          (data.held ?? 0) +
                          ' 份。' +
                          (data.more ? '其餘分頁將接續處理。' : '')
                        );
                      })
                    }
                  >
                    補同步全部回覆
                  </button>
                  <button
                    className={p.button}
                    disabled={busy}
                    onClick={() => {
                      if (confirm('中斷後停止收件，尚未結算的活動須重新授權才能完成核對。'))
                        void act(() => post('/disconnect'));
                    }}
                  >
                    中斷連線
                  </button>
                </div>
              ) : (
                <form
                  className={s.sub}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const editor = String(new FormData(e.currentTarget).get('editor'));
                    void act(async () => {
                      const { data } = await api.post(url + '/google', { editor });
                      location.assign(data.url);
                      return '正在前往 Google…';
                    }, false);
                  }}
                >
                  <label>
                    {c.sheet ? 'Google 試算表編輯網址' : 'Google 表單編輯網址'}
                    <input
                      type="url"
                      required
                      name="editor"
                      readOnly={!!c.form_id}
                      placeholder={
                        c.sheet
                          ? 'https://docs.google.com/spreadsheets/d/…/edit'
                          : 'https://docs.google.com/forms/d/…/edit'
                      }
                      defaultValue={
                        c.form_id
                          ? 'https://docs.google.com/' +
                            (c.sheet ? 'spreadsheets' : 'forms') +
                            '/d/' +
                            c.form_id +
                            '/edit'
                          : ''
                      }
                    />
                  </label>
                  <p className={s.hint}>
                    {c.sheet
                      ? 'Google 試算表唯讀權限涵蓋此帳號可讀取的全部試算表。只會讀取指定檔案的「券問」工作表。自動比對「外部回覆編號」「券問識別碼」「交卷時間」，欄位可換序，也支援 Response ID、QuanWen ID、Timestamp。時間請用純文字（例如 2026-12-22T10:30:00+08:00），再放 1 至 50 題，如「滿意度」「飲品(茶|水)」。上限 10,000 列，每批 250 列，請勿放入個資。'
                      : 'Google 的唯讀權限涵蓋帳戶可讀取的表單與回覆。券問只同步指定表單。'}
                    約每 5 分鐘核對一次。
                    {c.research ? '將同步編碼回覆供研究分析。' : '逐題統計須另行啟用。'}結算或中斷時移除憑證。
                  </p>
                  <button disabled={busy} className={p.primary}>
                    前往 Google 授權
                  </button>
                </form>
              )}
            </>
          )}
          {!c.google && !closed && c.verified + (c.reviewing ?? 0) < c.capacity && (
            <form
              className={s.sub}
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget,
                  data = new FormData(form);
                void act(async () => {
                  const { data: result } = await api.post(url + '/verify', {
                    code: String(data.get('code')),
                    reference: String(data.get('reference')),
                    flag: data.has('flag'),
                  });
                  const msg = result.held
                    ? '已保留名額並送交複核，尚未發放問幣。'
                    : draw
                      ? '已核對，列入抽獎。'
                      : '已核對並發放問幣。';
                  form.reset();
                  mark(false);
                  return msg;
                });
              }}
            >
              <b>核對一份回覆</b>
              <p className={s.hint}>
                請從已交卷的表單複製代碼。每份回覆使用固定且不重複的編號，請勿輸入姓名或信箱。截止後 24
                小時自動結算。
              </p>
              <label>
                券問識別碼
                <input required name="code" autoComplete="off" placeholder="QW…" maxLength={48} />
              </label>
              <label>
                外部回覆編號
                <input
                  required
                  name="reference"
                  autoComplete="off"
                  maxLength={160}
                  placeholder="例如 R-0001"
                />
              </label>
              <label className={s.consent}>
                <input type="checkbox" name="flag" checked={flag} onChange={(e) => mark(e.target.checked)} />
                交由人工複核，暫緩發放
              </label>
              <button className={p.primary} disabled={busy} name="confirm">
                {flag ? '提交人工複核' : draw ? '確認抽獎資格' : '確認並發放問幣'}
              </button>
            </form>
          )}
          {!!c.reviewing && (
            <>
              <p className={s.note}>複核或申訴中 {c.reviewing} 份，保留名額並暫緩結算。</p>
              <Reviews member={member} id={c.id} refresh={refresh} />
            </>
          )}
          <section className={s.sub}>
            <div className={s.actions}>
              <strong>問幣對帳</strong>
              <button
                className={p.button}
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    const { data } = await api.post(url + '/audit');
                    return data.ok ? '預留、入帳與退款已核對。' : '對帳異常，請聯絡平台協助查核。';
                  })
                }
              >
                立即對帳
              </button>
            </div>
            {c.audit_result && c.audited_at ? (
              <>
                <p className={s.hint}>
                  {date(c.audited_at)} · {c.audit_result.ok ? '帳務相符' : '暫停核對與結算'} · 預留{' '}
                  {c.audit_result.budget} · 發放 {c.audit_result.prizes} 筆共 {c.audit_result.amount} · 已退{' '}
                  {c.audit_result.refund} · 餘額 {c.audit_result.remaining} 問幣
                </p>
                {!c.audit_result.ok && <p role="alert">{c.audit_result.problems.join('、')}</p>}
                {!!c.audit_result.restored && (
                  <p>已依入帳紀錄修復 {c.audit_result.restored} 筆標記，未重複發獎。</p>
                )}
              </>
            ) : (
              <p className={s.hint}>系統每日核對預留、入帳與退款，亦可手動更新。</p>
            )}
          </section>
          <ExternalReport campaign={c} refresh={refresh} />
          {!closed && !c.reviewing && (c.expired || !c.issued) && (
            <button
              className={s.back}
              disabled={busy}
              onClick={() => {
                if (confirm('結算會退回未用問幣，之後無法再核對回覆。確定繼續？'))
                  void act(() => post('/finish', {}, '活動已結算。'));
              }}
            >
              {c.expired ? '完成核對並結算' : '取消尚無人領碼的活動'}
            </button>
          )}
        </>
      ) : (
        <>
          {c.review_state && (
            <div className={s.sub}>
              {reviewLabel && <p>複核原因｜{c.review_reason}</p>}
              {c.decision && <p>處理說明｜{c.decision}</p>}
              {c.review_state === 'declined' && c.review_at && (
                <form
                  className={s.sub}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const note = String(new FormData(e.currentTarget).get('note'));
                    void act(() => post('/appeal', { note }, '已提交平台複核，保留名額至處理完畢。'));
                  }}
                >
                  <p>
                    請在 48 小時內（{date(new Date(Date.parse(c.review_at) + 172800000).toISOString())}{' '}
                    前）提出一次申訴，請勿提供個資。
                  </p>
                  <label>
                    申訴理由
                    <input name="note" required minLength={3} maxLength={240} />
                  </label>
                  <button className={p.button} disabled={busy}>
                    提出申訴
                  </button>
                </form>
              )}
            </div>
          )}
          {available && !c.verified_at && !c.review_state && (
            <>
              <p>
                {c.research
                  ? '本活動會以編碼回覆進行研究分析，不保留開放題原文。'
                  : c.collecting && '本活動會彙整已核對回覆的逐題統計，不保存個別答案。'}
                {c.prefill_key
                  ? '領碼後按「開啟外部表單」，核對自動填入的識別碼再交卷。請勿轉傳預填連結。'
                  : '先領取專屬代碼，貼到外部表單的「券問識別碼」再交卷。'}
                {c.sheet || c.review_all
                  ? '同步後需人工複核。'
                  : c.google
                    ? '系統會定時同步。'
                    : '發卷者將人工核對。'}
                領碼不保留名額，每個帳號限一次。領碼時會使用 24
                小時有效的隨機瀏覽器代碼，協助辨認多帳號領碼。異常時由人工複核。
              </p>
              {!c.code ? (
                <button
                  className={p.primary}
                  disabled={busy}
                  onClick={() =>
                    void act(() =>
                      post(
                        '/ticket',
                        browserSignal(),
                        c.prefill_key ? '開啟表單後請確認識別碼。' : '請複製識別碼後前往填答。',
                      ),
                    )
                  }
                >
                  領取專屬識別碼
                </button>
              ) : (
                <div className={s.sub}>
                  <label>
                    我的識別碼
                    <input readOnly value={c.code} onFocus={(e) => e.currentTarget.select()} />
                  </label>
                  <div className={s.row}>
                    <button className={p.button} onClick={() => copy(c.code!)} disabled={busy}>
                      <Copy size={16} />
                      複製識別碼
                    </button>
                    <a
                      className={p.primary}
                      href={participantLink(c.link, c.prefill_key, c.code)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      開啟外部表單 <ArrowUpRight size={16} />
                    </a>
                  </div>
                  <p className={s.hint}>這是外部網站，請勿提供券問密碼或付款資料。交卷後可回此頁更新狀態。</p>
                </div>
              )}
            </>
          )}
          {c.issued_at && (
            <div className={s.note}>
              <strong>我的進度 · {reviewLabel ?? personal}</strong>
              <p>
                領碼 {date(c.issued_at)}
                {c.verified_at ? ' · 核對 ' + date(c.verified_at) : ''}
              </p>
              {!closed && !c.paid_at && !c.verified_at && (
                <p>
                  此頁每 15 秒更新。
                  {!c.review_state ? '若已交卷，請等候比對，不需再次送出。' : '可在這裡查看複核結果。'}
                </p>
              )}
            </div>
          )}
          {c.paid_at && (
            <p className={s.note}>
              <Check size={17} className="inline" /> {date(c.paid_at)} 已入帳 {c.amount} 問幣 ·{' '}
              <Link href="/wallet" className="underline">
                查看錢包
              </Link>
            </p>
          )}
          {!c.paid_at && c.verified_at && !closed && <p>已完成核對，額滿或截止結算後可查看抽獎結果。</p>}
          {!closed && !available && !c.verified_at && !c.review_state && (
            <p>{paused ? '同步已暫停，請等候重新連線。' : '已停止收件，等待核對。'}</p>
          )}
        </>
      )}
      {draw && (
        <details className={s.proof}>
          <summary>查驗抽獎紀錄</summary>
          <p>活動編號 {c.id}</p>
          <p>開獎前公布的 SHA-256 承諾值</p>
          <code>{c.commitment}</code>
          {closed && !result && (
            <button
              className={p.button}
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  setResult((await api.get<Result>(url + '/results')).data);
                  return '';
                }, false)
              }
            >
              查看開獎結果
            </button>
          )}
          {result && (
            <>
              <p>
                種子 <code>{result.seed}</code>
              </p>
              <p>
                將 qw-pool-v1、活動編號、每名問幣、名額、種子以 | 連接後取 SHA-256，可核對承諾值。依
                SHA-256（種子|票號）由小至大取前 {c.slots} 名。
              </p>
              {result.tickets.length === 0 && <p>沒有符合資格的票號。</p>}
              {result.tickets.map((t, i) => (
                <p key={t.ticket}>
                  {i + 1} · {t.mine ? '我的票 · ' : ''}
                  {t.won ? '中獎' : '未中獎'} <code>{t.ticket}</code>
                </p>
              ))}
            </>
          )}
        </details>
      )}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </article>
  );
}
