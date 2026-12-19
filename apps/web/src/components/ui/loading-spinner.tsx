import styles from './loading-spinner.module.css';

type LoadingProps = {
  label?: string;
  variant?: 'screen' | 'section' | 'compact';
};

// A checked questionnaire on a perforated ticket. Keep the SVG self-contained
// so the initial server response can paint it before scripts or fonts arrive.
function SurveyTicket() {
  return (
    <svg className={styles.ticket} viewBox="0 0 144 106" width="144" height="106" fill="none" aria-hidden="true" focusable="false">
      <g className={styles.back}>
        <rect x="24" y="19" width="102" height="62" rx="10" fill="var(--q-primary)" />
        <rect x="29" y="24" width="92" height="52" rx="6" stroke="var(--q-on-dark)" strokeOpacity=".6" />
      </g>
      <g className={styles.front}>
        <path
          fill="var(--q-surface-dark)"
          d="M24 26h65a6 6 0 0 0 12 0h10a10 10 0 0 1 10 10v44a10 10 0 0 1-10 10h-10a6 6 0 0 0-12 0H24a10 10 0 0 1-10-10V36a10 10 0 0 1 10-10Z"
        />
        <path d="M95 37v42" stroke="var(--q-on-dark-soft)" strokeWidth="1.5" strokeDasharray="3 4" strokeLinecap="round" />
        <path d="M105 43h7m-7 5h7m-7 9h7m-7 5h7m-7 11h7" stroke="var(--q-on-dark)" strokeOpacity=".85" strokeWidth="2" />
        <path d="M105 52h7m-7 15h7" stroke="var(--q-on-dark)" strokeWidth="3" />
        <rect x="27" y="44" width="28" height="28" rx="7" fill="var(--q-on-dark)" />
        <path className={styles.check} pathLength="1" d="m33 58 5.5 5.5L49 52" stroke="var(--q-primary-active)" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M64 50h17m-17 8h13m-13 8h8" stroke="var(--q-on-dark)" strokeWidth="3" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export function LoadingSpinner({ label = '載入中', variant = 'section' }: LoadingProps) {
  return (
    <div className={`${styles.loader} ${styles[variant]}`} role="status" aria-label={label}>
      <SurveyTicket />
      {variant === 'screen' && (
        <span aria-hidden="true" className="font-serif text-[1.75rem] font-semibold leading-tight text-q-ink">
          券問 <span lang="en">QuanWen</span>
        </span>
      )}
      <span className={styles.track} aria-hidden="true" />
      <span className={styles.label}>{label}</span>
    </div>
  );
}
