'use client';
import { Vouchers } from './vouchers';
import Link from 'next/link';
import {Journal} from '@/components/reader-journal';
import { LocalImport } from '@/components/local-import';
import { useState, useEffect } from 'react';
import { memberApi, dateLabel, type Hub } from '@/lib/hub';
import { NextStep } from './next-step';
import p from './paper.module.css';
const types: Record<string, string> = {
  card_win:'刮刮卡獎勵',card_buy:'刮刮卡購買',card_return:'刮刮卡退款',
  voucher_void: '禮券作廢退回',
  voucher: '電子禮券兌換',
  avatar: '頭貼兌換',
  recall: '撤回核發',
  grant: '問幣申請',
  report: '問卷檢舉',
  support: '會員協助',
  reward_in: '填答獎勵',
  reward_out: '問卷支出',
  refund: '退回預算',
  admin_adjustment: '核准發放',
};
export default function Center() {
  const [now, tick] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const [data, set] = useState<Hub>(),
    [notice, say] = useState(''),
    [busy, wait] = useState(false);
  const [checked, show] = useState<{ title: string; code: string }>();
  const [report] = useState(() => {
    const id = typeof window === 'undefined' ? null : new URLSearchParams(location.search).get('report');
    return id && /^[a-f0-9-]{36}$/.test(id) ? id : '';
  });
  const [kind, choose] = useState(report ? 'report' : 'support');
  async function reload() {
    const h = await memberApi<Hub>('members/hub');
    set(h);
  }
  useEffect(() => {
    let active = true;
    void memberApi<Hub>('members/hub')
      .then((h) => {
        if (!active) return;
        set(h);
        if (['#vouchers', '#ledger', '#coupons', '#help', '#saved', '#records'].includes(location.hash))
          requestAnimationFrame(() => document.getElementById(location.hash.slice(1))?.scrollIntoView());
      })
      .catch((e) => {
        if (active) say(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  async function run(work: () => Promise<string>) {
    if (busy) return;
    wait(true);
    say('');
    try {
      say(await work());
      await reload();
    } catch (e) {
      say((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const business = data?.enterprise;
  return (
    <main className={p.page}>
      <small>我的券問　／　會員服務</small>
      <h1>問幣與優惠券</h1>
      {data?.role==='respondent' && <><Journal/><Link href="/tasks?tab=history">查看填答紀錄與實收獎勵 →</Link></>}
      {notice && (
        <div role="status" className={p.message}>
          {notice}
        </div>
      )}
      {!data ? (
        <p>
          {notice ? (
            <>
              <button onClick={() => void run(async () => '已更新紀錄')} disabled={busy}>
                重試連線
              </button>
              　<a href="/account">前往個人資料確認信箱</a>
            </>
          ) : (
            '正在讀取會員紀錄…'
          )}
        </p>
      ) : (
        <>
          <section className={p.hero}>
            <div className={p.row}>
              <strong className={p.balance}>{data.balance} 問幣</strong>
              <span>可用</span>
              <span>另有 {data.locked} 問幣保留於問卷預算</span>
            </div>
            <p>填答有獎問卷並通過審核即可累積問幣。發問卷時可用於設定獎勵，不提供儲值或提領。</p>
            <div className={p.row}>
              <a href={data.role === 'surveyor' ? '/dashboard/surveys/new' : '/tasks'}>
                {data.role === 'surveyor' ? '建立問卷' : '找可填問卷'}
              </a>
              {data.staff && <a href="/operations">營運後台</a>}
              <a href="#ledger">收支</a>
              <a href="#vouchers">電子禮券</a>
              <a href="#coupons">優惠券</a>
              <a href="#help">申請與協助</a>
              <a href="/center">更新紀錄</a>
            </div>
          </section>
          {data.flags.held && (
            <p className={p.message}>
              問幣帳務核對中，已暫停新增獎勵預算與核發。
              <a href="#help">聯繫營運人員</a>
            </p>
          )}
          {data.progress && <NextStep now={now} info={data.progress} />}
          <Vouchers reload={reload} />
          <div className={p.grid}>
            <section className={p.card}>
              <h2 id="ledger">近期收支</h2>
              {!data.ledger.length && <p>收到第一筆問幣後，就能在這裡查看明細。</p>}
              {data.ledger.map((t) => (
                <div key={t.id} className={p.item}>
                  {types[t.type]}　
                  {t.type === 'voucher' || t.type === 'reward_out' || t.type === 'recall' || t.type === 'avatar' || t.type==='card_buy'
                    ? '−'
                    : t.type === 'refund'
                      ? '解鎖 '
                      : '＋'}
                  {t.amount} 問幣<small>{dateLabel(t.created)}</small>
                </div>
              ))}
            </section>
            <section className={p.card}>
              <h2 id="coupons">我的優惠券</h2>
              {!data.coupons.length && <p>選擇附贈優惠券的問卷，通過審核後即可取得專屬券碼。</p>}
              {data.coupons.map((c) => (
                <div key={c.id} className={p.item}>
                  {c.title}
                  <small>
                    {dateLabel(c.expires)} 到期{' '}
                    {c.code && Date.parse(c.expires) > now && Date.parse(c.expires) - now < 3 * 86400000 && (
                      <span className={p.warn}> · 三天內到期</span>
                    )}
                  </small>
                  {c.code && Date.parse(c.expires) > now ? (
                    <details>
                      <summary>到店出示券碼</summary>
                      <code>{c.code}</code>
                    </details>
                  ) : c.status === 'used' ? (
                    '已核銷'
                  ) : (
                    '已失效'
                  )}
                </div>
              ))}
            </section>
            <section id="help" className={p.card}>
              <h2>申請與協助</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = e.currentTarget,
                    note = new FormData(f).get('note');
                  void run(async () => {
                    await memberApi('members/hub', {
                      action: 'ticket',
                      kind,
                      note,
                      id: kind === 'report' ? report : undefined,
                    });
                    f.reset();
                    return '已送出，可於服務紀錄查看回覆。';
                  });
                }}
              >
                <select aria-label="服務種類" value={kind} onChange={(e) => choose(e.target.value)}>
                  <option value="support">會員協助</option>
                  {data.role === 'surveyor' && data.flags.rewards && !data.staff && (
                    <option value="grant">申請發卷問幣</option>
                  )}
                  {report && <option value="report">檢舉此問卷</option>}
                </select>
                {kind === 'grant' && (
                  <p>請說明用途與需求。人工審核後發放，每人 7 天內最多 100 問幣，依當日額度核定。</p>
                )}
                <label>
                  說明
                  <input
                    required
                    name="note"
                    aria-label="說明"
                    maxLength={300}
                    placeholder="請勿填寫個資或網址"
                  />
                </label>
                <button disabled={busy}>送出申請</button>
              </form>
            </section>
            <section className={p.card}>
              <h2>服務紀錄</h2>
              {!data.tickets.length && '目前沒有申請。'}
              {data.tickets.map((t) => (
                <div className={p.item} key={t.id}>
                  <small>
                    {types[t.kind]} · {dateLabel(t.created)}
                  </small>
                  {t.body}
                  <p>{t.reply || '等待處理'}</p>
                </div>
              ))}
            </section>
            {data.role === 'surveyor' && (
              <section className={p.card}>
                <LocalImport />
              </section>
            )}
            {data.role === 'surveyor' && (
              <section className={p.card}>
                <h2>企業認證</h2>
                {business && (
                  <p>
                    {business.name} ·{' '}
                    {
                      (
                        {
                          pending: '審核中',
                          approved: '已認證',
                          rejected: '未通過',
                          revoked: '已停用',
                        } as Record<string, string>
                      )[business.status]
                    }{' '}
                    {business.reason}
                  </p>
                )}
                {data.flags.merchant && (!business || business.status === 'rejected') && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const values = Object.fromEntries(new FormData(e.currentTarget));
                      void run(async () => {
                        await memberApi('promotions/enterprise', values);
                        return '已提交企業認證。';
                      });
                    }}
                  >
                    <label>
                      企業名稱
                      <input required name="name" aria-label="企業名稱" minLength={2} maxLength={40} />
                    </label>
                    <label>
                      統一編號
                      <input
                        required
                        name="registration"
                        aria-label="統一編號"
                        inputMode="numeric"
                        pattern="[0-9]{8}"
                      />
                    </label>
                    <label>
                      官網
                      <input required name="website" aria-label="官網" type="url" placeholder="https://" />
                    </label>
                    <label>
                      業務聯絡信箱
                      <input required name="contact" aria-label="業務聯絡信箱" type="email" />
                    </label>
                    <small>資料僅供企業認證及聯繫使用。</small>
                    <button disabled={busy}>申請企業認證</button>
                  </form>
                )}
              </section>
            )}
            {data.merchant && data.role === 'surveyor' && (
              <section className={p.card}>
                <h2>到店核銷</h2>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = e.currentTarget,
                      values = new FormData(f),
                      code = String(values.get('code')).trim();
                    void run(async () => {
                      if (checked?.code !== code) {
                        const item = await memberApi<{ title: string }>('promotions/merchant/inspect', {
                          code,
                        });
                        show({ ...item, code });
                        return '請確認優惠內容後再核銷。';
                      }
                      await memberApi('promotions/merchant/redeem', {
                        code,
                        store: values.get('store'),
                        visit: values.get('visit'),
                      });
                      show(undefined);
                      f.reset();
                      return '已核銷。';
                    });
                  }}
                >
                  <label>
                    專屬券碼
                    <input name="code" aria-label="專屬券碼" required onChange={() => show(undefined)} />
                  </label>
                  {checked && (
                    <>
                      <p>{checked.title}</p>
                      <label>
                        門市
                        <input name="store" aria-label="門市" required maxLength={60} />
                      </label>
                      <select aria-label="來客" name="visit">
                        <option value="unknown">未指定</option>
                        <option value="new">新客</option>
                        <option value="returning">回訪</option>
                      </select>
                    </>
                  )}
                  <button disabled={busy}>{checked ? '確認核銷一次' : '查驗券碼'}</button>
                </form>
              </section>
            )}
          </div>
        </>
      )}
    </main>
  );
}
