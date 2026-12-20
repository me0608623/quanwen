'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { getToken, setToken, removeToken } from '@/lib/token';
import { useRouter } from 'next/navigation';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  role: 'surveyor' | 'respondent' | 'admin';
  status: 'active' | 'suspended' | 'pending_verify';
  emailVerified: boolean;
}

/** Returns true when the user signed up via LINE/Apple and hasn't set a real email yet */
export function isPlaceholderEmail(email: string | undefined): boolean {
  return !!email && (email.endsWith('@line.placeholder') || email.endsWith('@apple.placeholder'));
}

export interface LinkedProvider {
  provider: 'google' | 'line' | 'apple';
  providerEmail: string | null;
  providerAvatarUrl: string | null;
  linkedAt: string;
}

export function useMe() {
  return useQuery<AuthUser>({
    queryKey: ['auth', 'me'],
    queryFn: async () => {
      const { data } = await api.get<AuthUser>('/auth/me');
      return data;
    },
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
}

// 清除 React Query 快取不會停止已送出的請求。登出或換帳號後，忽略舊登入的回應。
function captureSession() {
  const original = getToken();
  return () => original !== null && getToken() === original;
}

/**
 * Phase P: refresh JWT — 在 /me 拿成功後若 token 快過期可呼叫；
 * 也可由 axios interceptor 在 401 時嘗試 refresh。
 */
export function useRefreshToken() {
  return useMutation({
    mutationFn: async () => {
      const { data } = await api.post<{ token: string; user: AuthUser }>('/auth/refresh');
      return data;
    },
    onMutate: captureSession,
    onSuccess: ({ token }, _, isCurrentSession) => {
      if (isCurrentSession?.()) setToken(token);
    },
  });
}

export function useLogin(destination?: string) {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationFn: async (dto: { email: string; password: string }) => {
      const { data } = await api.post<{ user: AuthUser; token: string }>('/auth/login', dto);
      return data;
    },
    onSuccess: ({ user, token }) => {
      setToken(token, user.id);
      queryClient.clear(); // 清除前一個用戶的快取，避免跨帳號資料污染
      queryClient.setQueryData(['auth', 'me'], user);
      // The login redirect may belong to the previous tab's administrator.
      // Avoid reusing a cached review page when a respondent signs in.
      const adminOnly = destination && /^\/admin(?:[/?#]|$)/.test(destination);
      const home = user.role === 'admin' ? '/admin' : '/dashboard';
      router.push(adminOnly && user.role !== 'admin' ? home : destination ?? home);
    },
  });
}

export function useRegister() {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationFn: async (dto: {
      email: string;
      password: string;
      displayName: string;
      role: 'surveyor' | 'respondent';
    }) => {
      const { data } = await api.post<{ user: AuthUser; token: string }>('/auth/register', dto);
      return data;
    },
    onSuccess: ({ user, token }) => {
      setToken(token, user.id);
      queryClient.clear(); // 清除前一個用戶的快取，避免跨帳號資料污染
      queryClient.setQueryData(['auth', 'me'], user);
      // profile 自動建立 + 已 onboarding 完成, 直接進 dashboard
      router.push(user.role === 'admin' ? '/admin' : '/dashboard');
    },
  });
}

export interface SecurityInfo {
  hasPassword: boolean;
  linkedProviders: LinkedProvider[];
}

export function useSecurityInfo() {
  return useQuery<SecurityInfo>({
    queryKey: ['auth', 'security'],
    queryFn: async () => {
      const { data } = await api.get<SecurityInfo>('/auth/security');
      return data;
    },
    staleTime: 60_000,
  });
}

export function useChangeEmail() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (email: string) => {
      const { data } = await api.post<{ user: AuthUser; token: string; message: string }>(
        '/auth/security/change-email',
        { email },
      );
      return data;
    },
    onMutate: captureSession,
    onSuccess: ({ user, token }, _, isCurrentSession) => {
      if (!isCurrentSession?.()) return;
      if (token) {
        setToken(token);
        queryClient.setQueryData(['auth', 'me'], user);
      }
      queryClient.invalidateQueries({ queryKey: ['auth', 'security'] });
    },
  });
}

export function useSetPassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (password: string) => {
      const { data } = await api.post<{ message: string }>('/auth/security/set-password', { password });
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['auth', 'security'] });
    },
  });
}

export function useChangePassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (dto: { currentPassword: string; newPassword: string }) => {
      const { data } = await api.post<{ message: string }>('/auth/security/change-password', dto);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['auth', 'security'] });
    },
  });
}

export function useUpdateProfile() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (dto: { displayName: string }) => {
      const { data } = await api.post('/auth/profile', dto);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
    },
  });
}

export function useLinkedProviders() {
  return useQuery<LinkedProvider[]>({
    queryKey: ['auth', 'linked-providers'],
    queryFn: async () => {
      const { data } = await api.get<LinkedProvider[]>('/auth/linked-providers');
      return data;
    },
    staleTime: 60_000,
  });
}

export function useUnbindProvider() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (provider: string) => {
      const { data } = await api.delete(`/auth/linked-providers/${provider}`);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['auth', 'linked-providers'] });
    },
  });
}

export function useSendVerificationEmail() {
  return useMutation({
    mutationFn: async () => {
      const { data } = await api.post<{ message: string }>('/auth/send-verification-email');
      return data;
    },
  });
}

export function useVerifyEmail() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (token: string) => {
      const { data } = await api.post<{ message: string }>('/auth/verify-email', { token });
      return data;
    },
    onSuccess: () => {
      // Refresh user data so emailVerified reflects the new state
      queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
    },
  });
}

export function useForgotPassword() {
  return useMutation({
    mutationFn: async (email: string) => {
      const { data } = await api.post<{ message: string }>('/auth/forgot-password', { email });
      return data;
    },
  });
}

export function useResetPassword() {
  return useMutation({
    mutationFn: async (dto: { token: string; password: string }) => {
      const { data } = await api.post<{ message: string }>('/auth/reset-password', dto);
      return data;
    },
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  const router = useRouter();

  return () => {
    removeToken();
    queryClient.clear(); // wipes all cached queries including profile, surveys, wallet
    router.push('/auth/login');
  };
}
