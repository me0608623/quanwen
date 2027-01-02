'use client';
import { useEffect, useState } from 'react';
import { memberApi, dateLabel } from '@/lib/hub';
import p from './paper.module.css';

type Product = {
  id: string;
  title: string;
  issuer: string;
  cost: number;
  face: number;
  terms: string;
  sources?: string[] | null;
};
type Catalog = {
  available: number;
  offers: Product[];
  history: (Product & { issued: string; voided: string | null })[];
};
const list = () => memberApi<Catalog>('members/hub', { action: 'vouchers' });

export function Vouchers({ reload }: { reload: () => Promise<void> }) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [message, say] = useState('');
  const [busy, wait] = useState(false);
  const [selected, select] = useState('');
  useEffect(() => {
    let live = true;
    void list()
      .then((v) => {
        if (live) setCatalog(v);
      })
      .catch(() => {
        if (live) say('無法讀取電子禮券，請更新紀錄。');
      });
    return () => {
      live = false;
    };
  }, []);

  async function update() {
    wait(true);
    select('');
    say('');
    try {
      setCatalog(await list());
      await reload();
    } catch {
      say('無法更新，請稍後再試。');
    } finally {
      wait(false);
    }
  }
  async function claim(item: Product) {
    if (busy) return;
    wait(true);
    select('');
    say('');
    try {
      await memberApi('members/hub', {
        action: 'claimVoucher',
        id: item.id,
        cost: item.cost,
        confirm: '確認兌換',
      });
      say('已領取，可從「我的電子禮券」開啟。');
    } catch {
      say('未確認兌換結果，請先核對領券紀錄、庫存及餘額。');
    }
    try {
      setCatalog(await list());
      await reload();
    } catch {
      setCatalog(undefined);
      say('紀錄尚未更新，請先更新紀錄再操作。');
    } finally {
      wait(false);
    }
  }
  async function open(id: string) {
    if (busy) return;
    wait(true);
    say('');
    try {
      const { url } = await memberApi<{ url: string }>('members/hub', { action: 'openVoucher', id });
      if (!url.startsWith('https://')) throw new Error();
      const link = document.createElement('a');
      link.href = url;
      link.rel = 'noreferrer noopener';
      link.referrerPolicy = 'no-referrer';
      link.click();
    } catch {
      say('暫時無法開啟。請重新登入或聯絡客服，無須再次兌換。');
    } finally {
      wait(false);
    }
  }
  return (
    <section className={p.card} style={{ marginTop: 20 }} aria-busy={busy}>
      <h2 id="vouchers">電子禮券</h2>
      {message && (
        <p role="status" className={p.message}>
          {message}
        </p>
      )}
      {!catalog && !message && <p>查詢中…</p>}
      {catalog && (
        <>
          {catalog.history.length > 0 && (
            <>
              <h3>我的電子禮券</h3>
              <small>在發行方頁面出示票券並確認餘額。請勿分享連結、截圖或條碼。</small>
              {catalog.history.map((t) => (
                <div className={p.item} key={t.id}>
                  <b>
                    {t.title} · NT$ {t.face}
                  </b>
                  <p>
                    {t.issuer} · {dateLabel(t.issued)} 已領取 · {t.cost} 問幣
                  </p>
                  <small>{t.terms}</small>
                  <details>
                    <summary>客服查詢編號</summary>
                    {t.id}
                  </details>
                  {t.voided ? (
                    <p>
                      已於 {dateLabel(t.voided)} 作廢，退回 {t.cost} 問幣。
                    </p>
                  ) : (
                    <button disabled={busy} onClick={() => void open(t.id)}>
                      開啟官方票券 ↗
                    </button>
                  )}
                </div>
              ))}
            </>
          )}
          {catalog.offers.length > 0 ? (
            <>
              <h3>可用於兌換的問幣　{catalog.available}</h3>
              <p>
                只計入指定問卷審核通過並入帳的獎勵，支出及預留會優先扣除此額度。其他問幣仍可用於站內功能。
              </p>
              {catalog.offers[0]?.sources?.length ? (
                <details>
                  <summary>我參與的指定問卷</summary>
                  {catalog.offers[0].sources.map((title, i) => (
                    <p key={i}>{title}</p>
                  ))}
                </details>
              ) : null}
              <small>每人每批限領一張，依確認時庫存為準。領取後請到發行方頁面使用，問幣無法提領現金。</small>
              <div className={p.grid}>
                {catalog.offers.map((t) => (
                  <article key={t.id} className={p.item}>
                    <strong>
                      {t.title} · NT$ {t.face}
                    </strong>
                    <p>發行方 · {t.issuer}</p>
                    <p>{t.terms}</p>
                    <p>需 {t.cost} 問幣</p>
                    {catalog.available < t.cost ? (
                      <small>尚差 {t.cost - catalog.available} 枚符合資格的問幣</small>
                    ) : selected === t.id ? (
                      <div>
                        <p>
                          確認後扣除 {t.cost} 問幣，剩餘兌換額度 {catalog.available - t.cost}
                          。若未收到票券或需申請解除契約，請聯絡<a href="#help">會員協助</a>。
                        </p>
                        <div className={p.row}>
                          <button disabled={busy} onClick={() => select('')}>
                            取消
                          </button>
                          <button disabled={busy} onClick={() => void claim(t)}>
                            確認兌換
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button disabled={busy} onClick={() => select(t.id)}>
                        使用 {t.cost} 問幣兌換
                      </button>
                    )}
                  </article>
                ))}
              </div>
            </>
          ) : (
            <p>
              目前沒有可兌換的電子禮券。問卷附贈的優惠券請至<a href="#coupons">我的優惠券</a>查看。
            </p>
          )}
        </>
      )}
      <div className={p.row}>
        <button disabled={busy} onClick={() => void update()}>
          更新禮券紀錄
        </button>
        <a href="#help">兌換問題與申訴</a>
      </div>
    </section>
  );
}
