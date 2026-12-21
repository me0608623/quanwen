import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, Handshake } from 'lucide-react';
import type { MutualPair, MutualStatus } from '@/hooks/use-mutual';
import s from './feedback.module.css';

type Match = { status: MutualStatus; expiresAt: string | null };

export function isLiveMatch(pair: Match, now: number) {
  return (pair.status === 'matched' || pair.status === 'a_done' || pair.status === 'b_done') &&
    (!pair.expiresAt || Date.parse(pair.expiresAt) > now);
}

// Remove the notice even when a detail page stays open after polling stops.
function useLiveMatch<T extends Match>(matches: T[]) {
  const [now, setNow] = useState(Date.now);
  const match = matches.find(pair => isLiveMatch(pair, now));
  const expiry = match?.expiresAt;
  useEffect(() => {
    if (!expiry) return;
    const delay = Math.max(0, Date.parse(expiry) - Date.now());
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(delay, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [expiry, now]);
  return match;
}

export function PairFeedback({ pair, external }: { pair: Match; external?: boolean }) {
  const match = useLiveMatch([pair]);
  return match ? <MatchNotice external={external} /> : null;
}

function MatchNotice({ title, href, external = false }: {
  title?: string;
  href?: string;
  external?: boolean;
}) {
  return (
    <div className={s.match}>
      <span className={s.matchMark}><Handshake size={26} aria-hidden strokeWidth={1.6} /></span>
      <div className="min-w-0 flex-1" role="status" aria-atomic="true">
        <h2>配對成功！</h2>
        <p>{title ? `你的互惠夥伴邀請你填寫「${title}」。`
          : external ? '填完對方的問卷後，記得回來上傳完成截圖。'
          : '你們可以開始互填了。雙方通過審核後，就能查看彼此的回答。'}</p>
      </div>
      {href && <Link href={href} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-paper-match px-4 font-semibold text-white hover:bg-paper-match-hover">
        前往互填 <ArrowRight size={16} aria-hidden />
      </Link>}
    </div>
  );
}

// The API determines whose turn it is. This is an inline update, never a
// redirect or toast that could repeat on each refresh of the match pool.
export function MatchHighlight({ pairs }: { pairs: MutualPair[] }) {
  const pair = useLiveMatch(pairs.filter(p => p.nextAction === 'fill_other' && p.other));
  if (!pair?.other) return null;
  return (
    <div className="mb-5">
      <MatchNotice key={pair.id} title={pair.other.surveyTitle} href={'/mutual/' + pair.id} />
    </div>
  );
}
