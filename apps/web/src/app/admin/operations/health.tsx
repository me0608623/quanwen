'use client';
import { useQuery } from '@tanstack/react-query';
import { Activity, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { api } from '@/lib/api';

const names = { audit:'品質審核', reward:'問幣發放', reconcile:'自動對帳' };
type Job = { kind:keyof typeof names; ready:number; running:number; expired:number;
  manual:number; recovered:number; late:number; mismatch:number };
const checks = { checking:'正在檢查資料庫', waiting:'等待受保護的預覽站連線',
  mismatch:'前後端版本不一致', ok:'測試資料庫與前後端版本已確認', error:'資料庫啟動檢查失敗', local:'本機測試環境' };
const outcomes = { ok:'成功', failed:'失敗', limited:'限流', timeout:'逾時' };
type HealthReport = {
  savedCount?:number; submitP95?:number|null;
  p99?:number|null; slowRequests?:number; dbSamples?:number; dbP95?:number|null; slowQueries?:number;
  rssMiB?:number; heapMiB?:number;
  requests:number; errors:number; p95:number|null; attempts:number; failures:number; limited:number;
  backups:number; rescued:number; at:number; uptime:number; commit:string|null;
  events:{at:number;model:string;outcome:keyof typeof outcomes;backup:boolean}[];
  deployment:{state:keyof typeof checks;at:number|null;tries:number};
  reports?:{running:number;expired:number;replay:number}|null;
  jobs:Job[]|null; latency:number|null;
};
const timestamp = (n:number) => new Date(n).toLocaleTimeString('zh-TW',{ timeZone:'Asia/Taipei', hour12:false });
const panel = 'rounded-xl border border-[#dcdccd] bg-[#fffefb] p-4 sm:p-6';
const ms = (n:number|null) => n == null ? '—' : n+' ms';

export function Health({ id }: { id: string }) {
  const q = useQuery<HealthReport>({
    queryKey:['runtime-health',id], queryFn:async()=> (await api.get('/admin/operations/health',{timeout:12000})).data,
    refetchInterval:30000, retry:1,
  });
  return <section aria-label="系統健康中心" className="space-y-4 text-sm">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-xl font-bold"><Activity size={20} aria-hidden/>系統健康中心</h2>
      <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-lg border px-4"
        disabled={q.isFetching} onClick={()=>q.refetch()}><RefreshCw size={16} aria-hidden/>{q.isFetching?'檢查中':'立即更新'}</button>
    </header>
    {q.isError && <p role="alert" className="rounded-lg bg-amber-50 p-4">無法確認最新狀態，將在 30 秒後重試。{q.data && '下方為上次結果。'}</p>}
    {q.data ? <HealthView data={q.data}/> : q.isPending && <p role="status">正在讀取服務狀態…</p>}
  </section>;
}

export function HealthView({data:d}:{data:HealthReport}) {
  const warnings = [
    d.jobs === null && '資料庫或佇列無法讀取',
    d.jobs?.some(j=>j.late || j.expired) && '有任務逾期或等待接手',
    d.jobs?.some(j=>j.manual) && '有任務需要人工複核',
    d.jobs?.some(j=>j.mismatch) && '問幣對帳發現差異',
    d.deployment.state==='error' && '請檢查預覽資料庫',
    d.deployment.state==='mismatch' && '請核對前後端部署',
    d.reports && d.reports.expired>0 && '有 AI 報告逾時，重試前先檢查已存報告',
    d.requests>=20 && (d.p95??0)>500 && 'API P95 超過 500 毫秒，請核對資料庫與模型等待時間',
    (d.savedCount ?? 0)>=20 && (d.submitP95 ?? 0)>=500 && '交卷 P95 未低於 500 毫秒，請檢查批次負載與資料庫等待',
    !!d.slowQueries && '交卷前檢查出現慢查詢',
    d.errors>0 && '近 15 分鐘出現伺服器錯誤',
    d.failures>0 && 'AI 呼叫曾失敗，請核對備援結果',
  ].filter(Boolean);
  return <>
    <div className={panel} style={{background:warnings.length?'#fff6e4':'#ecf4eb'}}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg font-bold">{warnings.length?'需要留意':['checking','waiting'].includes(d.deployment.state)?'部署檢查中':'服務運作正常'}</h3>
        <span>更新於 {timestamp(d.at)} · 每 30 秒更新</span>
      </div>
      <p className="mt-1">{checks[d.deployment.state]} {d.commit && ' · '+d.commit} · 已運行 {Math.floor(d.uptime/60)} 分鐘</p>
      {warnings.length>0 && <p role="status" className="mt-3 border-t border-amber-200 pt-3 font-medium text-amber-950">{warnings.join('。')}。</p>}
    </div>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[
        ['資料庫往返',ms(d.latency),'即時查詢'],
        ['API 第 95 百分位',ms(d.p95),d.requests+' 筆請求'],
        ...(d.slowRequests == null ? [] : [
          ['交卷 P95',ms(d.submitP95 ?? null),(d.savedCount ?? 0)+' 筆成功交卷 · 服務端'],
          ['API P99',ms(d.p99 ?? null),d.slowRequests+' 筆超過 500 ms'],
          ['交卷前查詢 P95',ms(d.dbP95 ?? null),(d.dbSamples ?? 0)+' 筆中有 '+(d.slowQueries ?? 0)+' 筆達 500 ms'],
          ['常駐記憶體',d.rssMiB+' MiB','JS 堆積用量 '+d.heapMiB+' MiB'],
        ]),
        ['伺服器錯誤率',d.requests ? (d.errors/d.requests*100).toFixed(1)+'%' : '—',d.errors+' 筆 5xx'],
        ['AI 備援成功',d.rescued+' / '+d.backups,d.limited+' 次限流'],
      ].map(([key,value,desc])=><div className={panel} key={key}>
        <h3 className="text-stone-600">{key}</h3><p className="my-1 text-xl font-bold tabular-nums sm:text-2xl">{value}</p>{desc}
      </div>)}
    </div>
    <div className={panel}>
      <p className="mb-3 text-xs text-stone-600">近 15 分鐘單一執行個體的取樣上限為 API 2,048 筆、交卷前查詢 1,024 筆、AI 512 次。查詢時間含連線等待。</p>
      <h3 className="mb-4 text-lg font-bold">背景任務與復原</h3>
      {d.jobs ? d.jobs.map(j=><div key={j.kind} className="grid grid-cols-2 items-center gap-y-2 border-t py-3 sm:grid-cols-6">
        <strong className="col-span-2 sm:col-span-1">{names[j.kind]}</strong>
        {['等候 '+j.ready,'執行中 '+j.running,'待接手 '+j.expired,'重試完成 '+j.recovered,'人工複核 '+j.manual].map(t=><span key={t}>{t}</span>)}
      </div>) : <p>無法讀取，請稍後更新。</p>}
      <p className="mt-2 text-stone-600">重試完成統計近 24 小時。逾期工作會自動接手，人工複核的項目不會自動發獎。</p>
      <div className="mt-3 flex gap-6 font-semibold text-teal-800 underline underline-offset-4">
        <Link href="/admin/responses" className="py-3">審核紀錄</Link><Link href="/admin/reconciliation" className="py-3">前往對帳</Link>
      </div>
    </div>
    <div className={panel}>
      <h3 className="font-bold">AI 報告與重複請求</h3>
      {d.reports ? <><p className="my-2 tabular-nums">產生中 {d.reports.running}　可重用 {d.reports.replay}　逾時 {d.reports.expired}</p>
      <p className="text-xs leading-5 text-stone-600">相同資料與模型的請求共用一份報告。完成後 60 秒內可重用，逾時未儲存的報告不扣額度。</p></> : <p>尚無法查詢報告狀態。</p>}
    </div>
    <div className={panel}>
      <h3 className="font-bold">AI 模型異常與備援</h3>
      <p className="my-2">模型嘗試 {d.attempts} 次，其中失敗 {d.failures} 次。以下顯示最近五筆異常或切換。</p>
      {d.events.map((e,i)=><p key={i} className="border-t py-2">{timestamp(e.at)}　{e.model==='other'?'其他模型':e.model}　{e.backup?'備援':''}{outcomes[e.outcome]}</p>)}
      <p className="mt-2 text-xs leading-5 text-stone-600">近 15 分鐘，本次服務啟動後最多 2,048 筆 API 和 512 筆問卷模型嘗試。重啟後重新計算。</p>
    </div>
  </>;
}
