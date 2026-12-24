'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ANON_KEY } from '@/lib/draft-storage';
import { currentPushDevice, PushSetupError, REMINDER_TIMEOUT, type DraftSubscription } from '@/lib/draft-push';
import { SESSION_OWNER } from '@/lib/token';
import type { UnfinishedSurvey } from './use-unfinished';

export const leadTimes = [15, 30, 60, 120, 360, 720];
export const intervals = [0, 15, 30, 60, 120];
export const defaultReminder = { enabled: true, leadMinutes: 120, repeatMinutes: 0 };
export const defaultChannels = { inApp: true, email: false, push: false };
export type ReminderSettings = typeof defaultReminder & {
  channels?: typeof defaultChannels;
  device?: string | null;
  test?: { accepted: boolean | null; displayed: boolean; requestedAt: number };
  emailStatus?: 'ready' | 'unconfigured' | 'unverified' | 'optedOut';
};
type PreferenceUpdate = Pick<ReminderSettings, 'enabled' | 'leadMinutes' | 'repeatMinutes' | 'channels'> & {
  subscription?: DraftSubscription;
};
const endpoint = '/tasks/drafts/reminders';
const guestEndpoint = '/public' + endpoint;
const guestKey = 'qw_draft_reminder_v1';
const changeKey = 'qw_draft_reminder_changed';

export function nearExpiry(item: Pick<UnfinishedSurvey, 'expiresAt'>, now: number, settings: ReminderSettings) {
  return settings.enabled && item.expiresAt > now && item.expiresAt - now <= settings.leadMinutes * 60000;
}

export function guestSettings(): ReminderSettings {
  const parsed = localStorage.getItem(guestKey);
  if (!parsed) return defaultReminder;
  try {
    const p = JSON.parse(parsed);
    if (typeof p.enabled === 'boolean' && leadTimes.includes(p.leadMinutes) &&
        intervals.includes(p.repeatMinutes) && p.repeatMinutes < p.leadMinutes) {
      const channels = { inApp: p.channels?.inApp !== false, email: false, push: p.channels?.push === true };
      return { enabled: p.enabled, leadMinutes: p.leadMinutes, repeatMinutes: p.repeatMinutes, channels };
    }
  } catch { /* Recover from an old or malformed preference. */ }
  return defaultReminder;
}

async function readGuest(signal: AbortSignal): Promise<ReminderSettings> {
  const local = guestSettings();
  if (!local.channels?.push) return local;
  const token = localStorage.getItem(ANON_KEY);
  const remote = token ? (await api.get<Pick<ReminderSettings, 'device' | 'test'>>(guestEndpoint, {
    headers: { 'x-anon-token': token }, signal, timeout: REMINDER_TIMEOUT,
  })).data : undefined;
  return { ...local, ...remote, channels: { ...local.channels, push: !!remote?.device } };
}

export function useDraftReminders(guest: boolean, owner: string | null) {
  const closed = process.env.NEXT_PUBLIC_CLOSED_BETA === '1';
  const client = useQueryClient();
  const key = ['draft-reminders', guest ? 'guest' : 'member', guest ? null : owner];
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => guest ? readGuest(signal) :
      (await api.get<ReminderSettings>(endpoint, { signal, timeout: REMINDER_TIMEOUT })).data,
    staleTime: 0, gcTime: 0, retry: 1,
    enabled: !closed,
    refetchInterval: query => {
      const test = query.state.data?.test;
      if (test && !test.displayed && test.accepted !== false && Date.now() - test.requestedAt < 120000) return 5000;
      return guest ? false : 60000;
    },
  });
  const { refetch } = query;
  useEffect(() => {
    if (closed) return;
    function onStorage(event: StorageEvent) {
      if (!event.key || event.key === (guest ? guestKey : changeKey)) void refetch();
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [guest, refetch, closed]);

  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (next: PreferenceUpdate): Promise<ReminderSettings> => {
      if (closed) throw new Error('此模式不提供提醒設定');
      if (!guest) {
        if (owner !== localStorage.getItem(SESSION_OWNER)) throw new Error('帳號已切換');
        return (await api.put<ReminderSettings>(endpoint, next, { timeout: REMINDER_TIMEOUT })).data;
      }
      const { enabled, leadMinutes, repeatMinutes, channels } = next;
      const local = { enabled, leadMinutes, repeatMinutes, channels };
      let remote: Pick<ReminderSettings, 'device' | 'test'> = { device: null };
      if (channels?.push || guestSettings().channels?.push) {
        let token = localStorage.getItem(ANON_KEY);
        if (!token && channels?.push) {
          token = crypto.randomUUID();
          localStorage.setItem(ANON_KEY, token);
        }
        if (token) {
          const result = await api.put<Pick<ReminderSettings, 'device' | 'test'>>(guestEndpoint, next, {
            headers: { 'x-anon-token': token }, timeout: REMINDER_TIMEOUT,
          });
          remote = result.data;
        }
      }
      localStorage.setItem(guestKey, JSON.stringify(local));
      return { ...local, ...remote };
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
  const probe = useMutation({
    retry: false, networkMode: 'always',
    mutationFn: async () => {
      if (closed) throw new Error('此模式不提供測試推播');
      const device = await currentPushDevice();
      if (!device || device !== query.data?.device) {
        throw new PushSetupError('這部裝置尚未綁定。請在提醒設定中重新綁定後再測試。');
      }
      const token = guest && localStorage.getItem(ANON_KEY);
      if (guest ? !token : owner !== localStorage.getItem(SESSION_OWNER)) throw new Error('身分已切換');
      const { data } = await api.post<{ sent: boolean; test?: ReminderSettings['test'] }>(
        (guest ? guestEndpoint : endpoint) + '/test-push', { device },
        { headers: token ? { 'x-anon-token': token } : {}, timeout: REMINDER_TIMEOUT });
      if (!data.test) throw new PushSetupError('這部裝置剛測試過，請等 5 分鐘再試。');
      return { test: data.test, device };
    },
    onSuccess: async ({ test, device }) => {
      await client.cancelQueries({ queryKey: key });
      client.setQueryData<ReminderSettings>(key, prior => prior?.device === device ? { ...prior, test } : prior);
    },
    onError: () => { if (!closed) void refetch(); },
  });
  return { testPush: probe.mutateAsync, testing: probe.isPending, settings: query.data, error: query.isError || query.isPaused, refetch,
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
    return p.channels?.inApp !== false && nearExpiry(item, now, p) && (!last || last.until !== item.expiresAt ||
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
