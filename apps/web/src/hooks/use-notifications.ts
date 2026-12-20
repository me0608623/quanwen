'use client';

import { useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export interface AppNotification {
  id: string;
  userId: string;
  type: 'survey_approved' | 'survey_rejected' | 'new_response' | 'reward_issued' | 'system';
  title: string;
  body?: string;
  metadata?: Record<string, unknown>;
  isRead: boolean;
  createdAt: string;
}

export function useNotifications() {
  const client = useQueryClient();
  const inbox = useQuery<AppNotification[]>({
    queryKey: ['notifications'],
    queryFn: async () => {
      const { data } = await api.get('/notifications');
      return data;
    },
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 60_000,
  });
  // The navbar polls independently. Only a complete inbox can supply its count.
  useEffect(() => {
    if (!inbox.data || !inbox.isFetchedAfterMount) return;
    const key = ['notifications', 'unread-count'];
    if (inbox.data.length >= 50) {
      void client.invalidateQueries({ queryKey: key });
    } else {
      client.setQueryData(key, { count: inbox.data.filter(n => !n.isRead).length });
    }
  }, [client, inbox.data, inbox.isFetchedAfterMount, inbox.dataUpdatedAt]);
  return inbox;
}

export function useUnreadCount() {
  return useQuery<{ count: number }>({
    queryKey: ['notifications', 'unread-count'],
    queryFn: async () => {
      const { data } = await api.get('/notifications/unread-count');
      return data;
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.put(`/notifications/${id}/read`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    // Optimistic: flip isRead immediately in the list
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: ['notifications'] });
      const prev = queryClient.getQueryData<AppNotification[]>(['notifications']);
      if (prev) {
        queryClient.setQueryData<AppNotification[]>(
          ['notifications'],
          prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)),
        );
      }
      return { prev };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(['notifications'], ctx.prev);
    },
  });
}

export function useMarkAllRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await api.put('/notifications/read-all');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ['notifications'] });
      const prev = queryClient.getQueryData<AppNotification[]>(['notifications']);
      if (prev) {
        queryClient.setQueryData<AppNotification[]>(
          ['notifications'],
          prev.map((n) => ({ ...n, isRead: true })),
        );
      }
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(['notifications'], ctx.prev);
    },
  });
}
