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
