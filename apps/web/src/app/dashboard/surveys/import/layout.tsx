import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = { title: '匯入問卷' };

export default function ImportLayout({ children }: { children: ReactNode }) {
  return children;
}
