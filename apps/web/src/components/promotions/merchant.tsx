'use client';

import { useState } from 'react';
import { Camera, RefreshCw, TicketCheck } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { extractApiError } from '@/lib/extract-error';
import { formatDateTime } from '@/lib/datetime';
import { field, action } from './enterprise';

type Visits = { redeemed: number; visitors: number; fresh: number; known: number; latest: string | null };
type Sales = Visits & { issued: number; cost: number };
type Report = { total: Sales; surveys: (Sales & {id:string; title:string})[]; stores: (Visits & {store:string})[] };
const rate = (part:number, total:number) => total ? (100*part/total).toFixed(1)+'%' : '—';
const price = (row:Sales) => row.visitors ? (row.cost/row.visitors).toFixed(1)+' 點' : '—';
const base = '/promotions/merchant';
const valid = /^QW-[A-F0-9]{20}$/;

async function scan(file: File) {
  if (file.size > 16 * 1024 * 1024) throw Error();
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    canvas.width = image.width * scale;
    canvas.height = image.height * scale;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const qr = (await import('jsqr')).default(data, width, height);
    if (!qr || !valid.test(qr.data)) throw Error();
    return qr.data;
  } finally { image.close(); }
}

function Performance({ report }: {report:Report}) {
  const { total: t, surveys, stores } = report;
  return <div className="min-w-0 space-y-3">
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {Object.entries({ 發券數:t.issued, 已核銷:t.redeemed, 核銷率:rate(t.redeemed,t.issued),
        到店人數:t.visitors, 新客占比:rate(t.fresh,t.known), 每人推廣費:price(t) }).map(([label,value]) =>
        <div key={label} className="min-w-0 rounded-lg bg-teal-50 p-3 text-teal-950"><dt className="text-xs">{label}</dt>
          <dd className="break-words text-lg font-semibold tabular-nums">{value}</dd></div>)}
    </dl>
    <p className="text-xs leading-5 text-slate-600">累計核銷率按發券張數計算。到店人數按帳號去重。新客占比按店員已確認的 {t.known} 筆核銷計算，未確認者不列入。每人推廣費為相關問卷廣告支出 {t.cost} 點除以到店人數。</p>
    {!surveys.length && <p>在問卷的獎勵設定勾選「加發企業優惠券」，發布後即可追蹤。</p>}
    {surveys.length > 0 && <details open><summary className="cursor-pointer py-2 font-medium">各問卷成效</summary>
      {surveys.map(s => <div key={s.id} className="border-t py-2 leading-6">
        <p className="break-all font-medium">{s.title}</p>
        <p>發出 {s.issued} 張 · 核銷 {s.redeemed} 張（{rate(s.redeemed,s.issued)}）</p>
        <p className="text-xs text-slate-600">到店 {s.visitors} 人 · 新客 {rate(s.fresh,s.known)} · 每人推廣費 {price(s)}</p>
      </div>)}</details>}
    {stores.length > 0 && <details open><summary className="cursor-pointer py-2 font-medium">各門市核銷</summary>
      {stores.map(s => <div key={s.store} className="border-t py-2 leading-6"><p className="break-all font-medium">{s.store}</p>
        <p>核銷 {s.redeemed} 張 · 到店 {s.visitors} 人 · 新客 {rate(s.fresh,s.known)}</p>
        {s.latest && <p className="text-xs text-slate-600">最近核銷 {formatDateTime(s.latest)}</p>}</div>)}
    </details>}
  </div>;
}

