import Link from 'next/link';
import s from './agora.module.css';

export function Wordmark({ href = "/", className = "" }: { href?: string; className?: string } = {}) {
  return (
    <Link href={href} className={`${s.wordmark} ${className}`} aria-label={href === "/" ? "券問 QuanWen 首頁" : "券問 QuanWen"}>
      <svg viewBox="0 0 42 39" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <path d="M1.5 1.5h31v26h-31z" />
        <path d="M33 7h7.5v25h-6l2 5-10-5H14v-4" />
      </svg>
      <span>券問</span>
      <i lang="en">QuanWen</i>
    </Link>
  );
}

export function Arrow() {
  return (
    <svg viewBox="0 0 38 22" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M1 11h35M26 1l10 10-10 10" />
    </svg>
  );
}
