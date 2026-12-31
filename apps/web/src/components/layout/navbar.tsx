'use client';

import p from '@/components/paper/workspace.module.css';
import { Wordmark } from '@/components/marketing/agora-marks';
import { wenCoins } from '@/lib/rewards';
import {
  Bell,
  BookOpen,
  ChevronDown,
  ClipboardList,
  FerrisWheel,
  Handshake,
  LockKeyhole,
  Menu,
  PenLine,
  Settings,
  ShoppingBag,
  UserRound,
  Wallet,
  X,
} from 'lucide-react';
import { InlineIcon } from '@/components/icons/inline-icon';
import { useState, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { useMe, useLogout, isPlaceholderEmail } from '@/hooks/use-auth';
import { useUnreadCount } from '@/hooks/use-notifications';
import { useWallet } from '@/hooks/use-wallet';
import { useMyMutualPairs } from '@/hooks/use-mutual';

function Avatar({ src, name }: { src: string | null | undefined; name: string }) {
  if (src) {
    return (
      <Image
        src={src}
        alt={name}
        width={28}
        height={28}
        className="h-7 w-7 rounded-full object-cover ring-1 ring-border"
        referrerPolicy="no-referrer"
      />
    );
  }
  const initials = name.slice(0, 2).toUpperCase();
  return (
    <div className="flex h-7 w-7 items-center justify-center rounded-full bg-paper-leaf text-xs font-semibold text-paper-forest ring-1 ring-paper-line">
      {initials}
    </div>
  );
}

// 非 admin 共用 nav（icon 全員補齊，視覺一致）
const USER_TABS = [
  { href: '/dashboard', icon: ClipboardList, label: '發問卷', matches: ['/dashboard', '/surveys'] },
  { href: '/tasks',     icon: PenLine, label: '填問卷', matches: ['/tasks', '/earnings'] },
  { href: '/mutual',    icon: Handshake, label: '互惠',   matches: ['/mutual'] },
  { href: '/spin',      icon: FerrisWheel, label: '轉盤', matches: ['/spin'] },
  { href: '/shop', icon: ShoppingBag, label: '商店', matches: ['/shop', '/dashboard/shop'] },
  { href: '/guide',     icon: BookOpen, label: '使用說明', matches: ['/guide'] },
] as const;

// admin 專屬 nav
const ADMIN_TABS = [
  { href: '/admin',              label: '總覽',     matches: ['/admin'] as string[] },
  { href: '/admin/surveys',      label: '問卷審核', matches: ['/admin/surveys'] },
  { href: '/admin/responses',    label: '可疑填答', matches: ['/admin/responses'] },
  { href: '/admin/enterprises', label: '企業認證', matches: ['/admin/enterprises'] },
  { href: '/admin/kyc',          label: 'KYC',     matches: ['/admin/kyc'] },
  { href: '/admin/withdrawals',  label: '提領審核', matches: ['/admin/withdrawals'] },
  { href: '/admin/appeals',      label: '申訴',     matches: ['/admin/appeals'] },
  { href: '/admin/mutual',       label: '互惠',     matches: ['/admin/mutual'] },
] as const;

export function Navbar() {
  const pathname = usePathname();
  const { data: me, isLoading } = useMe();
  const { data: unread } = useUnreadCount();
  const { data: wallet } = useWallet();
  const { data: mutualPairs } = useMyMutualPairs();
  const logout = useLogout();
  const mobileToggle=useRef<HTMLButtonElement>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  // Never show on auth / onboarding pages
  if (pathname.startsWith('/auth') || pathname.startsWith('/onboarding')) return null;

  // Show a thin skeleton bar while the user query is in flight
  if (isLoading) {
    return (
      <div className="sticky top-0 z-50 h-[60px] lg:h-[70px] border-b border-paper-line bg-paper-canvas backdrop-blur-sm animate-pulse" />
    );
  }

  if (!me) return null;

  const isAdmin = me.role === 'admin';
  const hasPlaceholderEmail = isPlaceholderEmail(me.email);

  // Pick the tab set + home destination based on role
  const tabs = isAdmin ? ADMIN_TABS : USER_TABS;
  const homeHref = isAdmin ? '/admin' : '/dashboard';

  const isActive = (matches: readonly string[]) =>
    matches.some((m) => pathname === m || (pathname.startsWith(m + '/') &&
      !(m === '/dashboard' && pathname.startsWith('/dashboard/shop'))));

  // 「輪到我填」的互惠配對數 — 顯示在 /mutual tab 右上角
  const mutualActionCount = (mutualPairs ?? []).filter((p) => p.nextAction === 'fill_other').length;
  const badgeFor = (href: string): number => {
    if (href === '/mutual') return mutualActionCount;
    return 0;
  };

  return (
    <>
      <nav onKeyDown={e=>{if(e.key==='Escape'&&mobileOpen){setMobileOpen(false);mobileToggle.current?.focus()}}} aria-label="主要導覽"  data-paper={pathname.slice(1)} className={isAdmin ? "sticky top-0 z-50 border-b border-border bg-background/90 backdrop-blur-sm" : p.nav}>
        <div className={isAdmin ? "mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3" : p.navBar}>
          {/* Logo */}
          {isAdmin ? <Link href={homeHref} className="shrink-0 text-base font-bold tracking-tight">
            券問 <span className="text-primary">QuanWen</span>
          </Link> : <Wordmark href={homeHref} className={p.brand} />}

          {/* Desktop primary tabs */}
          <div className={isAdmin ? "hidden lg:flex flex-1 items-center justify-center gap-1" : p.tabs}>
            {tabs.map((tab) => {
              const count = badgeFor(tab.href);
              return (
                <Link
                  key={tab.href}
                  aria-current={isActive(tab.matches) ? "page" : undefined}
                  href={tab.href}
                  className={!isAdmin ? undefined : [
                    'relative whitespace-nowrap rounded-md px-2 py-1.5 text-sm xl:px-3 transition-colors',
                    isActive(tab.matches)
                      ? 'bg-paper-leaf text-paper-forest font-semibold'
                      : 'text-paper-muted hover:text-foreground hover:bg-paper-sand',
                  ].join(' ')}
                >
                  {'icon' in tab && <tab.icon aria-hidden="true" size={16} strokeWidth={1.8} className="mr-1.5 inline-block align-text-bottom" />}{tab.label}
                  {count > 0 && (
                    <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-white">
                      {count > 9 ? '9+' : count}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>

          {/* Right cluster: wallet + notifications + avatar menu */}
          <div className="flex items-center gap-2">
            {/* Wallet pill — only for non-admin */}
            {!isAdmin && (
              <Link
                href="/wallet"
                className={p.wallet}
              >
                <Wallet aria-hidden size={19} /><span className="sr-only">錢包</span> {wallet ? wenCoins(wallet.cashBalance) : '—'}
              </Link>
            )}

            {/* 通知鈴鐺 */}
            <Link
              href="/notifications"
              aria-label={(unread?.count ?? 0) > 0 ? `通知（${unread?.count} 則未讀）` : '通知'}
              className="relative rounded-md p-3 hover:bg-paper-sand"
            >
              <InlineIcon icon={Bell} size={20} className="text-paper-muted" />
              {(unread?.count ?? 0) > 0 && (
                <span className="absolute -top-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-destructive text-[10px] font-bold text-white">
                  {unread!.count > 9 ? '9+' : unread!.count}
                </span>
              )}
            </Link>

            {/* Avatar dropdown trigger (desktop only) */}
            <div className="hidden lg:block relative">
              <button
                onClick={() => setMenuOpen((v) => !v)}
                className="flex items-center gap-1.5 rounded-full hover:bg-paper-sand px-1 py-1"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label="帳號選單"
              >
                <Avatar src={me.avatarUrl} name={me.displayName} />
                <InlineIcon icon={ChevronDown} size={14} className="text-paper-muted" />
              </button>
              {menuOpen && (
                <>
                  {/* click-away overlay */}
                  <button
                    aria-hidden
                    tabIndex={-1}
                    onClick={() => setMenuOpen(false)}
                    className="fixed inset-0 z-10 cursor-default"
                  />
                  <div className="absolute right-0 z-20 mt-2 w-52 rounded-lg border border-border bg-background shadow-lg overflow-hidden">
                    <div className="px-3 py-2 border-b border-border">
                      <p className="text-sm font-medium truncate">{me.displayName}</p>
                      <p className="text-xs text-paper-muted truncate">{me.email}</p>
                    </div>
                    <Link href="/profile" onClick={() => setMenuOpen(false)} className="block px-3 py-2 text-sm hover:bg-paper-sand"><UserRound aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 個人資料</Link>
                    <Link href="/guide" onClick={() => setMenuOpen(false)} className="block px-3 py-2 text-sm hover:bg-paper-sand"><BookOpen aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 使用說明</Link>
                    <Link href="/wallet" onClick={() => setMenuOpen(false)} className="block px-3 py-2 text-sm hover:bg-paper-sand"><Wallet aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 錢包</Link>
                    <Link href="/settings/accounts" onClick={() => setMenuOpen(false)} className="block px-3 py-2 text-sm hover:bg-paper-sand"><Settings aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 帳號設定</Link>
                    <Link href="/settings/security" onClick={() => setMenuOpen(false)} className="block px-3 py-2 text-sm hover:bg-paper-sand"><LockKeyhole aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 安全</Link>
                    <button
                      onClick={() => { setMenuOpen(false); logout(); }}
                      className="block w-full text-left px-3 py-2 text-sm text-destructive hover:bg-paper-sand border-t border-border"
                    >
                      登出
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* Mobile: hamburger */}
            <button
              ref={mobileToggle}
              onClick={() => setMobileOpen((v) => !v)}
              className="lg:hidden rounded-md p-3 hover:bg-paper-sand"
              aria-expanded={mobileOpen}
              aria-label={mobileOpen ? '關閉選單' : '開啟選單'}
            >
              {mobileOpen ? (
                <InlineIcon icon={X} size={20} />
              ) : (
                <InlineIcon icon={Menu} size={20} />
              )}
            </button>
          </div>
        </div>

        {/* Mobile drawer */}
        {mobileOpen && (
          <div className={isAdmin ? "lg:hidden border-t border-border bg-background px-4 py-3 space-y-1" : p.drawer}>
            <div className="flex items-center gap-2 pb-2 mb-1 border-b border-border">
              <Avatar src={me.avatarUrl} name={me.displayName} />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">{me.displayName}</p>
                {!isAdmin && (
                  <p className="text-xs text-paper-muted">錢包 {wallet ? wenCoins(wallet.cashBalance) : '—'}</p>
                )}
              </div>
            </div>

            {me.role==='surveyor' && <Link className="flex min-h-11 items-center px-3 text-sm font-semibold" href="/dashboard/surveys/import" onClick={()=>setMobileOpen(false)}>匯入問卷</Link>}
            {tabs.map((tab) => {
              const count = badgeFor(tab.href);
              return (
                <Link
                  key={tab.href}
                  aria-current={isActive(tab.matches) ? "page" : undefined}
                  href={tab.href}
                  onClick={() => setMobileOpen(false)}
                  className={[
                    'flex min-h-11 items-center justify-between rounded-md px-3 py-2 text-sm transition-colors',
                    isActive(tab.matches)
                      ? 'bg-paper-leaf text-paper-forest font-semibold'
                      : 'text-paper-muted hover:text-foreground hover:bg-paper-sand',
                  ].join(' ')}
                >
                  <span>{'icon' in tab && <tab.icon aria-hidden="true" size={16} strokeWidth={1.8} className="mr-1.5 inline-block align-text-bottom" />}{tab.label}</span>
                  {count > 0 && (
                    <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-white">
                      {count > 9 ? '9+' : count}
                    </span>
                  )}
                </Link>
              );
            })}

            {/* 使用說明已含在 USER_TABS 迴圈內，這裡不再重複列出 */}
            {!isAdmin && (
              <Link href="/wallet" onClick={() => setMobileOpen(false)} className="block rounded-md px-3 py-2 text-sm text-paper-muted hover:text-foreground hover:bg-paper-sand">
                <Wallet aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 錢包
              </Link>
            )}
            <Link href="/profile" onClick={() => setMobileOpen(false)} className="block rounded-md px-3 py-2 text-sm text-paper-muted hover:text-foreground hover:bg-paper-sand">
              <UserRound aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 個人資料
            </Link>
            <Link href="/settings/accounts" onClick={() => setMobileOpen(false)} className="block rounded-md px-3 py-2 text-sm text-paper-muted hover:text-foreground hover:bg-paper-sand">
              <Settings aria-hidden="true" size={16} strokeWidth={1.8} className="inline-block shrink-0 align-text-bottom" /> 帳號設定
            </Link>

            <button
              onClick={() => { setMobileOpen(false); logout(); }}
              className="w-full text-left rounded-md px-3 py-2 text-sm text-destructive hover:bg-paper-sand"
            >
              登出
            </button>
          </div>
        )}
      </nav>

      {/* Placeholder email warning banner */}
      {hasPlaceholderEmail && !isAdmin && pathname !== '/settings/security' && (
        <div className="bg-amber-50 border-b border-amber-200">
          <div className="mx-auto max-w-6xl px-4 py-2 flex items-center justify-between gap-4">
            <p className="text-xs text-amber-700">
              你尚未設定電子郵件，若遺失第三方登入將無法取回帳號。
            </p>
            <Link
              href="/settings/security"
              className="shrink-0 text-xs font-medium text-amber-700 underline hover:no-underline"
            >
              立即設定 →
            </Link>
          </div>
        </div>
      )}

      {/* Account suspended banner */}
      {me.status === 'suspended' && (
        <div className="bg-destructive/10 border-b border-destructive/20">
          <div className="mx-auto max-w-6xl px-4 py-2">
            <p className="text-xs text-destructive">
              你的帳號已被停用。如有疑問，請聯絡客服。
            </p>
          </div>
        </div>
      )}
    </>
  );
}