export function Merchant({ id }: {id:string}) {
  const cache = useQueryClient();
  const stats = useQuery({queryKey:['merchant',id],queryFn:async () => (await api.get<Report>(base+'/report')).data});
  const [store,setStore] = useState('');
  const [visit,setVisit] = useState('unknown');
  const [code,setCode] = useState('');
  const [info,setInfo] = useState<{title:string;expiresAt:string|null}>();
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  function change(value:string) {
    setCode(value.trim().toUpperCase()); setInfo(undefined); setMessage('');
  }
  async function check(redeem:boolean, ticket=code) {
    if (busy || !valid.test(ticket)) return;
    setBusy(true); setMessage('');
    try {
      if (!redeem) setInfo((await api.post(base+'/inspect',{code:ticket})).data);
      else if (info && store.trim()) {
        await api.post(base+'/redeem',{code,store:store.trim(),visit});
        change(''); setVisit('unknown'); setMessage('已核銷「'+info.title+'」 · '+store.trim());
        void cache.invalidateQueries({queryKey:['merchant-pilot']});
        void stats.refetch();
      }
    } catch (err) {
      setInfo(undefined); setMessage(extractApiError(err, '無法確認核銷狀態，請重新查驗。'));
      void stats.refetch();
    } finally { setBusy(false); }
  }
  return <section id="merchant-checkout" className="min-w-0 scroll-mt-24 space-y-4 rounded-xl border bg-white p-4 text-sm sm:p-6">
    <div className="flex items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-base font-semibold"><TicketCheck size={20}/>優惠券核銷與成效</h2>
      <button type="button" className="flex min-h-11 items-center gap-1 text-teal-800" onClick={() => void stats.refetch()}><RefreshCw size={16}/>更新</button></div>
    <div className="grid gap-5 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        <label className="block">顧客券碼<input aria-label="顧客券碼" value={code} autoComplete="off" autoCapitalize="characters" enterKeyHint="go" onKeyDown={e=>{if(e.key==='Enter'&&!info){e.preventDefault();void check(false)}}} className={field+' font-mono'} onChange={e => change(e.target.value)} placeholder="QW- 開頭的專屬券碼"/></label>
        <label className={action+' relative w-full cursor-pointer border focus-within:ring-2'}><Camera size={17}/>拍攝或選取 QR Code
          <input aria-label="拍攝或選取 QR Code" className="sr-only" type="file" accept="image/*" capture="environment" onChange={async e => {
            const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
            setBusy(true); change('');
            try { const ticket=await scan(file); change(ticket); await check(false,ticket); } catch { setMessage('無法讀取券碼，請重拍或手動輸入。'); }
            finally { setBusy(false); }
          }}/></label>
        {code && <button type="button" className={action+' w-full border'} onClick={()=>change('')}>清除並換下一張</button>}
        {!info && <button type="button" className={action+' w-full bg-teal-800 text-white'} disabled={!valid.test(code)} onClick={() => void check(false)}>查驗券碼</button>}
        {info && <div className="space-y-3 rounded-lg border p-3">
          <p className="break-all font-semibold">{info.title}</p>{info.expiresAt && <p>有效至 {formatDateTime(info.expiresAt)}</p>}
          <label className="block">核銷門市<input aria-label="核銷門市" className={field} maxLength={60} value={store} onChange={e => setStore(e.target.value)} /></label>
          <label className="block">顧客是否首次到店<select className={field} value={visit} onChange={e => setVisit(e.target.value)}>
            <option value="unknown">未確認</option><option value="new">首次到店</option><option value="returning">曾經到店</option>
          </select></label>
          <p className="text-xs text-slate-600">核銷後即失效，請先確認優惠與門市。</p>
          <button type="button" className={action+' w-full bg-teal-800 text-white'} disabled={!store.trim()} onClick={() => void check(true)}>確認核銷</button>
        </div>}
        {message && <p role="status" className="break-all rounded-lg bg-slate-100 p-3">{message}</p>}
      </fieldset>
      <div className="min-w-0 space-y-2"><h3 className="font-medium">一般活動成效</h3><p className="text-xs text-slate-600">封閉試填的核銷另列於試營運報表。</p>
      {stats.isError ? <p role="alert">報表載入失敗，請重新更新。</p> : stats.data ? <Performance report={stats.data}/> : <p>正在整理核銷資料…</p>}</div>
    </div>
  </section>;
}
