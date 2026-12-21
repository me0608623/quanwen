import Link from 'next/link';
import s from './agora.module.css';

export function Wordmark() {
  return (
    <Link href="/" className={s.wordmark} aria-label="券問 QuanWen 首頁">
      <svg
        viewBox="0 0 64 54"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M8 3h48M11 6h42M12 8h40M19 22h26m-26 3h26M18 27h28M19 29l-1 22m27-22 1 22M24 30l-.5 21M30 30v21m4-21v21M40 30l.5 21" />
        {[false, true].map((side) => (
          <g key={String(side)} transform={side ? 'translate(64) scale(-1 1)' : undefined}>
            <path d="M32 13C23 13 20 8 12 8a9.5 9.5 0 1 0 0 19c10.5 0 10.5-14.5 1-14.5-7 0-7 10 0 10 4.2 0 4.2-6 .6-6-1.3 0-1.8.9-1.7 1.8" />
            <path strokeWidth="1.4" d="M22 13l1 6h2l1-4 1 4h2l1-4" />
          </g>
        ))}
      </svg>
      <span>券問</span>
      <i lang="en">QuanWen</i>
    </Link>
  );
}

export function Laurel() {
  return (
    <svg aria-hidden="true" viewBox="0 0 110 48" className={s.laurel} fill="currentColor">
      {[false, true].map((side) => (
        <g key={String(side)} transform={side ? 'translate(110) scale(-1 1)' : undefined}>
          <path d="M67 46Q60 37 44 34Q24 30 11 13Q21 30 43 36Q57 38 64 47Z" />
          <path d="M12 18Q2 14 4 2Q13 7 12 18ZM22 25Q11 18 16 10Q23 14 22 25ZM35 32Q24 28 24 18Q34 21 35 32ZM49 35Q38 34 35 24Q46 25 49 35Z" />
          <path d="M17 22Q7 24 1 17Q10 15 17 22ZM28 30Q16 34 10 27Q20 25 28 30ZM41 35Q31 42 21 36Q32 32 41 35ZM53 37Q46 46 35 42Q44 37 53 37Z" />
        </g>
      ))}
    </svg>
  );
}

export function Compass() {
  return (
    <a href="#how-it-works" className={s.compass} aria-label="查看雙方媒合步驟">
      <svg viewBox="0 0 56 56" fill="none" aria-hidden="true">
        <circle cx="28" cy="28" r="26" fill="#62492c" stroke="#ecd5a6" strokeWidth="1.6" />
        <circle cx="28" cy="28" r="23.5" stroke="#b8965d" />
        {Array.from({ length: 8 }, (_, i) => (
          <g key={i} transform={`rotate(${i * 45} 28 28)`}>
            <path d={i % 2 ? 'M28 28l-4-6 4-12Z' : 'M28 28l-4-8 4-20Z'} fill="#ffe4ae" />
            <path d={i % 2 ? 'M28 28l4-6-4-12Z' : 'M28 28l4-8-4-20Z'} fill="#bb9053" />
          </g>
        ))}
        <circle cx="28" cy="28" r="2.4" fill="#f9e4b1" />
      </svg>
    </a>
  );
}

export function Arrow() {
  return (
    <svg viewBox="0 0 36 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M1 8h33M27 1l7 7-7 7" />
    </svg>
  );
}
