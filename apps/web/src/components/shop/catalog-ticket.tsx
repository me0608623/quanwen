import { Coffee, Package, ShoppingBag, Store, Ticket } from 'lucide-react';
import { brands, type CatalogEntry } from './catalog-search';

const themes = {
  voucher_711: {
    panel: 'bg-[#e8f5ed] text-[#11593e]', stripe: 'bg-[#167652]', trim: 'bg-[#ee8c33]', Icon: Store,
  },
  voucher_familymart: {
    panel: 'bg-[#e8f3ff] text-[#194e8d]', stripe: 'bg-[#1473bb]', trim: 'bg-[#24a66c]', Icon: Store,
  },
  voucher_starbucks: {
    panel: 'bg-[#e1f2ed] text-[#075348]', stripe: 'bg-[#11604c]', trim: 'bg-[#b5985c]', Icon: Coffee,
  },
  pchome: {
    panel: 'bg-[#fff0eb] text-[#993f2d]', stripe: 'bg-[#c54b31]', trim: 'bg-[#263954]', Icon: ShoppingBag,
  },
  voucher_general: {
    panel: 'bg-[#f0effc] text-[#57469a]', stripe: 'bg-[#6254b1]', trim: 'bg-[#b8aaf5]', Icon: Ticket,
  },
  merchandise: {
    panel: 'bg-[#fbf0da] text-[#7b4613]', stripe: 'bg-[#af6617]', trim: 'bg-[#e4b85e]', Icon: Package,
  },
};

export function CatalogTicket({ entry }: { entry: CatalogEntry }) {
  const { item, brand } = entry;
  const { Icon, panel, stripe, trim } = themes[brand];
  // Split out a denomination only when the merchant names it. A drink or
  // physical item with an internal face value is not a stored-value voucher.
  const denomination = item.faceValue > 0 && item.category !== 'merchandise'
    ? new RegExp(`(?:^|\\s)${item.faceValue}(?=\\s|$|元)元?`) : null;
  const title = denomination ? item.name.replace(denomination, '').trim() : item.name;
  const hasFace = title !== item.name && title.length > 0;
  return (
    <div className={`relative flex min-h-[106px] items-stretch overflow-hidden ${panel}`}>
      <div aria-hidden="true" className={`flex w-1.5 shrink-0 flex-col ${stripe}`}>
        <span className={`mt-auto h-[28%] ${trim}`} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-2 px-4 py-4">
        <p className="flex items-center gap-1.5 text-xs font-medium">
          {hasFace && <Icon aria-hidden="true" size={16} strokeWidth={1.8} />}{brands[brand].type}
        </p>
        <h2 aria-label={item.name} className="break-words text-base font-bold leading-snug tracking-tight">
          {hasFace ? title : item.name}
        </h2>
      </div>
      <div aria-hidden="true" className="relative flex w-[29%] min-w-20 max-w-28 shrink-0 flex-col items-center justify-center gap-1 border-l border-dashed border-slate-500/30 px-1.5">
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
