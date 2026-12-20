'use client';

import Link from 'next/link';
import { useSyncExternalStore } from 'react';
import { UnfinishedList } from '@/components/unfinished-list';
import { useUnfinished } from '@/hooks/use-unfinished';
import { getToken } from '@/lib/token';

function subscribe(update: () => void) {
  window.addEventListener('storage', update);
  return () => window.removeEventListener('storage', update);
}

function List({ guest }: { guest: boolean }) {
  const state = useUnfinished(guest);
  return (
    <main className="min-h-screen bg-[#f5f8fa] text-slate-900">
      <div className="mx-auto max-w-4xl px-4 pb-14 sm:px-8">
        <div className="flex h-16 items-center justify-between border-b border-slate-200">
          <Link className="inline-flex items-center gap-2 font-semibold" href="/">
            <span className="grid h-8 w-8 place-content-center rounded-lg bg-[#126b8a] text-xs font-bold text-white">QW</span>
            券問 QuanWen
          </Link>
          <Link href={guest ? '/' : '/tasks'} className="inline-flex min-h-11 items-center text-sm font-medium text-[#116681]">
            {guest ? '回首頁' : '可填問卷'}
          </Link>
        </div>
        <h1 className="mt-8 text-3xl font-bold tracking-tight sm:mt-12 sm:text-4xl">未完成問卷</h1>
        <p className="mb-5 mt-3 text-sm leading-6 text-slate-600 sm:text-base">
          {guest ? '訪客草稿僅顯示這個瀏覽器已填寫或接續的問卷。' : '使用同一帳號，即可在不同裝置接續填答。'}
        </p>
        <UnfinishedList state={state} />
      </div>
    </main>
  );
}

export default function UnfinishedPage() {
  const role = useSyncExternalStore(subscribe, () => getToken() ? 'member' : 'guest', () => 'loading');
  return role === 'loading' ? <p className="p-8" role="status">正在載入草稿…</p> : <List key={role} guest={role === 'guest'} />;
}
