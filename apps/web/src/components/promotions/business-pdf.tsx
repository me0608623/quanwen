'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileDown } from 'lucide-react';
import { api } from '@/lib/api';

type Campaign = { id: string; trial: boolean; published: string; title: string };
export function BusinessPdf({ id }: { id: string }) {
  const [selected, select] = useState('');
  const [state, change] = useState<'pending' | 'error' | 'ready' | 'idle'>('idle');
  const query = useQuery<Campaign[]>({
    queryKey: ['merchant-pilot', 'business-pdf', id],
    queryFn: async () => (await api.get('/promotions/business/campaigns')).data,
    retry: 1,
  });
  const list = query.data ?? [];
  const options = list.map((c) => ({
    id: c.id,
    label:
      (c.trial ? '封閉試填' : '一般活動') +
      ' · ' +
      c.title +
      ' · ' +
      new Date(c.published).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' }) +
      ' · ' +
      c.id.slice(0, 6),
  }));
  if (list.some((c) => !c.trial)) options.unshift({ id: 'all', label: '全部一般活動（不含封閉試填）' });
  const survey = options.some((o) => o.id === selected) ? selected : options[0]?.id;
  async function download() {
    if (state === 'pending' || !survey) return;
    change('pending');
    try {
      const { data } = await api.get<Blob>('/promotions/business/report.pdf', {
        params: { survey },
        responseType: 'blob',
        timeout: 60000,
      });
      if (data.type.split(';')[0] !== 'application/pdf' || (await data.slice(0, 5).text()) !== '%PDF-')
        throw new Error('Invalid file');
      const link = document.createElement('a');
      const url = URL.createObjectURL(data);
      link.href = url;
      link.download =
        'QuanWen-' +
        (list.find((c) => c.id === survey)?.trial ? 'trial' : 'business') +
        '-' +
        survey.slice(0, 6) +
        '.pdf';
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      change('ready');
    } catch {
      change('error');
    }
  }
  return (
    <section className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-900 sm:p-5">
      <h2 className="text-base font-semibold">企業成效 PDF 報告</h2>
      <p className="leading-6 text-slate-600">
        彙整上架至今的有效回收、問幣支出、廣告點數與門市核銷成效。封閉試填只能單獨匯出。
      </p>
      {query.isError ? (
        <p role="alert">
          無法讀取活動。
          <button className="p-2 underline" onClick={() => query.refetch()}>
            重試
          </button>
        </p>
      ) : !query.data ? (
        <p role="status">讀取活動中…</p>
      ) : !survey ? (
        <p>第一份企業問卷上架後，即可下載報告。</p>
      ) : (
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
          <select
            className="min-h-11 w-full min-w-0 flex-1 truncate rounded-lg border bg-white px-3 text-base"
            value={survey}
            aria-label="報告範圍"
            disabled={state === 'pending'}
            onChange={(e) => {
              select(e.target.value);
              change('idle');
            }}
          >
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-teal-800 px-4 font-medium text-white disabled:opacity-60"
            onClick={download}
            disabled={state === 'pending'}
          >
            <FileDown size={17} />
            {state === 'pending' ? '正在製作…' : '下載成效報告'}
          </button>
        </div>
      )}
      {state === 'ready' && <p role="status">PDF 已產生，請查看瀏覽器的下載項目。</p>}
      {state === 'error' && <p role="alert">無法產生 PDF，請確認活動與企業資格後稍後重試。</p>}
    </section>
  );
}
