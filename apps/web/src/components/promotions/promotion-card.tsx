'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, ClipboardList, X } from 'lucide-react';
import { api } from '@/lib/api';

export type Promotion = {
  id: string;
  deliveryId?: string;
  headline: string;
  brand: string;
  copy: string;
  surveyId: string | null;
  url: string | null;
};
export function PromotionCard({ ad, onDismiss, preview }: {
  ad: Promotion; onDismiss?: () => void; preview?: boolean;
}) {
  const card = useRef<HTMLElement>(null);
  const deliveryId = preview ? undefined : ad.deliveryId;
  useEffect(() => {
    if (!deliveryId || !card.current || typeof IntersectionObserver === 'undefined') return;
    let visible = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sent = false;
    function schedule() {
      clearTimeout(timer);
      if (sent || !visible || document.visibilityState !== 'visible') return;
      timer = setTimeout(() => {
        if (!visible || document.visibilityState !== 'visible') return;
        sent = true;
        void api.post('/promotions/deliveries/' + deliveryId, { kind: 'view' }).catch(() => { sent = false; });
      }, 1000);
    }
    const observer = new IntersectionObserver(entries => {
      const last = entries[entries.length - 1];
      visible = !!last?.isIntersecting && last.intersectionRatio >= 0.5;
      schedule();
    }, { threshold: 0.5 });
    observer.observe(card.current);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [deliveryId]);

  const track = () => {
    // Keep the destination usable even when analytics is offline. The API de-duplicates retries.
    if (deliveryId) void api.post('/promotions/deliveries/' + deliveryId, { kind: 'click' }).catch(() => undefined);
  };
  const tracking = { onClick: track, onAuxClick: (e: { button: number }) => { if (e.button === 1) track(); } };
  const cta = 'inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#126b8a] px-4 text-sm font-semibold text-white hover:bg-[#0f5d78]';
  const label = ad.surveyId ? '查看企業問卷' : '了解活動';
  const external = ad.url?.startsWith('https://') ? ad.url : null;
  return (
    <aside ref={card} aria-label="企業廣告" className="relative min-w-0 rounded-xl border border-teal-800/20 bg-[#f1f9f8] p-4 text-left text-slate-900 sm:p-5">
      <div className="flex flex-wrap items-center gap-2 pr-8 text-xs text-teal-900">
        <span className="rounded border border-teal-700/30 px-1.5 py-0.5 font-semibold">{ad.surveyId ? '企業問卷廣告' : '品牌廣告'}</span>
        <span className="break-all">{ad.brand}</span>
      </div>
      {onDismiss && <button type="button" aria-label="關閉廣告" className="absolute right-1 top-1 grid size-11 place-items-center rounded-lg text-slate-500 hover:bg-teal-100" onClick={onDismiss}><X size={17} /></button>}
      <h3 className="mb-1 mt-3 break-words text-lg font-bold">{ad.headline}</h3>
      {ad.copy && <p className="mb-2 whitespace-pre-line break-words text-sm leading-6 text-slate-600">{ad.copy}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {preview ? <span className={cta}>{label}</span> : ad.surveyId
          ? <Link {...tracking} prefetch={false} className={cta} href={'/tasks/' + ad.surveyId}><ClipboardList size={16} />{label}</Link>
          : external && <a {...tracking} className={cta} href={external} target="_blank" rel="noopener noreferrer sponsored">{label}<ArrowUpRight size={16} /></a>}
        {external && !preview && <span className="break-all text-xs text-slate-500">{new URL(external).hostname}</span>}
      </div>
    </aside>
  );
}

export function PromotionSlot({ placement }: { placement: 'list' | 'complete' }) {
  const slot = useRef<HTMLDivElement>(null);
  const [ad, setAd] = useState<Promotion | null>(null);
  const request = useRef<Promise<Promotion | null> | null>(null);
  useEffect(() => {
    let mounted = true;
    const element = slot.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting) || !mounted) return;
      observer.disconnect();
      request.current ??= api.post<{ ad: Promotion | null }>('/promotions/serve', { placement })
        .then(res => res.data.ad).catch(() => null);
      void request.current.then(result => { if (mounted) setAd(result); });
    });
    observer.observe(element);
    return () => { mounted = false; observer.disconnect(); };
  }, [placement]);
  return <div ref={slot} className={ad ? 'my-4' : 'h-px !my-0'}>
    {ad && <PromotionCard ad={ad} onDismiss={() => setAd(null)} />}
  </div>;
}
