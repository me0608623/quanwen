import type { Metadata } from 'next';
import { DashboardFrame } from './_components/dashboard-nav';

export const metadata: Metadata = {
  title: { default: '我的問卷', template: '%s · 券問 QuanWen' },
};

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <DashboardFrame>{children}</DashboardFrame>;
}
