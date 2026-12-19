'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { ArrowLeft, ClipboardList, Megaphone, Pause, Play } from 'lucide-react';
import { PromotionCard, type Promotion } from '@/components/promotions/promotion-card';
import { useMySurveys } from '@/hooks/use-surveys';
import { useMe } from '@/hooks/use-auth';
import { api } from '@/lib/api';

const labels = { list: '可填問卷清單', complete: '交卷完成頁', both: '兩處輪播' };
type Placement = keyof typeof labels;
type Campaign = Promotion & { active: boolean; placement: Placement; dailyLimit: number; deliveries: number };
const field = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900';
const action = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold disabled:opacity-50';

export default function PromotionsPage() {
  const { data: me } = useMe();
  const canManage = me?.role === 'surveyor' || me?.role === 'admin';
  const { data: surveys = [] } = useMySurveys();
  const open = surveys.filter(s => s.type !== 'mutual' && s.status === 'published'
    && s.completedCount < s.targetCount && (!s.expiresAt || new Date(s.expiresAt).getTime() > Date.now()));
  const cache = useQueryClient();
  const key = ['promotions', me?.id];
  const list = useQuery({ queryKey: key, enabled: canManage, queryFn: async () => (await api.get<Campaign[]>('/promotions')).data });
  const [kind, setKind] = useState<'survey' | 'brand'>('survey');
  const [brand, setBrand] = useState('');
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
        kind, brand, headline, copy, placement, dailyLimit, ...(kind === 'survey' ? { surveyId } : { url }),
      })).data,
    onSuccess: (result, existing) => {
      if (!existing) { setHeadline(''); setCopy(''); setUrl(''); setSurveyId(''); }
      setNotice(existing ? (result.active ? '已開始投放。' : '已暫停投放。') : '已建立廣告。請在投放管理中啟用。');
      return cache.invalidateQueries({ queryKey: key });
    },
    onError: () => setNotice('未能更新廣告，請確認問卷仍可填答，或檢查品牌資料與 HTTPS 網址。'),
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
      <div className="grid min-w-0 gap-5 md:grid-cols-[1.18fr_1fr]">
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
          <label className="block">企業或品牌名稱<input required maxLength={40} className={field} value={brand} onChange={e => setBrand(e.target.value)} /></label>
          {kind === 'survey' ? <>
            <label className="block">推廣問卷<select className={field} value={surveyId} onChange={e => setSurveyId(e.target.value)} required>
              <option value="">選擇已上架的標準問卷</option>
              {open.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select></label>
            <Link href="/dashboard/surveys/new" className="inline-block text-xs font-semibold text-[#126b8a]">建立新問卷 →</Link>
          </> : <label className="block">活動網址<input className={field} type="url" required pattern="https://.+" placeholder="https://example.com" maxLength={500} value={url} onChange={e => setUrl(e.target.value)} /></label>}
          <label className="block">廣告標題<input className={field} required maxLength={60} value={headline} onChange={e => setHeadline(e.target.value)} /></label>
          <label className="block">廣告說明（選填）<textarea className={field} rows={2} maxLength={160} value={copy} onChange={e => setCopy(e.target.value)} /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="min-w-0">投放位置<select className={field} value={placement} onChange={e => setPlacement(e.target.value as Placement)}>
              {Object.entries(labels).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
            </select></label>
            <label className="min-w-0">每人每日上限<select className={field} value={dailyLimit} onChange={e => setDailyLimit(Number(e.target.value))}>
              {[1,2,3].map(n => <option key={n} value={n}>{n} 次</option>)}
            </select></label>
          </div>
          <button className={action + ' w-full bg-[#126b8a] text-white'} disabled={save.isPending || !headline.trim() || !brand.trim() || (kind === 'survey' && !selected)}>建立廣告</button>
        </form>
        <div className="min-w-0 space-y-3">
          <h2 className="font-semibold">廣告預覽</h2>
          <PromotionCard preview ad={{ id: '', brand: brand || '品牌名稱', headline: headline || selected?.title || '廣告標題', copy, surveyId: kind === 'survey' ? 'preview' : null, url: null }} />
          <p className="text-sm leading-6 text-slate-600">清單在第 3 份問卷後顯示，未滿 3 份時放在清單末端。交卷完成頁在主要操作下方顯示。每個位置一次最多 1 則。</p>
          <p className="text-sm leading-6 text-slate-600">兩處共用上限，每個帳號每天合計最多收到 3 則廣告，台灣時間午夜重計。已填過或不符合資格的問卷會自動略過。</p>
        </div>
      </div>
      <section className="space-y-3">
        <h2 className="text-lg font-bold">投放管理</h2>
        {notice && <p role="status" className="rounded-lg bg-slate-100 px-4 py-3 text-sm">{notice}</p>}
        {list.isError && <p role="alert">暫時無法取得廣告。</p>}
        {list.data?.length === 0 && <p className="text-sm text-slate-500">尚未建立廣告。</p>}
        {list.data?.map(c => (
          <article key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-4">
            <div className="min-w-0 flex-1 basis-52 space-y-1">
              <p className="break-words text-xs font-semibold text-teal-800">{c.active ? '投放中' : '已暫停'} · {c.surveyId ? '問卷推廣' : '品牌廣告'} · {c.brand}</p>
              <h3 className="break-words font-semibold">{c.headline}</h3>
              <p className="text-xs leading-5 text-slate-600">{labels[c.placement]} · 每人每日 {c.dailyLimit} 次 · 累計送達 {c.deliveries} 次</p>
            </div>
            <button className={action + ' border border-[#126b8a] text-[#126b8a]'} disabled={save.isPending} onClick={() => save.mutate(c)}>
              {c.active ? <><Pause size={15} />暫停投放</> : <><Play size={15} />啟用投放</>}
            </button>
          </article>
        ))}
      </section>
    </main>
  );
}
