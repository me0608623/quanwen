'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { Menu, X } from 'lucide-react';
import { Wordmark } from './agora-marks';
import s from './agora.module.css';

const links = [
  ['如何媒合', '#how-it-works'],
  ['互惠交換', '#mutual-flow'],
  ['獎勵商店', '/shop'],
  ['常見問題', '#questions'],
];

export function AgoraNav() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <header
      className={s.header}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <div className={s.bar}>
        <Wordmark />
        <button
          type="button"
          ref={trigger}
          aria-controls="home-navigation"
          aria-expanded={open}
          aria-label={open ? '關閉導覽選單' : '開啟導覽選單'}
          className={s.toggle}
          onClick={() => setOpen(!open)}
        >
          {open ? <X aria-hidden /> : <Menu aria-hidden />}
        </button>
        <nav id="home-navigation" aria-label="首頁導覽" className={s.nav} data-open={open}>
          {links.map(([name, href]) => (
            <Link key={href} href={href} prefetch={false} onClick={() => setOpen(false)}>
              {name}
            </Link>
          ))}
          <Link className={s.mobileLink} href="/unfinished" prefetch={false} onClick={() => setOpen(false)}>
            未完成問卷
          </Link>
        </nav>
        <div className={s.actions}>
          <Link href="/auth/login" prefetch={false}>
            登入
          </Link>
          <Link href="/auth/register" prefetch={false}>
            免費註冊
          </Link>
        </div>
      </div>
    </header>
  );
}
