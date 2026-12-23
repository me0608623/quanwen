'use client';

import s from '@/components/paper/workspace.module.css';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutList, UserCircle2 } from 'lucide-react';

const DASHBOARD_NAV = [
  { href: '/dashboard', label: '我的問卷', icon: LayoutList },
  { href: '/dashboard/profile', label: '個人資料', icon: UserCircle2 },
];

export function DashboardNav() {
  const pathname = usePathname();

  const showNav =
    pathname === '/dashboard' || pathname === '/dashboard/profile' || pathname === '/dashboard/shop';

  if (process.env.NEXT_PUBLIC_CLOSED_BETA === '1' || !showNav) return null;

  return (
    <nav
      aria-label="儀表板分頁"
      className={pathname === '/dashboard' ? s.subnav : 'mb-6 flex gap-1 border-b border-border'}
    >
      {DASHBOARD_NAV.map((item) => {
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            aria-current={pathname === item.href ? 'page' : undefined}
            href={item.href}
            className={
              pathname === '/dashboard'
                ? undefined
                : [
                    'inline-flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors',
                    pathname === item.href
                      ? 'border-primary text-primary'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  ].join(' ')
            }
          >
            {pathname !== '/dashboard' && <Icon className="h-4 w-4" />}
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

// The overview places the same tabs in its full-width page toolbar.
export function DashboardFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname === '/dashboard' || pathname === '/dashboard/external') return children;
  return (
    <div className="mx-auto max-w-5xl has-[[data-survey-workspace]]:max-w-[1480px] px-4 py-8">
      <DashboardNav />
      {children}
    </div>
  );
}
