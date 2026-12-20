'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, UsersRound } from 'lucide-react';
import { api } from '@/lib/api';
import { useQuery } from '@tanstack/react-query';

export const field =
  'mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base font-normal text-slate-950';
export const action =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#126b8a] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0c526b] disabled:cursor-not-allowed disabled:opacity-50';
export const outline =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50';
export const card =
  'min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-sm leading-6 text-slate-700 shadow-sm sm:p-6';
export const day = (date: string) => new Date(date).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' });
export const inviteKey = 'qw:invitation';
export function savedInvite() {
  try {
    const [date, code] = (localStorage.getItem(inviteKey) ?? '').split('|');
    if (Number(date) > Date.now() && /^[A-F0-9]{12}$/.test(code)) return code;
  } catch {}
  return '';
}
export function InviteLink({ pendingOnly = false }: { pendingOnly?: boolean }) {
  const [waiting, setWaiting] = useState(false);
  useEffect(() => setWaiting(!!savedInvite()), []);
  if (pendingOnly && !waiting) return null;
  return (
    <Link
      href="/growth"
      className="my-3 flex min-h-12 items-center gap-2 rounded-xl bg-sky-50 px-3 py-2 text-sm font-semibold text-[#105d78] hover:bg-sky-100"
    >
      <UsersRound size={18} aria-hidden="true" />
      {waiting ? '你有好友邀請，首次填答前請先綁定' : '邀請好友賺問幣與聯絡授權管理'}
      <ArrowRight size={16} className="ml-auto shrink-0" aria-hidden="true" />
    </Link>
  );
}
export function useGrowth<T>(path: string, key: string, enabled = true) {
  return useQuery<T>({
    queryKey: ['growth', key, path],
    queryFn: async () => (await api.get<T>('/growth/' + path)).data,
    staleTime: 0,
    refetchOnMount: 'always',
    retry: 1,
    enabled,
  });
}
