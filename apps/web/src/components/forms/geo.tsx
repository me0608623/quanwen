'use client';

import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin } from 'lucide-react';
import { TW_REGIONS } from '@/lib/profile-options';
import { locate, nearbyPosition, rememberPosition, updateNearbyPosition } from '@/lib/nearby';
import { api } from '@/lib/api';
import type { AudienceCriteria } from '@/hooks/use-surveys';

const control = 'mt-1 min-h-11 w-full min-w-0 rounded-lg border bg-background px-2 text-sm';
const link = 'inline-flex min-h-11 items-center gap-1 text-sm font-medium text-teal-800';
function useTowns(enabled:boolean) {
  return useQuery({queryKey:['districts'], enabled, staleTime:Infinity,
    queryFn:async () => (await api.get<Record<string,string[]>>('/tasks/districts')).data });
}

export function Town({city,value,change}:{city:string; value:string; change:(s:string)=>void}) {
  const towns = useTowns(!!city);
  return <label className="block text-sm font-medium">居住行政區（選填）
    <select className={control} value={value} disabled={!city || !towns.data} onChange={e => change(e.target.value)}>
      <option value="">{towns.isError ? '無法取得，請重新整理' : city ? '不提供' : '請先選擇縣市'}</option>
      {(towns.data?.[city] ?? []).map(t => <option key={t}>{t}</option>)}
    </select>
  </label>;
}

export type Geo = Pick<AudienceCriteria,'region'|'districts'|'near'>;
export function GeoFields({ value, onChange, disabled }: {value:Geo;onChange:(v:Geo)=>void;disabled?:boolean}) {
  const {region=[],districts=[],near} = value;
  const towns = useTowns(region.length>0);
  const [note,setNote] = useState('');
  function update(cities:string[], areas:string[], shop:Geo['near']) {
    onChange({ ...(cities.length ? {region:cities} : {}), ...(areas.length ? {districts:areas} : {}), ...(shop ? {near:shop} : {}) });
  }
  return <fieldset disabled={disabled} className="min-w-0 space-y-3 border-t pt-3 text-sm">
    <label className="block font-medium">居住縣市
      <select className={control} value="" onChange={e=>{ if (e.target.value) update([...region,e.target.value],districts,near); }}>
        <option value="">{region.length ? '再加入縣市' : '全台不限'}</option>
        {TW_REGIONS.filter(c=>!region.includes(c)).map(c=><option key={c}>{c}</option>)}
      </select>
    </label>
    <div className="flex flex-wrap gap-2">{region.map(c=><button className="rounded-lg bg-teal-50 px-3 py-2 text-teal-900" key={c} type="button"
      onClick={()=>update(region.filter(r=>r!==c),districts.filter(t=>!t.startsWith(c+'/')),near)}>{c} ×</button>)}</div>
    {!!region.length && <><label className="block">行政區（可複選）
      <select className={control} value="" disabled={!towns.data} onChange={e=>{ if(e.target.value) update(region,[...districts,e.target.value],near); }}>
        <option value="">{towns.isError ? '載入失敗，請重新整理' : districts.length ? '再加入行政區' : '所選縣市全區'}</option>
        {region.map(c=><optgroup key={c} label={c}>{(towns.data?.[c] ?? []).filter(t=>!districts.includes(c+'/'+t)).map(t=>
          <option key={t} value={c+'/'+t}>{t}</option>)}</optgroup>)}
      </select></label>
      {!!districts.length && <p className="text-xs text-slate-600">僅限以下行政區，其他地區不會收到。</p>}
      <div className="flex flex-wrap gap-1">{districts.map(t=><button className="rounded-lg border p-2" type="button" key={t}
        onClick={()=>update(region,districts.filter(d=>d!==t),near)}>{t} ×</button>)}</div></>}
    <label className="flex min-h-10 items-center gap-2"><input aria-label="限定目前在店家附近" type="checkbox" checked={!!near} onChange={e=>update(region,districts,
      e.target.checked ? {address:'',lat:0,lng:0,radiusKm:3} : undefined)}/>限定目前在店家附近</label>
    {near && <div className="space-y-2 rounded-lg bg-slate-50 p-3">
      <p className="text-xs leading-5">依座標比對，填答者須同意定位並符合居住地條件。請在店內定位或輸入店家經緯度。</p>
      <label className="block">店家地址（備註）<input aria-label="店家地址（備註）" className={control} maxLength={120} value={near.address}
        onChange={e=>update(region,districts,{...near,address:e.target.value})}/></label>
      <button type="button" className={link} onClick={async()=>{
        setNote('定位中…');
        try { const {lat,lng} = await locate(); update(region,districts,{...near,lat,lng}); setNote('已帶入目前座標，請確認在店內。'); }
        catch {setNote('定位失敗，請確認定位權限或手動輸入。');}
      }}><MapPin size={16}/>使用目前位置</button>
      {note && <p role="status">{note}</p>}
      <div className="grid grid-cols-2 gap-2">{(['lat','lng'] as const).map(k=><label key={k}>{k==='lat'?'緯度':'經度'}
        <input aria-label={k==='lat'?'緯度':'經度'} type="number" step="any" required className={control} value={near[k] || ''} onChange={e=>update(region,districts,{...near,[k]:Number(e.target.value)})}/>
      </label>)}</div>
      <label className="block">店家半徑<select className={control} value={near.radiusKm} onChange={e=>update(region,districts,{...near,radiusKm:Number(e.target.value) as 1|3|5})}>
        {[1,3,5].map(r=><option key={r} value={r}>{r} 公里</option>)}
      </select></label>
    </div>}
  </fieldset>;
}

export function Nearby() {
  const qc = useQueryClient();
  const [active,setActive] = useState(()=>!!nearbyPosition());
  const [busy,setBusy] = useState(false);
  const [note,setNote] = useState('');
  useEffect(()=>{
    const timer = setInterval(()=>{if (!nearbyPosition()) setActive(false);},15000);
    return ()=>clearInterval(timer);
  },[]);
  return <div className="mt-2 flex flex-wrap items-center gap-x-4 text-xs text-slate-600">
    <button type="button" className={link} disabled={busy} onClick={async()=>{
      setBusy(true); setNote('');
      try {
        const updated = await updateNearbyPosition();
        setActive(!!nearbyPosition());
        if (updated) await qc.invalidateQueries({queryKey:['tasks']});
      }
      catch { setNote('無法定位，請確認瀏覽器的位置權限與定位精度。'); }
      finally { setBusy(false); }
    }}><MapPin size={16}/>{busy?'定位中…':active?'更新定位':'查看附近問卷'}</button>
    {active && <button className={link} type="button" onClick={()=>{ rememberPosition(); setActive(false); setNote(''); void qc.invalidateQueries({queryKey:['tasks']}); }}>關閉定位</button>}
    <span role="status">{note || '同意後 15 分鐘內用於問卷與廣告配對，不保存定位紀錄。'}</span>
  </div>;
}
