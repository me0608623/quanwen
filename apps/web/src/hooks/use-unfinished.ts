'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { nearExpiry, useDraftReminders, useLocalNotice } from './use-draft-reminders';
import { SESSION_OWNER } from '@/lib/token';
import { ANON_KEY, GUEST_PREFIX, OUTBOX_PREFIX } from '@/lib/draft-storage';

export type UnfinishedSurvey = {
  id: string; title: string; answered: number; total: number;
  updatedAt: number; expiresAt: number; closesFirst: boolean; unsynced: boolean;
};

const idPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

// The outbox contains answers. Only pass a summary, not the outbox object,
// and never put anonymous credentials in a URL or a query key.
export async function fetchUnfinished(guest: boolean, signal?: AbortSignal) {
  const transfers: { id: string; token: string }[] = [];
  const pending = [];
  let token: string | null = null;
  try {
    if (guest) token = localStorage.getItem(ANON_KEY);
    for (const key of Object.keys(localStorage)) {
      if (guest && key.startsWith(GUEST_PREFIX)) {
        const id = key.slice(GUEST_PREFIX.length);
        const alias = localStorage.getItem(key);
        if (idPattern.test(id) && alias?.startsWith('qw1.') && alias.length <= 256) transfers.push({ id, token: alias });
      }
      if (!key.startsWith(OUTBOX_PREFIX)) continue;
      try {
        const item = JSON.parse(localStorage.getItem(key) ?? 'null');
        if (!idPattern.test(item?.id) || !idPattern.test(item.revision) || !/^[a-f0-9]{64}$/.test(item.scope)
          || !Number.isSafeInteger(item.time) || Date.now() - item.time >= 86400000) continue;
        const progress = item.snapshot?.progress;
        if (item.snapshot && (!Number.isInteger(progress?.answered) || !Number.isInteger(progress?.total)
          || progress.total < 1 || progress.total > 100 || progress.answered < 0 || progress.answered > progress.total)) continue;
        pending.push({
          id: item.id, scope: item.scope, time: item.time, revision: item.revision,
          progress: progress ? { answered: progress.answered, total: progress.total } : null,
        });
      } catch { /* Ignore malformed local entries. */ }
    }
  } catch { /* Member cloud drafts remain available without local storage. */ }
  if (guest && !token && !transfers.length) return [];
  const { data } = await api.post<UnfinishedSurvey[]>(guest ? '/public/tasks/drafts' : '/tasks/drafts',
    { transfers: transfers.slice(-200), pending: pending.sort((a, b) => b.time - a.time).slice(0, 200) },
    { signal, timeout: 15000, headers: token ? { 'x-anon-token': token } : undefined });
  return data;
}

function subscribeOwner(update: () => void) {
  const changed = (e: StorageEvent) => { if (!e.key || e.key === SESSION_OWNER) update(); };
  window.addEventListener('storage', changed);
  return () => window.removeEventListener('storage', changed);
}

function currentOwner() {
  try { return localStorage.getItem(SESSION_OWNER); } catch { return null; }
}

export function useUnfinished(guest: boolean) {
  const owner = useSyncExternalStore(subscribeOwner, currentOwner, () => null);
  const reminders = useDraftReminders(guest, owner);
  const [now, setNow] = useState(() => Date.now());
  const query = useQuery({
    queryKey: ['unfinished', guest ? 'guest' : 'member', guest ? null : owner],
    queryFn: ({ signal }) => fetchUnfinished(guest, signal),
    staleTime: 0, gcTime: 0, refetchInterval: 60000,
  });
  const { refetch } = query;
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const refresh = () => { tick(); void refetch(); };
    let debounce: number | undefined;
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === ANON_KEY || e.key.startsWith(GUEST_PREFIX)) refresh();
      else if (e.key.startsWith(OUTBOX_PREFIX)) {
        window.clearTimeout(debounce);
        debounce = window.setTimeout(refresh, 1200);
      }
    };
    const timer = window.setInterval(tick, 15000);
    window.addEventListener('pageshow', refresh);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', tick);
    return () => {
      window.clearTimeout(debounce);
      window.clearInterval(timer);
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', tick);
    };
  }, [refetch]);
  const items = (query.data ?? []).filter(row => row.expiresAt > now);
  const prefs = reminders.settings ?? { enabled: false, leadMinutes: 0, repeatMinutes: 0 };
  const notice = useLocalNotice('qw_draft_seen:' + (guest ? 'guest' : owner),
    query.isError || query.isPaused ? [] : items.filter(item => guest || item.unsynced), now, prefs);
  return { reminders, notice, items, now, guest, refetch, loading: query.isLoading, failed: query.isError || query.isPaused, fetching: query.isFetching,
    urgent: items.filter(s => nearExpiry(s, now, prefs)).length };
}
