import { Coffee, Package, ShoppingBag, Store, Ticket } from 'lucide-react';
import p from '@/components/paper/workspace.module.css';
import { brands, type CatalogEntry } from './catalog-search';

const icons = {
  voucher_711: Store,
  voucher_familymart: Store,
  voucher_starbucks: Coffee,
  pchome: ShoppingBag,
  voucher_general: Ticket,
  merchandise: Package,
};

export function CatalogTicket({ entry }: { entry: CatalogEntry }) {
  const { item, brand } = entry;
  const Icon = icons[brand];
  // Split out a denomination only when the merchant names it. A drink or
  // physical item with an internal face value is not a stored-value voucher.
  const denomination = item.faceValue > 0 && item.category !== 'merchandise'
    ? new RegExp(`(?:^|\\s)${item.faceValue}(?=\\s|$|元)元?`) : null;
  const title = denomination ? item.name.replace(denomination, '').trim() : item.name;
  const hasFace = title !== item.name && title.length > 0;
  // Group denominations by stock, while keeping the printed amount as the label.
  const paper = !hasFace ? 'mutual' : item.faceValue >= 200 ? 'shop' : item.faceValue >= 100 ? 'tasks' : 'dashboard';
  return (
    <div className={p.ticket} data-paper={paper}>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-2 px-4 py-4">
        <p className="flex items-center gap-1.5 text-xs font-medium">
          {hasFace && <Icon aria-hidden="true" size={16} strokeWidth={1.8} />}{brands[brand].type}
        </p>
        <h2 aria-label={item.name} className="break-words text-base font-bold leading-snug tracking-tight">
          {hasFace ? title : item.name}
        </h2>
      </div>
      <div aria-hidden="true" className="relative flex w-[29%] min-w-20 max-w-28 shrink-0 flex-col items-center justify-center gap-1 border-l border-dashed border-paper-edge/60 px-1.5">
        <span className="absolute -left-1.5 -top-1.5 h-3 w-3 rounded-full bg-white" />
        {hasFace ? <>
          <span className="text-[11px] font-medium tracking-widest">面額</span>
          <span className={`font-bold leading-none tracking-tight tabular-nums ${item.faceValue > 999 ? 'text-xl' : 'text-[30px]'}`}>{item.faceValue}</span>
        </> : <Icon size={36} strokeWidth={1.35} />}
        <span className="absolute -bottom-1.5 -left-1.5 h-3 w-3 rounded-full bg-white" />
      </div>
    </div>
  );
}
