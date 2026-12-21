'use client';
import { useEffect, useSyncExternalStore } from 'react';
import { ensurePreview, getReadiness, previewClient, watchReadiness } from '@/lib/preview-ready';
import { useQueryClient } from '@tanstack/react-query';

export function PreviewHealth() {
  const state = useSyncExternalStore(watchReadiness, getReadiness, () => 'idle');
  const client = useQueryClient();
  useEffect(() => {
    if (!previewClient()) return;
    const wake = () => {
      if (document.visibilityState === 'visible') void ensurePreview();
    };
    wake();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    };
  }, []);
  if (!['waking','different','unavailable'].includes(state)) return null;
  async function retry() {
    if (await ensurePreview(true)) {
      await client.refetchQueries({ type: 'active', predicate: query => query.state.status === 'error' });
    }
  }
  return <div role="status" className="flex flex-wrap items-center justify-center gap-x-3 bg-[#f4ecda] px-4 py-2 text-sm text-[#493d29]">
    {state === 'waking' ? '正在喚醒預覽服務，連線後會自動載入。'
      : state === 'different' ? '預覽前後端版本不同，部分新功能可能尚未更新。' : '預覽服務暫時無法連線，請保留此分頁。'}
    {state !== 'waking' && <button type="button" className="min-h-11 font-bold underline" onClick={retry}>重新檢查</button>}
  </div>;
}
