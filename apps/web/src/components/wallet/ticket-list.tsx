'use client';

import Image from 'next/image';
import { Check, Copy, Eye, EyeOff, Ticket } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatDateTime } from '@/lib/datetime';
import { extractApiError } from '@/lib/extract-error';

export type TicketRecord = {
  id: string;
  issuer: string;
  title: string;
  code: string | null;
  status: 'active' | 'used' | 'expired' | 'cancelled';
  expiresAt: string | null;
  detail: string;
};

const titles = { active: '可使用', used: '已使用', expired: '已過期', cancelled: '已取消' };
const week = 7 * 86400000;

export function ticketState(ticket: Pick<TicketRecord, 'status' | 'expiresAt'>, now: number) {
  if (ticket.status !== 'active' || !ticket.expiresAt) return ticket.status;
  return Date.parse(ticket.expiresAt) > now ? 'active' : 'expired';
}

export function useTicketClock(tickets: Pick<TicketRecord, 'expiresAt' | 'status'>[]) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const next = Math.min(...tickets.filter(t => t.status === 'active' && t.expiresAt)
      .map(t => Date.parse(t.expiresAt!)).filter(t => t > now));
    if (!Number.isFinite(next)) return;
    const update = () => setNow(Date.now());
    const timer = setTimeout(update, Math.min(60000, Math.max(0, next - Date.now())));
    document.addEventListener('visibilitychange', update);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', update); };
  }, [now, tickets]);
  return now;
}

function CouponQR({ code }: { code: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let live = true;
    void import('qrcode').then(q => q.toDataURL(code, { width: 224, margin: 4 }))
      .then(data => { if (live) setUrl(data); }).catch(() => {});
    return () => { live = false; };
  }, [code]);
  return url ? <Image unoptimized className="mx-auto max-w-full" src={url} alt="出示此 QR Code 供店員核銷" width={224} height={224}/> : null;
}

function TicketCard({ ticket, now, markUsed }: {
  ticket: TicketRecord;
  now: number;
  markUsed: (id: string) => Promise<unknown>;
}) {
  const merchant = /^QW-[A-F0-9]{20}$/.test(ticket.code ?? '');
  const [shown, setShown] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const state = ticketState(ticket, now);
  const active = state === 'active';
  const soon = active && ticket.expiresAt && Date.parse(ticket.expiresAt) - now <= week;
  const copy = async () => {
    if (!ticket.code || ticketState(ticket, Date.now()) !== 'active') return;
    try {
      await navigator.clipboard.writeText(ticket.code);
      setMessage('已複製券碼');
    } catch {
      setMessage('請長按或選取券碼，手動複製。');
    }
  };

  const confirm = async () => {
    if (pending || ticketState(ticket, Date.now()) !== 'active') return;
    setPending(true);
    try {
      await markUsed(ticket.id);
      setShown(false);
      setMessage('');
    } catch (err) {
      setMessage(extractApiError(err, '無法標記，請稍後重試。'));
    } finally {
      setPending(false);
      setConfirming(false);
    }
  };

  return (
    <article className={`overflow-hidden rounded-2xl border bg-white ${active ? 'border-teal-800/20' : 'border-slate-200 text-slate-500'}`}>
      <div className={`flex items-start justify-between gap-2 p-4 ${active ? 'bg-teal-50/70' : 'bg-slate-50'}`}>
        <div className="min-w-0 break-words">
          <p className="flex items-center gap-2 text-xs font-medium"><Ticket size={16} aria-hidden="true" />{ticket.issuer}</p>
          <h3 className="mt-2 text-lg font-bold leading-snug">{ticket.title}</h3>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${soon ? 'bg-orange-100 text-orange-800' : active ? 'bg-teal-800 text-white' : 'bg-slate-200'}`}>
          {soon ? '即將到期' : titles[state]}
        </span>
      </div>
      <div className="space-y-2 border-t border-dashed px-4 py-3">
        <p className="text-xs leading-5 text-slate-600">{ticket.detail}</p>
        <p className={`text-sm ${soon ? 'font-semibold text-orange-800' : 'text-slate-700'}`}>
          {ticket.expiresAt ? `有效至 ${formatDateTime(ticket.expiresAt)}（台北時間）` : '未設定到期日'}
        </p>
        {active && ticket.code && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-1">
            <code className="min-w-0 flex-1 select-all break-all text-sm tracking-wider">{shown ? ticket.code : '•••• ••••'}</code>
            <button type="button" aria-expanded={shown} className="flex min-h-11 items-center gap-1 text-sm font-medium text-teal-800" onClick={() => { setShown(!shown); setMessage(''); }}>
              {shown ? <EyeOff size={16} /> : <Eye size={16} />}{shown ? '隱藏' : '顯示券碼'}
            </button>
            {shown && <button type="button" onClick={copy} className="flex min-h-11 items-center gap-1 text-sm font-medium text-teal-800"><Copy size={16} />複製</button>}
          </div>
        )}
        {active && !ticket.code && <p className="text-xs text-slate-600">未提供券碼，請依活動說明使用或聯絡客服。</p>}
        {active && message && <p role="status" className="text-sm text-teal-800">{message}</p>}
        {active && merchant && <div className="text-center text-xs text-slate-600">
          {shown && ticket.code && <CouponQR key={ticket.code} code={ticket.code} />}
          請於結帳時出示券碼，限店員核銷一次。請勿分享截圖。
        </div>}
        {active && !merchant && (confirming ? (
          <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
            <p>請先確認已在商家使用。標記後無法復原或再次查看券碼。</p>
            <div className="mt-2 flex justify-end gap-2">
              <button type="button" disabled={pending} className="min-h-11 px-3" onClick={() => setConfirming(false)}>取消</button>
              <button type="button" disabled={pending} className="min-h-11 rounded-lg bg-teal-800 px-3 text-white" onClick={confirm}>{pending ? '處理中…' : '確認已使用'}</button>
            </div>
          </div>
        ) : (
          <button type="button" className="ml-auto flex min-h-11 items-center gap-1 text-sm text-slate-600" onClick={() => setConfirming(true)}><Check size={15} />標記已使用</button>
        ))}
      </div>
    </article>
  );
}

export function TicketList({ tickets, markUsed, now }: {
  tickets: TicketRecord[];
  markUsed: (id: string) => Promise<unknown>;
  now: number;
}) {
  const [filter, setFilter] = useState<'active' | 'used' | 'inactive'>('active');
  const active = tickets.filter(t => ticketState(t, now) === 'active')
    .sort((a, b) => (a.expiresAt ? Date.parse(a.expiresAt) : Infinity) - (b.expiresAt ? Date.parse(b.expiresAt) : Infinity));
  const used = tickets.filter(t => t.status === 'used');
  const inactive = tickets.filter(t => ['expired', 'cancelled'].includes(ticketState(t, now)));
  const groups = { active, used, inactive };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="依使用狀態篩選">
        {(['active', 'used', 'inactive'] as const).map(key => (
          <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
            className={`min-h-10 rounded-lg px-3 text-sm font-semibold ${filter === key ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}>
            {key === 'inactive' ? '已失效' : titles[key]} {groups[key].length}
          </button>
        ))}
      </div>
      {groups[filter].length === 0 && <p className="rounded-xl border border-dashed p-8 text-center text-sm text-slate-500">此分類目前沒有票券</p>}
      {groups[filter].map(ticket => <TicketCard key={ticket.id} ticket={ticket} now={now} markUsed={markUsed} />)}
    </div>
  );
}
