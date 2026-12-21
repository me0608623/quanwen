'use client';

import { BusinessPdf } from '@/components/promotions/business-pdf';
import { Pricing } from '@/components/promotions/pricing';
import { PilotShop, usePilotShop } from '@/components/promotions/pilot-shop';
import { StagePayments } from '@/components/promotions/stage-payments';
import { MerchantLeads } from '@/components/growth/leads';
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { ArrowLeft, ClipboardList, Megaphone, RefreshCw } from 'lucide-react';
import { PromotionCard, type Promotion } from '@/components/promotions/promotion-card';
import { useMySurveys } from '@/hooks/use-surveys';
import { useMe } from '@/hooks/use-auth';
import { api } from '@/lib/api';
import { GeoFields, type Geo } from '@/components/forms/geo';
import { Merchant } from '@/components/promotions/merchant';
import { action, field, EnterprisePanel, type Account } from '@/components/promotions/enterprise';
import { CampaignReport, ChargeHistory, Overview, labels, type Campaign, type Charge, type Placement } from '@/components/promotions/performance';
import { extractApiError } from '@/lib/extract-error';

export default function PromotionsPage() {
  const { data: me } = useMe();
  const canManage = me?.role === 'surveyor' || me?.role === 'admin';
  const { data: surveys = [], dataUpdatedAt } = useMySurveys();
  const cache = useQueryClient();
  const key = ['promotions', me?.id];
  const account = useQuery({ queryKey: [...key, 'account'], enabled: canManage, queryFn: async () => (await api.get<Account>('/promotions/enterprise')).data });
  const charges = useQuery({ queryKey: [...key, 'charges'], enabled: canManage, queryFn: async () => (await api.get<Charge[]>('/promotions/charges')).data });
  const list = useQuery({ queryKey: [...key, 'list'], enabled: canManage, queryFn: async () => (await api.get<Campaign[]>('/promotions')).data });
  const [targeting,setTargeting] = useState<Geo>({});
  const [kind, setKind] = useState<'survey' | 'brand'>('survey');
  const company = account.data?.enterprise;
  const pilot = usePilotShop(company?.status === 'approved' ? company.id : undefined);
  const open = surveys.filter(s => !pilot.isLoading && s.id !== pilot.data?.pilot?.survey?.id && s.type !== 'mutual' && s.status === 'published'
    && s.completedCount < s.targetCount && (!s.expiresAt || new Date(s.expiresAt).getTime() > dataUpdatedAt));
  const [budget, setBudget] = useState('100');
  const [headline, setHeadline] = useState('');
  const [copy, setCopy] = useState('');
  const [surveyId, setSurveyId] = useState('');
  const [url, setUrl] = useState('');
  const [placement, setPlacement] = useState<Placement>('list');
  const [dailyLimit, setDailyLimit] = useState(1);
  const [notice, setNotice] = useState('');
  const selected = open.find(s => s.id === surveyId);
  const save = useMutation({
    mutationFn: async (existing?: Campaign) => existing
      ? (await api.patch<Campaign>('/promotions/' + existing.id, { active: !existing.active })).data
      : (await api.post<Campaign>('/promotions', {
        kind, budget: Number(budget), headline, copy, placement, dailyLimit, ...(kind === 'survey' ? { surveyId } : { url, targeting:Object.keys(targeting).length ? targeting : undefined }),
      })).data,
    onSuccess: (result, existing) => {
      if (!existing) { setHeadline(''); setCopy(''); setUrl(''); setSurveyId(''); }
      setNotice(existing ? (result.active ? '已開始投放。' : '已暫停投放。') : '已建立廣告。請在投放管理中啟用。');
      return cache.invalidateQueries({ queryKey: key });
    },
    onError: err => setNotice(extractApiError(err, '未能更新廣告，請確認問卷或活動網址。')),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!save.isPending) save.mutate(undefined);
  };
  if (!me) return <p>載入中…</p>;
  if (!canManage) return <p>請使用發卷帳號管理企業廣告。</p>;

  return (
    <main className="space-y-6">
      <Link className="inline-flex items-center gap-2 text-sm text-[#126b8a]" href="/dashboard"><ArrowLeft size={16} />我的問卷</Link>
      <header>
        <h1 className="text-2xl font-bold">企業廣告</h1>
        <p className="mt-1 text-sm text-slate-600">推廣已發布的問卷或品牌活動。廣告只在清單與交卷後顯示。</p>
      </header>
      {account.isPending && <p>正在載入企業資料…</p>}
      {account.isError && <p role="alert">無法載入企業資料，請稍後重新整理。</p>}
      {account.data && <EnterprisePanel account={account.data} />}
      <Pricing />
      {company?.status === 'approved' && <BusinessPdf key={'pdf-'+company.id} id={company.id} />}
      {company?.status === 'approved' && <PilotShop key={'pilot-'+company.id} id={company.id} />}
      {company?.status === 'approved' && <StagePayments id={company.id} />}
      {company?.status === 'approved' && <Merchant key={company.id} id={company.id} />}
      {company?.status === 'approved' && <MerchantLeads key={'leads-'+company.id} id={company.id}/>}
      {company?.status === 'approved' && <div className="grid min-w-0 gap-5 md:grid-cols-[1.18fr_1fr]">
        <form onSubmit={submit} className="min-w-0 space-y-4 rounded-xl border bg-white p-4 text-sm font-medium sm:p-6">
          <div className="grid grid-cols-2 gap-2">
            {(['survey', 'brand'] as const).map(k => {
              const Icon = k === 'survey' ? ClipboardList : Megaphone;
              return <button type="button" key={k} aria-pressed={kind === k} onClick={() => setKind(k)}
                className={action + ' border px-1 ' + (kind === k ? 'border-[#126b8a] bg-[#126b8a]/5 text-[#126b8a]' : 'text-slate-600')}>
                <Icon size={16} />{k === 'survey' ? '問卷推廣' : '品牌廣告'}
              </button>;
            })}
          </div>
          {kind === 'survey' ? <>
            <label className="block">推廣問卷<select className={field} value={surveyId} onChange={e => setSurveyId(e.target.value)} required>
              <option value="">選擇已上架的標準問卷</option>
              {open.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select></label>
            <Link href="/dashboard/surveys/new" className="inline-block text-xs font-semibold text-[#126b8a]">建立新問卷 →</Link>
          </> : <label className="block">活動網址<input aria-label="活動網址" className={field} type="url" required pattern="https://.+" placeholder="https://example.com" maxLength={500} value={url} onChange={e => setUrl(e.target.value)} /><span className="mt-1 block text-xs text-slate-600">請使用與認證官網相同的網域。</span></label>}
          {kind==='brand' ? <GeoFields value={targeting} onChange={setTargeting} /> :
            <p className="text-xs text-slate-600">問卷推廣沿用該問卷的地區與受眾條件。封閉試填問卷僅限專屬邀請，無法投放廣告。</p>}
          <label className="block">廣告標題<input aria-label="廣告標題" className={field} required maxLength={60} value={headline} onChange={e => setHeadline(e.target.value)} /></label>
          <label className="block">廣告說明（選填）<textarea aria-label="廣告說明（選填）" className={field} rows={2} maxLength={160} value={copy} onChange={e => setCopy(e.target.value)} /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="min-w-0">投放位置<select className={field} value={placement} onChange={e => setPlacement(e.target.value as Placement)}>
              {Object.entries(labels).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
            </select></label>
            <label className="min-w-0">每人每日上限<select className={field} value={dailyLimit} onChange={e => setDailyLimit(Number(e.target.value))}>
              {[1,2,3].map(n => <option key={n} value={n}>{n} 次</option>)}
            </select></label>
          </div>
          <label className="block">預算上限（點）<input aria-label="預算上限（點）" required type="number" min={account.data?.unitPrice ?? 1} max={1000000} step={1}
            value={budget} onChange={e => setBudget(e.target.value)} className={field} /></label>
          <p className="text-xs leading-5 text-slate-600">建立後預設暫停。確認投放後才按點擊扣點，達到預算或點數不足即停止投放。</p>
          <button className={action + ' w-full bg-[#126b8a] text-white'} disabled={save.isPending || !headline.trim() || (kind === 'survey' && !selected)}>建立廣告</button>
        </form>
        <div className="min-w-0 space-y-3">
          <h2 className="font-semibold">廣告預覽</h2>
          <PromotionCard preview ad={{ id: '', brand: company.name, headline: headline || (kind === 'survey' && selected?.title) || '廣告標題', copy, surveyId: kind === 'survey' ? 'preview' : null, url: null }} />
          <p className="text-sm leading-6 text-slate-600">清單在第 3 份問卷後顯示，未滿 3 份時放在清單末端。交卷完成頁在主要操作下方顯示。每個位置一次最多 1 則。</p>
          <p className="text-sm leading-6 text-slate-600">兩處共用上限，每個帳號每天合計最多收到 3 則廣告，台灣時間午夜重計。已填過或不符合資格的問卷會自動略過。</p>
        </div>
      </div>}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold">投放管理</h2>
          <button className={action + ' border bg-white text-[#126b8a]'} disabled={list.isFetching || account.isFetching || charges.isFetching}
            onClick={() => cache.invalidateQueries({ queryKey: key })}>
            <RefreshCw size={15} />更新成效
          </button>
        </div>
        {notice && <p role="status" className="rounded-lg bg-slate-100 px-4 py-3 text-sm">{notice}</p>}
        {list.isError && <p role="alert">暫時無法取得廣告。</p>}
        {list.data?.length === 0 && <p className="text-sm text-slate-500">尚未建立廣告。</p>}
        {!!list.data?.length && <Overview ads={list.data} />}
        {account.data && list.data?.map(ad => <CampaignReport key={ad.id} ad={ad} account={account.data!}
          busy={save.isPending} toggle={item => save.mutate(item)} />)}
      </section>
      {charges.isError && <p role="alert">暫時無法取得扣點明細。</p>}
      {charges.data && <ChargeHistory rows={charges.data} />}
    </main>
  );
}
