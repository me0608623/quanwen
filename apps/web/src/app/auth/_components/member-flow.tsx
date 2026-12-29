'use client';
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Mark } from "@/components/brand/mark";
import { accountRequest } from './account-request';
import s from './member.module.css';

type Mode = 'verify' | 'forgot' | 'reset';
const T: Record<Mode, { h: string; p: string; b: string; ok: string }> = {
  verify: { h: '驗證電子郵件', p: '請輸入目前的帳號密碼，確認這是你的信箱。', b: '驗證', ok: '電子郵件驗證完成。' },
  forgot: { h: '忘記密碼', p: '請輸入註冊時使用的電子郵件，我們會寄送重設連結。', b: '寄送重設連結', ok: '若此信箱已註冊，請查看收件匣或垃圾郵件，並在 15 分鐘內開啟最新連結。' },
  reset: { h: '重設密碼', p: '請設定新密碼，至少 15 個字元，最多 72 位元組。', b: '設定新密碼', ok: '密碼已更新，請使用新的密碼登入。' },
};
const failMsg = (st: number, m: Mode) =>
  st === 400 ? (m === 'forgot' ? '請輸入有效的電子郵件。' : '連結無效或已過期，請重新取得。')
  : st === 401 ? '密碼不正確，請再試一次。'
  : st === 409 ? '新密碼不可與先前的密碼相同。'
  : st === 429 ? '嘗試過於頻繁，請稍後再試。'
  : st === 503 ? '郵件服務暫時無法使用，請稍後再試。'
  : st === 0 ? '無法連線至伺服器，請檢查網路後再試。'
  : '發生錯誤，請稍後再試。';
const okPw = (p: string) => !!p.trim() && [...p].length >= 15 && new TextEncoder().encode(p).length <= 72;

export function MemberFlow({ mode }: { mode: Mode }) {
  const t = T[mode], forgot = mode === 'forgot', reset = mode === 'reset';
  const [code, setCode] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [phase, setPhase] = useState<'idle' | 'busy' | 'ok' | 'dead'>('idle');
  const [error, setError] = useState('');
  const lock = useRef(false);
  const read = useRef(false);
  const off = phase !== 'idle';
  const fresh = <a href={mode === 'verify' ? '/account' : '/auth/forgot-password'}>{mode === 'verify' ? '返回帳戶頁面' : '重新申請重設連結'}</a>;

  useEffect(() => {
    if (mode === 'forgot' || read.current) return;
    read.current = true;
    const hex = window.location.hash.slice(1);
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    queueMicrotask(()=>setCode(/^[0-9a-f]{64}$/.test(hex) ? hex : ''));
  }, [mode]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (off || lock.current) return;
    const problem = forgot
      ? (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? '' : '請輸入有效的電子郵件。')
      : !okPw(pw) ? '密碼至少需 15 個字元，且 UTF-8 編碼後不可超過 72 位元組。'
      : reset && pw !== pw2 ? '兩次輸入的密碼不相符。' : '';
    if (problem) { setError(problem); return; }
    lock.current=true;
    setPhase('busy'); setError('');
    const st = await accountRequest(mode, forgot ? { email:email.trim() } : { code: code ?? '', password: pw }).catch(() => 0);
    lock.current=false;
    const ok = st === (forgot ? 202 : 200), dead = st === 400 && !forgot;
    if (ok && mode==='verify') {
      // Other tabs must fetch their own account. No identity, code or verification state is shared.
      try { localStorage.setItem('qw_refresh_account', String(Date.now())); } catch { /* focus fallback */ }
    }
    if (ok || dead) { setCode(null); setPw(''); setPw2(''); }
    setError(ok ? '' : failMsg(st, mode));
    setPhase(ok ? 'ok' : dead ? 'dead' : 'idle');
  }

  return (
    <main className={s.sheet}>
      <div className={s.art} aria-hidden />
      <section className={s.page}>
        <Link className={s.mark} href="/" aria-label="回券問首頁"><Mark size={42} animate />券問 <span>QuanWen</span></Link>
        <div className={s.content}>
          <h1>{t.h}</h1>
          {phase === 'ok' ? (
            <p role="status">{t.ok}</p>
          ) : phase==='dead' ? (
            <><p role="alert">{error}</p><p className={s.change}>{fresh}</p></>
          ) : code === '' ? (
            <><p className={s.error} role="alert">連結遺失或無效，請重新取得。</p><p className={s.change}>{fresh}</p></>
          ) : forgot || code ? (
            <form onSubmit={submit} noValidate aria-busy={phase === 'busy'}>
              <p>{t.p}</p>
              {forgot ? (
                <div className={s.field}>
                  <label htmlFor="mf-email">電子郵件</label>
                  <input id="mf-email" aria-label="電子郵件" type="email" maxLength={254} autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} disabled={off} required />
                </div>
              ) : (
                <>
                  <div className={s.field}>
                    <label htmlFor="mf-pw">{reset ? '新的密碼' : '目前的密碼'}</label>
                    <input id="mf-pw" aria-label={reset ? "新的密碼":"目前的密碼"} type="password" autoComplete={reset ? 'new-password' : 'current-password'} value={pw} onChange={e => setPw(e.target.value)} disabled={off} required />
                  </div>
                  {reset && (
                    <div className={s.field}>
                      <label htmlFor="mf-pw2">再次輸入新密碼</label>
                      <input id="mf-pw2" aria-label="再次輸入新密碼" type="password" autoComplete="new-password" value={pw2} onChange={e => setPw2(e.target.value)} disabled={off} required />
                    </div>
                  )}
                </>
              )}
              {error && <p className={s.error} role="alert">{error}</p>}
              <button className={s.submit} type="submit" disabled={off}>{phase === 'busy' ? '處理中…' : t.b}</button>
            </form>
          ) : null}
          <div className={s.change}><a href={reset && phase==="ok" ? "/auth/login?reset=1" : "/auth/login"}>返回登入</a></div>
        </div>
      </section>
    </main>
  );
}
