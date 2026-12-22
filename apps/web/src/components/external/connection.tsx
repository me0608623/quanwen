'use client';
import { useState } from 'react';
import s from './center.module.css';
export function GoogleGuide({ source, automatic }: { source: string; automatic: boolean }) {
  const [expanded, show] = useState(false);
  let valid = false,
    ready = false,
    invalid = false;
  try {
    const u = new URL(source);
    valid =
      u.origin === 'https://docs.google.com' && /^\/forms\/d\/(e\/)?[\w-]+\/viewform\/?$/.test(u.pathname);
    const keys = [...u.searchParams].filter(([k]) => k.startsWith('entry.'));
    ready = valid && keys.length === 1 && /^entry\.\d{1,12}$/.test(keys[0][0]) && keys[0][1] === 'QWTEST';
    invalid = keys.length > 0 && !ready;
  } catch {}
  return (
    <>
      {(automatic || valid || expanded) && (
        <div className={s.note}>
          <strong>Google 表單連接檢查</strong>
          <p>{valid ? '✓ 已辨識完整填答網址' : '1. 請貼上以 /viewform 結尾的 Google 填答網址。'}</p>
          <p>
            {ready
              ? '✓ 已辨識預填欄位，領碼後會自動帶入。'
              : invalid
                ? '預填設定有誤，只能預填一題，值須為 QWTEST。'
                : '2. 加入必填簡答「券問識別碼」。沒有預填設定時仍可手動貼碼。'}
          </p>
          {automatic && (
            <p>3. 建立活動後使用同一份表單的編輯網址授權。系統會比對網址、題名、題型與必填設定。</p>
          )}
        </div>
      )}
      <button type="button" className={s.back} aria-expanded={expanded} onClick={() => show(!expanded)}>
        {expanded ? '收起預填說明' : '如何自動帶入 Google 識別碼？'}
      </button>
      {expanded && (
        <p className={s.hint}>
          在 Google 表單編輯器選「更多」→「預先填寫表單」，只在「券問識別碼」輸入
          QWTEST，取得連結並貼到上方。請先確認測試值出現在正確欄位。請分享券問活動網址，勿轉傳個人預填連結。
        </p>
      )}
      {invalid && <p role="alert">請移除其他預填答案後重試。</p>}
    </>
  );
}
export function participantLink(link: string, key: string | null, code: string) {
  if (!key) return link;
  const u = new URL(link);
  if (u.origin !== 'https://docs.google.com' || !/^entry\.\d{1,12}$/.test(key)) return link;
  u.searchParams.set('usp', 'pp_url');
  u.searchParams.set(key, code);
  return u.href;
}

export function Rehearsal({
  source,
  amount,
  capacity,
  slots,
  draw,
  automatic,
  sheet,
}: {
  source: string;
  amount: number;
  capacity: number;
  slots: number;
  draw: boolean;
  automatic: boolean;
  sheet: boolean;
}) {
  const [step, setStep] = useState(0);
  let url: URL;
  try {
    url = new URL(source);
  } catch {
    return null;
  }
  const g = url.hostname === 'docs.google.com';
  const form = g && /^\/forms\/d\/(e\/)?[\w-]+\/viewform\/?$/.test(url.pathname);
  const provider = form
    ? 'Google 表單'
    : /(^|\.)surveycake\.com$/.test(url.hostname)
      ? 'SurveyCake'
      : /^(forms\.(office|microsoft)\.com|forms\.office\.com\.cn|forms\.cloud\.microsoft)$/.test(url.hostname)
        ? 'Microsoft Forms'
        : '外部表單';
  const entries = [...url.searchParams].filter(([k]) => k.startsWith('entry.'));
  const ready =
    form && entries.length === 1 && /^entry\.\d+$/.test(entries[0][0]) && entries[0][1] === 'QWTEST';
  const wrong =
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.pathname.endsWith('/edit') ||
    (g && !form) ||
    (automatic && !sheet && !form) ||
    (form && entries.length && !ready);
  const valid =
    Number.isInteger(capacity) &&
    capacity >= 1 &&
    capacity <= 500 &&
    Number.isInteger(amount) &&
    amount >= 1 &&
    amount <= 1000 &&
    (!draw || (Number.isInteger(slots) && slots > 0 && slots <= capacity));
  if (wrong || !valid)
    return (
      <p role="alert">
        {wrong ? '請檢查公開作答網址及來源，請勿貼入後台或試算表。' : '請先確認份數、名額及問幣。'}
      </p>
    );
  const reserved = amount * (draw ? slots : capacity);
  return (
    <div className={s.note}>
      <strong>{provider} · 發布前試跑</strong>
      <p>
        {ready ? '自動帶碼' : '手動貼碼'} ·{' '}
        {automatic ? '授權後檢查欄位及題型' : '人工核對，匯入時再確認題型'}
        。試跑只在此裝置執行，不交卷、不扣款。
      </p>
      {step > 0 && (
        <p>
          ① 已模擬領碼 QWTEST。
          {ready ? '可開啟作答頁確認預填位置。' : '請確認所有分支都會顯示必填的「券問識別碼」。'}
        </p>
      )}
      {step > 0 && form && (
        <a
          href={url.origin + url.pathname + (ready ? '?usp=pp_url&' + entries[0][0] + '=QWTEST' : '')}
          target="_blank"
          rel="noopener noreferrer"
          className={s.back}
        >
          查看測試填答頁（請勿送出）
        </a>
      )}
      {step > 1 && (
        <p>
          ② 模擬交卷，{sheet ? '試算表進入人工複核' : automatic ? '等待 Google 核對' : '等待發卷者核對'}
          。若未通過，不發放問幣。
        </p>
      )}
      {step > 2 && (
        <p>
          ③ 模擬核准。
          {draw
            ? '已取得一次抽獎資格，獎池 ' + reserved + ' 問幣，結算時抽出最多 ' + slots + ' 名。'
            : '已入帳 ' + amount + ' 問幣，剩餘預算 ' + (reserved - amount) + ' 問幣。'}
          再次提交同一編號增加 0 問幣。
        </p>
      )}
      <button className={s.back} type="button" onClick={() => setStep((step + 1) % 4)}>
        {['模擬領碼', '模擬交卷', '模擬核准與重送', '重設試跑'][step]}
      </button>
    </div>
  );
}
