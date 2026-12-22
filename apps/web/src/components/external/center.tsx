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
  connected: boolean;
  collecting: boolean;
  last_sync: string | null;
  sync_error: string | null;
  form_id: string | null;
  issued: number | null;
  verified: number;
  paid: number;
  code: string | null;
  verified_at: string | null;
  paid_at: string | null;
  commitment: string;
};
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
    refetchInterval: 60000,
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
                  <small>{items.length} 筆</small>
                </h2>
                {items.map((c) => (
                  <Card key={c.id} c={c} owner={manage} refresh={refresh} />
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
    [auto, setAuto] = useState(false);
  const [capacity, cap] = useState('10'),
    [amount, coins] = useState('5'),
    [slots, winners] = useState('1');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const requestId = useRef('');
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
          type="url"
          pattern="https://.+"
          maxLength={1500}
          required
          placeholder="https://…"
        />
      </label>
      <label>
        核對方式
        <select value={auto ? 'google' : 'manual'} onChange={(e) => setAuto(e.target.value === 'google')}>
          <option value="manual">人工核對 · 適用各種表單</option>
          <option value="google" disabled={!google}>
            Google 表單自動同步{!google ? '（尚未設定）' : ''}
          </option>
        </select>
      </label>
      <p className={s.hint}>
        {auto
          ? '請貼上完整的 /viewform 網址，建立後再授權。授權完成前不會開放參加。'
          : '請先在原表單加入「券問識別碼」必填簡答。人工模式由你確認交卷，無法自動查驗外部回覆。'}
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
          依核對順序計入，額滿即結算。{auto ? '截止後完成最後同步才結算。' : '截止後保留 24 小時人工核對。'}
          未用問幣退回錢包。
        </p>
      </div>
      {error && <p role="alert">{error}</p>}
      <button className={p.primary} disabled={busy}>
        {busy ? '建立中…' : '預留問幣並建立活動'}
      </button>
    </form>
  );
}

function Card({ c, owner, refresh }: { c: Campaign; owner: boolean; refresh: Refresh }) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [error, setError] = useState('');
  const [result, setResult] = useState<Result>();
  const url = '/external/' + c.id;
  const join = (typeof window === 'undefined' ? '' : window.location.origin) + '/tasks/external/' + c.id;
  const closed = !!c.settled_at,
    draw = c.mode === 'draw',
    paused = c.google && !c.connected && !closed;
  const available = !closed && !c.expired && !paused;
  async function act(fn: () => Promise<string>, reload = true) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      setMessage(await fn());
      if (reload) await refresh();
    } catch (e) {
      setError(extractApiError(e, '操作未完成，請更新狀態後再試。'));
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
    <article className={s.panel} aria-label={c.title}>
      <div className={s.actions}>
        <span className={s.meta}>
          <Link2 size={16} />
          {new URL(c.link).hostname} · {c.google ? 'Google 自動同步' : '人工核對'}
        </span>
        <strong className={s.tag}>{owner ? status : personal}</strong>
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
          {c.google && !closed && (
            <>
              {c.last_sync && <p>上次完整同步於 {date(c.last_sync)}</p>}
              {c.sync_error && <p role="alert">{c.sync_error}</p>}
              {c.connected ? (
                <div className={s.row}>
                  <button
                    className={p.primary}
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        const { data } = await api.post(url + '/sync');
                        return (
                          '本次新增 ' + data.accepted + ' 份' + (data.more ? '，剩餘回覆將繼續同步。' : '。')
                        );
                      })
                    }
                  >
                    立即同步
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
                    Google 表單編輯網址
                    <input
                      type="url"
                      required
                      name="editor"
                      placeholder="https://docs.google.com/forms/d/…/edit"
                      defaultValue={c.form_id ? 'https://docs.google.com/forms/d/' + c.form_id + '/edit' : ''}
                    />
                  </label>
                  <p className={s.hint}>
                    Google 的唯讀權限涵蓋帳戶可讀取的表單與回覆。券問只同步指定表單，約每 5
                    分鐘核對一次。逐題統計須另行啟用，結算或中斷時移除憑證。
                  </p>
                  <button disabled={busy} className={p.primary}>
                    前往 Google 授權
                  </button>
                </form>
              )}
            </>
          )}
          {!c.google && !closed && (
            <form
              className={s.sub}
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget,
                  data = new FormData(form);
                void act(async () => {
                  const msg = await post(
                    '/verify',
                    { code: String(data.get('code')), reference: String(data.get('reference')) },
                    draw ? '已核對，列入抽獎。' : '已核對並發放問幣。',
                  );
                  form.reset();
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
              <button className={p.primary} disabled={busy}>
                {draw ? '確認抽獎資格' : '確認並發放問幣'}
              </button>
            </form>
          )}
          <ExternalReport campaign={c} refresh={refresh} />
          {!closed && (c.expired || !c.issued) && (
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
          {available && !c.verified_at && (
            <>
              <p>
                {c.collecting && '本活動會彙整已核對回覆的逐題統計，不保存個別答案。'}
                先領取專屬代碼，貼到外部表單的「券問識別碼」再交卷。
                {c.google ? '系統會定時同步。' : '發卷者將人工核對。'}領碼不保留名額，每個帳號限一次。
              </p>
              {!c.code ? (
                <button
                  className={p.primary}
                  disabled={busy}
                  onClick={() => void act(() => post('/ticket', {}, '請複製識別碼後前往填答。'))}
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
                    <a className={p.primary} href={c.link} target="_blank" rel="noopener noreferrer">
                      開啟外部表單 <ArrowUpRight size={16} />
                    </a>
                  </div>
                  <p className={s.hint}>這是外部網站，請勿提供券問密碼或付款資料。交卷後可回此頁更新狀態。</p>
                </div>
              )}
            </>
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
          {!closed && !available && !c.verified_at && (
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
