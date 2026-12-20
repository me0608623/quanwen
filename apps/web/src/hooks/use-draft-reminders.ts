'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { SESSION_OWNER } from '@/lib/token';
import type { UnfinishedSurvey } from './use-unfinished';

export const leadTimes = [15, 30, 60, 120, 360, 720];
export const intervals = [0, 15, 30, 60, 120];
export const defaultReminder = { enabled: true, leadMinutes: 120, repeatMinutes: 0 };
export type ReminderSettings = typeof defaultReminder;
const endpoint = '/tasks/drafts/reminders';
const guestKey = 'qw_draft_reminder_v1';
const changeKey = 'qw_draft_reminder_changed';

export function nearExpiry(item: Pick<UnfinishedSurvey, 'expiresAt'>, now: number, settings: ReminderSettings) {
  return settings.enabled && item.expiresAt > now && item.expiresAt - now <= settings.leadMinutes * 60000;
}

export function guestSettings() {
  const parsed = localStorage.getItem(guestKey);
  if (!parsed) return defaultReminder;
  try {
    const p = JSON.parse(parsed);
    if (typeof p.enabled === 'boolean' && leadTimes.includes(p.leadMinutes) &&
        intervals.includes(p.repeatMinutes) && p.repeatMinutes < p.leadMinutes) return p as ReminderSettings;
  } catch { /* Recover from an old or malformed preference. */ }
  return defaultReminder;
}

export function useDraftReminders(guest: boolean, owner: string | null) {
  const client = useQueryClient();
  const key = ['draft-reminders', guest ? 'guest' : 'member', guest ? null : owner];
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => guest ? guestSettings() :
      (await api.get<ReminderSettings>(endpoint, { signal, timeout: 12000 })).data,
    staleTime: 0, gcTime: 0, retry: 1, refetchInterval: guest ? false : 60000,
  });
  const { refetch } = query;
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (!event.key || event.key === (guest ? guestKey : changeKey)) void refetch();
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [guest, refetch]);

  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (next: ReminderSettings) => {
      if (guest) {
        localStorage.setItem(guestKey, JSON.stringify(next));
        return next;
      }
      if (owner !== localStorage.getItem(SESSION_OWNER)) throw new Error('帳號已切換');
      return (await api.put<ReminderSettings>(endpoint, next, { timeout: 15000 })).data;
    },
    onSuccess: async data => {
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, data);
      if (!guest) {
        try { localStorage.setItem(changeKey, String(Date.now())); } catch { /* The server has already persisted the change. */ }
        void client.invalidateQueries({ queryKey: ['notifications'] });
      }
    },
  });
  return { settings: query.data, error: query.isError || query.isPaused, refetch,
    save: mutation.mutateAsync, saving: mutation.isPending };
}

// An acknowledged local reminder belongs to a survey and its effective deadline.
// Keep a single visible alert until acknowledged. Reopening the page never queues
// missed reminders or reveals titles, answers or anonymous credentials in storage.
type Seen = Record<string, { until: number; at: number }>;
const seenEvent = 'qw-draft-notice-seen';
function subscribe(fn: () => void) {
  window.addEventListener('storage', fn);
  window.addEventListener(seenEvent, fn);
  return () => {
    window.removeEventListener('storage', fn);
    window.removeEventListener(seenEvent, fn);
  };
}

function parseSeen(raw: string | null): Seen {
  if (raw) {
    try {
      const entries = JSON.parse(raw);
      if (entries && typeof entries === 'object' && !Array.isArray(entries)) return entries;
    } catch { /* Invalid acknowledgement history. */ }
  }
  return {};
}

export function useLocalNotice(key: string, items: UnfinishedSurvey[], now: number, p: ReminderSettings) {
  const read = () => {
    try { return localStorage.getItem(key); } catch { return null; }
  };
  const seen = parseSeen(useSyncExternalStore(subscribe, read, () => null));
  const due = items.filter(item => {
    const last = seen[item.id];
    return nearExpiry(item, now, p) && (!last || last.until !== item.expiresAt ||
      (p.repeatMinutes > 0 && now - last.at >= p.repeatMinutes * 60000));
  });
  function dismiss() {
    const current = parseSeen(read());
    const at = Date.now();
    for (const id of Object.keys(current)) {
      if (!(current[id]?.until > at)) delete current[id];
    }
    for (const item of due) current[item.id] = { until: item.expiresAt, at };
    localStorage.setItem(key, JSON.stringify(current));
    window.dispatchEvent(new Event(seenEvent));
  }
  return { count: due.length, dismiss };
}
