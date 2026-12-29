'use client';
import { useState, useEffect } from 'react';
import { memberApi, dateLabel, type Groups } from '@/lib/hub';
import p from '../center/paper.module.css';

type Overview = {
  role: 'owner' | 'reviewer' | 'support';
  counts: Record<string, number>;
  funds: Record<string, string> | null;
  tickets: { id: string; kind: string; survey_id: string | null; body: string; created: string }[];
  holds: { id: string; title: string }[];
  cases: { id: string; created: string }[];
  companies: { id: string; name: string; status: string; website: string }[];
  reviews: {
    id: string;
    score: number | null;
    seconds: number | null;
    title: string;
    reason: string | null;
    appeal: string | null;
  }[];
  groups: Groups;
  flags: Record<string, boolean>;
  audit: { created: string; state: string; action: string; subject: string; reason: string }[];
  health: { jobs: { late: number; manual: number; recovered: number } | null } | null;
};
const labels: Record<string, string> = {
  support: '會員協助',
  report: '問卷檢舉',
  grant: '問幣申請',
  mutual: '互惠配對',
  analysis: '品質分群',
  merchant: '新店家與發券',
  rewards: '發放與新獎勵預算',
  unlock: '二次驗證',
  reply: '回覆結案',
  grantCoins: '核發問幣',
  enterprise: '企業審核',
  feature: '功能開關',
  suspend: '停權',
  restore: '復權',
  decline: '駁回申訴',
  pauseSurvey: '暫停問卷',
  approveResponse: '通過複核',
  denyResponse: '複核退件',
};
export default function Office() {
  const [data, set] = useState<Overview>(),
    [busy, wait] = useState(false),
    [msg, say] = useState('');
  const [selected, pick] = useState<{ label: string; action: string; id: string; extra: object }>();
  const api = <T,>(body: object) => memberApi<T>('members/office', body);
  const [unlockTime, stamp] = useState(0);
  useEffect(() => {
    if (!unlockTime) return;
    const clear = () => {
      set(undefined);
      pick(undefined);
      say('授權已到期，請再次驗證。');
    };
    const timer = setTimeout(clear, Math.max(0, unlockTime + 600000 - Date.now()));
    const check = () => {
      if (Date.now() >= unlockTime + 600000) clear();
    };
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [unlockTime]);
  async function run(body?: { action: string; [key: string]: unknown }) {
    if (busy) return;
    wait(true);
    say('');
    try {
      if (body) await api(body);
      if (body?.action === 'unlock') stamp(Date.now());
      pick(undefined);
      set(await api<Overview>({ action: 'overview' }));
      say(body ? '已處理並更新紀錄。' : '已更新。');
    } catch (e) {
      say((e as Error).message);
      if ((e as Error).message.includes('權限')) {
        set(undefined);
        pick(undefined);
      }
    } finally {
      wait(false);
    }
  }
  const btn = (label: string, action: string, id: string, extra = {}) => (
    <button
      disabled={busy}
      onClick={() => {
        pick({ label, action, id, extra });
        say('');
        window.scrollTo(0, 0);
      }}
    >
      {label}
    </button>
  );
  const owner = data?.role === 'owner';
  const jobs = data?.health?.jobs;
  return (
    <main className={p.page}>
      <a href="/center">會員服務</a>
      <h1>營運工作台</h1>
      {msg && (
        <div role="status" className={p.message}>
          {msg}
        </div>
      )}
      {!data ? (
        <section className={p.card}>
          <h2>管理員驗證</h2>
          <p>僅限獲授權的已驗證會員。每次驗證有效 10 分鐘。</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = e.currentTarget;
              void run({ action: 'unlock', otp: new FormData(f).get('otp') });
              f.reset();
            }}
          >
            <label>
              驗證器的六位數代碼
              <input
                name="otp"
                aria-label="驗證器的六位數代碼"
                required
                pattern="[0-9]{6}"
                inputMode="numeric"
                autoComplete="one-time-code"
              />
            </label>
            <button disabled={busy}>驗證並進入</button>
          </form>
        </section>
      ) : (
        <>
          {selected && (
            <section className={p.card}>
              <h2>{selected.label}</h2>
              <small>對象　{selected.id}</small>
              <form
                key={selected.id + selected.action}
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void run({
                    action: selected.action,
                    id: selected.id,
                    ...selected.extra,
                    note: f.get('note'),
                    amount: Number(f.get('amount')),
                  });
                }}
              >
                {selected.action === 'grantCoins' && (
                  <label>
                    問幣數量（每人 7 天上限 100）
                    <input name="amount" aria-label="問幣數量" type="number" min={1} max={100} required />
                  </label>
                )}
                <label>
                  處理理由或會員回覆
                  <input
                    name="note"
                    aria-label="處理理由或會員回覆"
                    required
                    maxLength={240}
                    placeholder="請勿填寫個資或網址"
                  />
                </label>
                <div className={p.row}>
                  <button disabled={busy}>確認{selected.label}</button>
                  <button type="button" onClick={() => pick(undefined)}>
                    取消
                  </button>
                </div>
              </form>
            </section>
          )}
          <section className={p.hero}>
            <div className={p.row}>
              <strong>{data.counts.members} 位會員</strong>近七天登入 {data.counts.weekly} 人 · 上架{' '}
              {data.counts.published} 份 · 待複核 {data.counts.pending} 份
              <button disabled={busy} onClick={() => void run()}>
                重新整理
              </button>
            </div>
            <p>
              待寄信件 {data.counts.queued} · 24 小時寄送失敗 {data.counts.failed}
            </p>
            {owner && data.funds && (
              <>
                <p>
                  24 小時核發 {data.funds.issued} / 1,000 問幣 · 已鎖定 {data.funds.locked} · 核發分錄異常{' '}
                  {data.funds.anomalies}
                </p>
                <p>
                  {jobs
                    ? '背景任務逾時 ' + jobs.late + ' · 待處理 ' + jobs.manual + ' · 已復原 ' + jobs.recovered
                    : '無法取得背景任務狀態'}
                </p>
              </>
            )}
          </section>
          <div className={p.grid}>
            <section className={p.card}>
              <h2>待回覆申請</h2>
              {!data.tickets.length && '目前沒有待辦。'}
              {data.tickets.map((t) => (
                <div key={t.id} className={p.item}>
                  <small>
                    {labels[t.kind]} · {dateLabel(t.created)}
                  </small>
                  {t.body}
                  <div className={p.row}>
                    {owner && t.kind === 'grant' && btn('核發問幣', 'grantCoins', t.id)}
                    {btn('回覆結案', 'reply', t.id)}
                    {t.survey_id && data.role !== 'support' && btn('暫停問卷', 'pauseSurvey', t.survey_id)}
                  </div>
                </div>
              ))}
            </section>
            {data.role !== 'support' && (
              <section className={p.card}>
                <h2>品質複核與申訴</h2>
                {data.groups && (
                  <p>
                    近期 {data.groups.size} 筆評分的兩群均值為 {data.groups.low} 與 {data.groups.high}
                    。分群僅供參考。
                  </p>
                )}
                {data.holds.map((h) => (
                  <div key={h.id} className={p.item}>
                    {h.title}　{btn('解除暫停，交由發卷者重新上架', 'pauseSurvey', h.id, { release: true })}
                  </div>
                ))}
                {!data.reviews.length && '目前沒有待複核填答。'}
                {data.reviews.map((r) => (
                  <div key={r.id} className={p.item}>
                    {r.title}
                    <p>
                      品質 {r.score ?? '未評分'} · {r.seconds ?? '—'} 秒
                    </p>
                    <p>{r.reason}</p>
                    <div className={p.row}>
                      {btn('通過並結算', 'approveResponse', r.id, { appeal: r.appeal })}
                      {btn('退件', 'denyResponse', r.id, { appeal: r.appeal })}
                    </div>
                  </div>
                ))}
              </section>
            )}
            {owner && (
              <>
                <section className={p.card}>
                  <h2>帳號管理</h2>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      pick({
                        label: '停權',
                        action: 'suspend',
                        id: String(new FormData(e.currentTarget).get('id')),
                        extra: {},
                      });
                      window.scrollTo(0, 0);
                    }}
                  >
                    <label>
                      已核對的會員編號
                      <input name="id" aria-label="已核對的會員編號" required maxLength={36} />
                    </label>
                    <button>審查停權</button>
                  </form>
                  {data.cases.map((c) => (
                    <div key={c.id} className={p.item}>
                      申訴 · {c.id} · {dateLabel(c.created)}
                      <div className={p.row}>
                        {btn('復權', 'restore', c.id)}
                        {btn('駁回申訴', 'decline', c.id)}
                      </div>
                    </div>
                  ))}
                </section>
                <section className={p.card}>
                  <h2>企業認證</h2>
                  {!data.companies.length && '尚無企業申請。'}
                  {data.companies.map((c) => (
                    <div className={p.item} key={c.id}>
                      {c.name}
                      <small>{c.website}</small>
                      <div className={p.row}>
                        {c.status === 'pending' ? (
                          <>
                            {btn('認證通過', 'enterprise', c.id, { status: 'approved' })}
                            {btn('拒絕認證', 'enterprise', c.id, { status: 'rejected' })}
                          </>
                        ) : (
                          btn('撤銷認證', 'enterprise', c.id, { status: 'revoked' })
                        )}
                      </div>
                    </div>
                  ))}
                </section>
                <section className={p.card}>
                  <h2>功能開關</h2>
                  <p>停用後保留既有預算、已發券與配對履約。</p>
                  {Object.entries(data.flags).map(([key, on]) => (
                    <div className={p.row} key={key}>
                      {btn((on ? '停用' : '啟用') + labels[key], 'feature', key, { enabled: !on })}
                    </div>
                  ))}
                </section>
                <section className={p.card}>
                  <h2>近期操作紀錄</h2>
                  {data.audit.map((a, i) => (
                    <div key={i} className={p.item}>
                      {dateLabel(a.created)} · {labels[a.action]} ·{' '}
                      {a.state === 'done' ? '完成' : a.state === 'failed' ? '失敗' : '需確認'}
                      <small>{a.subject}</small>
                      {a.reason}
                    </div>
                  ))}
                </section>
              </>
            )}
          </div>
        </>
      )}
    </main>
  );
}
