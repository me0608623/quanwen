import type { LucideIcon } from 'lucide-react';

/** Decorative icon alongside a visible label or inside a named control. */
export function InlineIcon({ icon: Icon, size = 16, className = '' }: {
  icon: LucideIcon;
  size?: number;
  className?: string;
}) {
  return <Icon aria-hidden="true" size={size} strokeWidth={1.8}
    className={`inline-block shrink-0 align-text-bottom ${className}`} />;
}
