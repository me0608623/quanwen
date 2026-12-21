'use client';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { api } from '@/lib/api';

const slots = [
  ['personal','個人化',50],['urgent','加快回收',20],['new','新上架',15],
  ['discovery','不同類別',10],['random','隨機探索',5],
] as const;
type Group = {source:string;placed:number;seen:number;clicked:number;started:number;sent:number;
  valid:number;rejected:number;fresh:number;low:number};
type Data = { groups:Group[]; hours:number|null; filled:number };
const rate = (value:number,total:number)=>total?(100*value/total).toFixed(1)+'%':'—';
const box = 'rounded-xl border border-[#ded8c9] bg-[#fffefb] p-4 sm:p-6';

export function Recommendations({id,days}:{id:string;days:number}) {
  const q = useQuery<Data>({queryKey:['picks-report',id,days],
    queryFn:async()=>(await api.get('/admin/operations/recommendations',{params:{days}})).data,
    refetchInterval:60000,retry:1});
  return <section className="space-y-4 text-sm" aria-label="推薦成效與供需平衡">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-bold">推薦成效與供需平衡</h2>
      <button type="button" onClick={()=>q.refetch()} disabled={q.isFetching}
        className="inline-flex min-h-11 items-center gap-2 rounded-lg border px-4">
        <RefreshCw size={16} aria-hidden />{q.isFetching?'讀取中':'更新成效'}</button>
    </header>
    {q.isError ? <p role="alert">暫時無法讀取推薦紀錄，請重新整理。</p> : q.data ?
      <Performance data={q.data}/> : <p role="status">彙整推薦資料中…</p>}
  </section>;
}

export function Performance({data}:{data:Data}) {
  const d = data.groups.find(g=>g.source==='total');
  if (!d) return <p>暫無推薦紀錄。</p>;
  const steps = [
    ['曝光率',d.seen,d.placed,'載入'],['點擊率',d.clicked,d.seen,'曝光'],
    ['開始作答率',d.started,d.clicked,'點擊'],['交卷完成率',d.sent,d.started,'作答'],
    ['有效填答率',d.valid,d.valid+d.rejected,'結案'],
  ] as const;
  return <>
    {!d.placed && <p className="rounded-lg bg-amber-50 p-4">這段期間尚無推薦紀錄。填答者看到「為你挑選」後，這裡會開始彙整。</p>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      {steps.map(([label,num,total,denom])=><div key={label} className={box}>
        <h3>{label}</h3><p className="my-2 text-2xl font-bold tabular-nums text-[#30482b]">{rate(num,total)}</p>
        <p className="text-xs text-stone-600">{num} / {total} 次{denom}</p>
      </div>)}
    </div>
    <div className="grid items-start gap-4 lg:grid-cols-[1.8fr_1fr]">
      <div className={box}>
        <h3 className="mb-4 text-lg font-bold">各來源曝光占比</h3>
        {slots.map(([key,name,target])=>{
          const g = data.groups.find(row=>row.source===key);
          const n = g?.seen ?? 0;
          return <div key={key} className="mb-4">
            <div className="flex flex-wrap justify-between gap-1">
              <strong>{name}</strong><span>{rate(n,d.seen)}　目標 {target}%</span>
            </div>
            <div className="relative my-2 h-2 rounded-full bg-[#eeeadd]">
              <div className="h-full rounded-full bg-[#49714c]" style={{width:(d.seen?100*n/d.seen:0)+'%'}} />
              <div className="absolute -top-1 h-4 border-l-2 border-stone-800" style={{left:target+'%'}} />
            </div>
            <p className="text-xs text-stone-600">{n} 曝光 · {g?.clicked ?? 0} 點擊 · {g?.sent ?? 0} 交卷 · {g?.valid ?? 0} 有效</p>
          </div>;
        })}
        <p className="text-xs leading-5 text-stone-600">直線為分配目標。各類問卷不足時改為個人化，實際曝光也會隨時間篩選、資格與略過而變動。</p>
      </div>
      <div className={box}>
        <h3 className="mb-3 text-lg font-bold">供給與回收速度</h3>
        <dl>
          <dt>新問卷曝光占比</dt><dd className="mb-4 text-xl font-bold">{rate(d.fresh,d.seen)}</dd>
          <dt>低曝光問卷占比</dt><dd className="mb-4 text-xl font-bold">{rate(d.low,d.seen)}</dd>
          <dt>平均收滿時間</dt><dd className="text-xl font-bold">{data.hours==null?'—':data.hours+' 小時'}</dd>
        </dl>
        <p className="mt-3 text-xs leading-5 text-stone-600">上架未滿 72 小時為新問卷，近 7 天少於 5 次曝光為低曝光，兩者可重疊。回收時間計算期間內達標的 {data.filled} 份站內一般問卷，自發布至有效交卷達標。</p>
      </div>
    </div>
    <p className="text-xs leading-6 text-stone-600">每人每份問卷每日計一次，卡片可見至少一半滿一秒或直接點擊計為曝光。點擊後 24 小時內儲存已答題目或交卷計為開始。有效率只計審核已結案的回覆，排除廣告與封閉試填。</p>
  </>;
}
