'use client';
import { VoucherStock } from './voucher-stock';
import { useState, useEffect } from 'react';
import { memberApi, dateLabel, type Groups } from '@/lib/hub';
import p from '../center/paper.module.css';

type MemberHit = {
  id: string;
  status: string;
  verified: boolean;
  history: { kind: string; created: string }[];
  grants: { id: string; amount: number; created: string; recalled: boolean }[];
};
type Daily = Record<'joined' | 'received' | 'issued' | 'launched' | 'handled', number> & { label: string };
type Overview = {
  calibration?: Record<'reviewed' | 'appeals' | 'reversed' | 'cleared' | 'low', number> | null;
  report?: Daily[];
  listings?: { id: string; title: string; revision: string; questions: string[] | null }[];
  latency?: {
    requests: number;
    p95: number | null;
    errors: number;
    submitP95: number | null;
    dbP95: number | null;
  };

  role: 'owner' | 'reviewer' | 'support';
  confirmations: Record<string, string>;
  updated: string;
  queue: { open: number; overdue: number; oldestHours: number | null };
  counts: Record<string, number>;
  alerts: {
    id: string;
    uid: string;
    kind: string;
    magnitude: number;
    created: string;
    seen: string;
  }[];
  funds: Record<string, string> | null;
  tickets: {
    id: string;
    title: string | null;
    kind: string;
    survey_id: string | null;
    body: string;
    created: string;
  }[];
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
  audit: {
    operator: string;
    created: string;
    state: string;
    action: string;
    subject: string;
    reason: string;
  }[];
  health: {
    jobs: { late: number; manual: number; recovered: number } | null;
  } | null;
};
const labels: Record<string, string> = {
  support: '會員協助',
  report: '問卷檢舉',
  grant: '問幣申請',
  lookup: '會員查詢',
  recall: '撤回核發',
  screen: '上架複查',
  self: '自行停用',
  appeal: '停權申訴',
  runCheck: '立即對帳',
  resolveAlert: '結案覆核',
  shared: '7 日共用裝置帳號數',
  reciprocal: '7 日雙向互領次數（較少方）',
  velocity: '24 小時獲得問幣',
  journal: '核發分錄不符',
  balance: '錢包餘額不符',
  mutual: '互惠配對',
  analysis: '品質分群',
  merchant: '新店家與發券',
  rewards: '發放與新獎勵預算',
  unlock: '二次驗證',
  reply: '回覆結案',
  grantCoins: '核發問幣',
  voucherVoid: '禮券作廢退幣',
  voucherImport: '禮券入庫',
  voucherSwitch: '禮券上下架',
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
  const [selected, pick] = useState<{
    label: string;
    action: string;
    id: string;
    extra: object;
  }>();
  const api = <T,>(body: object) => memberApi<T>('members/office', body);
  const [hit, show] = useState<MemberHit | null>();
  const [unlockTime, stamp] = useState(0);
  useEffect(() => {
    if (!unlockTime) return;
    const clear = () => {
      show(undefined);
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
    const started = Date.now();
    try {
      if (body?.action === 'lock') {
        set(undefined);
        pick(undefined);
        show(undefined);
        stamp(0);
        await api(body);
        say('已鎖定後台。');
        return;
      }
      if (body?.action === 'lookup') {
        show(undefined);
        const found = await api<{ member: MemberHit | null }>(body);
        if (Date.now() < unlockTime + 600000) show(found.member);
        return;
      }
      if (body) {
        show(undefined);
        await api(body);
      }
      if (body?.action === 'unlock') stamp(started);
      pick(undefined);
      const next = await api<Overview>({ action: 'overview' });
      if (Date.now() >= (body?.action === 'unlock' ? started : unlockTime) + 600000) {
        show(undefined);
        set(undefined);
        say('授權已到期，請再次驗證。');
        return;
      }
      set(next);
      say(body ? '已處理並更新紀錄。' : '已更新。');
    } catch (e) {
      say((e as Error).message);
      if (/權限|重新登入/.test((e as Error).message)) {
        show(undefined);
        set(undefined);
        pick(undefined);
      }
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    if (!data || busy || selected) return;
    const timer = setInterval(() => {
      if (!document.hidden) void run();
    }, 60000);
    return () => clearInterval(timer);
  });
  const phrase = selected && data?.confirmations?.[selected.action];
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
  const total = (key: keyof Omit<Daily, 'label'>) => data?.report?.reduce((sum, d) => sum + d[key], 0) ?? 0;
  const perf = data?.latency;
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
                key={selected.id + selected.label}
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void run({
                    action: selected.action,
                    id: selected.id,
                    ...selected.extra,
                    registration: f.get('registration'),
                    confirm: f.get('confirm'),
                    note: f.get('note'),
                    amount: 'expected' in selected.extra ? selected.extra.expected : Number(f.get('amount')),
                  });
                }}
              >
                {selected.action === 'enterprise' &&
                  'status' in selected.extra &&
                  selected.extra.status === 'approved' && (
                    <label>
                      核對公開登記的統一編號
                      <input
                        required
                        name="registration"
                        aria-label="核對公開登記的統一編號"
                        inputMode="numeric"
                        pattern="[0-9]{8}"
                        autoComplete="off"
                      />
                    </label>
                  )}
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
                  {phrase && (
                    <label>
                      輸入「{phrase}」確認{selected.label}
                      <input
                        name="confirm"
                        aria-label="確認操作"
                        autoComplete="off"
                        required
                        pattern={phrase}
                      />
                    </label>
                  )}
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
              <strong>{data.counts.members} 位會員</strong>已驗證 {data.counts.verified} 人 · 近七天登入{' '}
              {data.counts.weekly} 人 · 上架 {data.counts.published} 份 · 待複核 {data.counts.pending} 份
              <button disabled={busy} onClick={() => void run()}>
                重新整理
              </button>
              <button disabled={busy} onClick={() => void run({ action: 'lock' })}>
                立即鎖定
              </button>
            </div>
            <p>
              24 小時收件 {data.counts.received} 份 · 待寄信件 {data.counts.queued} · 24 小時寄送失敗{' '}
              {data.counts.failed}
            </p>
            {data.queue && (
              <div className={p.item}>
                <strong>目前待辦 {data.queue.open} 件</strong>　
                <span className={data.queue.overdue ? p.warn : undefined}>逾時 {data.queue.overdue} 件</span>{' '}
                · 最久等待 {data.queue.oldestHours ?? 0} 小時
                <small>
                  檢舉 12 小時，申訴及認證 48 小時，其他 24 小時。依目前顯示案件計算，各區最多 50 件。
                </small>
                <small>{dateLabel(data.updated)} 更新 · 閒置時每分鐘整理一次</small>
              </div>
            )}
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
          <nav aria-label="營運區段" className={p.row}>
            <a href="#inbox">客服申請</a>
            {data.role !== 'support' && <a href="#review">問卷審查</a>}
            {owner && (
              <>
                <a href="#members">會員查詢</a>
                <a href="#ledger">對帳與風險</a>
                <a href="#audit">操作紀錄</a>
              </>
            )}
          </nav>
          {owner && <VoucherStock />}
          {owner && data.report?.length === 7 && (
            <section className={p.card}>
              <h2>營運週報</h2>
              <small>台北時間 · 今日及前六日 · 核發淨額已扣除撤回</small>
              <div className={p.rows}>
                <table>
                  <thead>
                    <tr>
                      {['日期', '新會員', '上架', '交卷', '結案', '淨核發'].map((t) => (
                        <th key={t}>{t}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.report.map((d) => (
                      <tr key={d.label}>
                        <th scope="row">{d.label}</th>
                        <td>{d.joined}</td>
                        <td>{d.launched}</td>
                        <td>{d.received}</td>
                        <td>{d.handled}</td>
                        <td>{d.issued}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th>合計</th>
                      {(['joined', 'launched', 'received', 'handled', 'issued'] as const).map((key) => (
                        <td key={key}>{total(key)}</td>
                      ))}
                    </tr>
                  </tfoot>
                </table>
              </div>
              {perf && (
                <div role="status" className={p.item}>
                  <strong>近 15 分鐘 · 本機執行個體</strong>
                  <p>
                    請求 {perf.requests} 次 · 伺服器錯誤 {perf.errors} 次
                  </p>
                  <p>
                    P95（毫秒）　API {perf.p95 ?? '—'}　資料庫 {perf.dbP95 ?? '—'}　交卷{' '}
                    {perf.submitP95 ?? '—'}
                  </p>
                  {(perf.errors > 0 ||
                    (perf.p95 ?? 0) >= 500 ||
                    data.counts.failed > 0 ||
                    !jobs ||
                    jobs.late > 0 ||
                    jobs.manual > 0 ||
                    Number(data.funds?.held) > 0 ||
                    data.queue.overdue > 0) && (
                    <p className={p.warn}>有項目需檢查，請查看逾時、寄信、服務指標與對帳紀錄。</p>
                  )}
                </div>
              )}
            </section>
          )}
          <div className={p.grid}>
            <section className={p.card}>
              <h2 id="inbox">待回覆申請</h2>
              {!data.tickets.length && '目前沒有待辦。'}
              {data.tickets.map((t) => (
                <div key={t.id} className={p.item}>
                  <small>
                    {labels[t.kind]} · {dateLabel(t.created)}
                  </small>
                  {t.title && <p>檢舉問卷 · {t.title}</p>}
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
                <h2 id="review">問卷上架複查</h2>
                <small>按上架時間顯示最早 10 件，確認後保留上架，內容更新後重新複查。</small>
                {!data.listings?.length && <p>沒有待複查問卷。</p>}
                {data.listings?.map((q) => (
                  <details key={q.id} className={p.item}>
                    <summary>{q.title}</summary>
                    <ol>
                      {q.questions?.map((v, i) => (
                        <li key={i}>
                          {i + 1}．{v}
                        </li>
                      ))}
                    </ol>
                    <div className={p.row}>
                      {btn('保留上架', 'screen', q.id, { revision: q.revision })}
                      {btn('暫停問卷', 'pauseSurvey', q.id)}
                    </div>
                  </details>
                ))}
                <h2>品質複核與申訴</h2>
                {data.calibration && (
                  <details className="my-4">
                    <summary className="cursor-pointer py-3">
                      品質判定追蹤 · 90 日內複核 {data.calibration.reviewed} 份
                    </summary>
                    <p>
                      初評低於 60 分且未申訴者，人工通過 {data.calibration.cleared} / {data.calibration.low}{' '}
                      份
                      {data.calibration.low >= 30
                        ? '（' +
                          Math.round((1000 * data.calibration.cleared) / data.calibration.low) / 10 +
                          '%）'
                        : '（未滿 30 份，暫不推估）'}
                    </p>
                    <p>
                      申訴改判通過 {data.calibration.reversed} / {data.calibration.appeals} 份
                    </p>
                    <small>
                      僅含開始追蹤後有複核結果的答卷，每份取最後一次。送審樣本無法代表整體誤判率，不據此自動拒發獎勵。
                    </small>
                  </details>
                )}
                {data.groups && (
                  <p>
                    近期 {data.groups.size} 筆評分的兩群均值為 {data.groups.low} 與 {data.groups.high}
                    。分群僅供參考。
                  </p>
                )}
                {data.holds.map((h) => (
                  <div key={h.id} className={p.item}>
                    {h.title}　
                    {btn('解除暫停，交由發卷者重新上架', 'pauseSurvey', h.id, {
                      release: true,
                    })}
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
                      {btn('通過並結算', 'approveResponse', r.id, {
                        appeal: r.appeal,
                      })}
                      {btn('退件', 'denyResponse', r.id, { appeal: r.appeal })}
                    </div>
                  </div>
                ))}
              </section>
            )}
            {owner && (
              <>
                {data.funds && data.alerts && (
                  <section className={p.card}>
                    <h2 id="ledger">問幣對帳與風險</h2>
                    <p>
                      累計核發 {data.funds.total} · 撤回 {data.funds.recalled ?? 0} · 可用{' '}
                      {data.funds.available} · 保留 {data.funds.locked}
                    </p>
                    <p>
                      累計獎勵 {data.funds.paid} · 退回預算 {data.funds.returned}
                    </p>
                    <small>
                      每日自動核對 · {data.funds.checked ? dateLabel(data.funds.checked) : '尚未完成'} ·
                      帳務異常 {data.funds.held} 件
                    </small>
                    {data.funds.netweek != null && (
                      <div className="my-4">
                        <h3>問幣供給與流通</h3>
                        <p>
                          近 7 日淨核發 {data.funds.netweek} · 填答獎勵入帳 {data.funds.flowweek}
                        </p>
                        <p>近 24 小時尚可核發 {Math.max(0, 1000 - Number(data.funds.issued))} 問幣</p>
                        <meter
                          className="w-full"
                          aria-label="每日核發上限使用量"
                          min={0}
                          max={1000}
                          value={Number(data.funds.issued)}
                        />
                        {Number(data.funds.issued) >= 800 && (
                          <p role="status" className={p.warn}>
                            已使用至少八成額度，請先核對異常與待辦。
                          </p>
                        )}
                        <small>獎勵由預算轉入會員錢包，不增加發行量。撤回不恢復核發額度。</small>
                      </div>
                    )}
                    {btn('立即對帳', 'runCheck', 'daily')}
                    <p>僅帳務不符會暫停核發與新增獎勵預算，差額消除後才能結案。行為提示需人工查證。</p>
                    {!data.alerts.length && '目前沒有待處理提示。'}
                    {data.alerts.map((a) => (
                      <div key={a.id} className={p.item}>
                        <strong>
                          {labels[a.kind]} {['balance', 'journal'].includes(a.kind) ? '' : a.magnitude}
                        </strong>
                        <small>
                          會員 {a.uid} · 最近偵測 {dateLabel(a.seen)}
                        </small>
                        {btn('複核結案', 'resolveAlert', a.id)}
                      </div>
                    ))}
                  </section>
                )}
                <section className={p.card}>
                  <h2 id="members">會員與核發紀錄</h2>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const form = e.currentTarget;
                      void run({ action: 'lookup', term: new FormData(form).get('term') });
                      form.reset();
                    }}
                  >
                    <label>
                      完整會員編號或信箱
                      <input
                        aria-label="完整會員編號或信箱"
                        name="term"
                        required
                        maxLength={254}
                        autoComplete="off"
                      />
                    </label>
                    <button disabled={busy}>查詢會員</button>
                  </form>
                  {hit === null && <p role="status">查無可管理的會員。</p>}
                  {hit && (
                    <div className={p.item}>
                      <strong>
                        {hit.verified ? '信箱已驗證' : '信箱未驗證'} ·{' '}
                        {hit.status === 'active' ? '使用中' : '停用中'}
                      </strong>
                      <small>{hit.id}</small>
                      {hit.status === 'active' && btn('停權', 'suspend', hit.id)}
                      {hit.history.map((v, i) => (
                        <p key={i}>
                          {dateLabel(v.created)}　{labels[v.kind]}
                        </p>
                      ))}
                      <h3>最近五筆核發</h3>
                      <small>
                        限 24 小時內整筆撤回，核發後若有支出、保留預算或帳務待查即拒絕，原額度不重置。
                      </small>
                      {hit.grants.map((g) => (
                        <div key={g.id} className={p.item}>
                          {dateLabel(g.created)} · {g.amount} 問幣　
                          {g.recalled
                            ? '已撤回'
                            : btn('撤回 ' + g.amount + ' 問幣', 'recall', g.id, { expected: g.amount })}
                        </div>
                      ))}
                    </div>
                  )}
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
                            {btn('認證通過', 'enterprise', c.id, {
                              status: 'approved',
                            })}
                            {btn('拒絕認證', 'enterprise', c.id, {
                              status: 'rejected',
                            })}
                          </>
                        ) : (
                          btn('撤銷認證', 'enterprise', c.id, {
                            status: 'revoked',
                          })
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
                  <h2 id="audit">近期操作紀錄</h2>
                  {data.audit.map((a, i) => (
                    <div key={i} className={p.item}>
                      {dateLabel(a.created)} · {labels[a.action]} ·{' '}
                      {a.state === 'done' ? '完成' : a.state === 'failed' ? '失敗' : '需確認'}
                      <small>
                        操作員 {a.operator} · {a.subject}
                      </small>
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
