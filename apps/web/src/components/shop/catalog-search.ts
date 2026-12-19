import type { ShopItem } from '@/hooks/use-shop';

export type Payment = 'coins' | 'points';
export type SortOrder = 'default' | 'ascending' | 'descending';

export const brands = {
  voucher_711: { label: '7-ELEVEN', type: '便利商店', aliases: '小七 統一超商 711 超商 商品券 數位券' },
  voucher_familymart: { label: '全家', type: '便利商店', aliases: 'FamilyMart 全家便利商店 超商' },
  voucher_starbucks: { label: '星巴克', type: '咖啡飲品', aliases: 'Starbucks coffee 星巴克咖啡 飲料 咖啡' },
  pchome: { label: 'PChome', type: '線上購物', aliases: '網購 電商 購物 網路家庭' },
  voucher_general: { label: '通用禮券', type: '通用禮券', aliases: '通用' },
  merchandise: { label: '實體商品', type: '實體商品', aliases: '商品' },
} as const;
export type Brand = keyof typeof brands;

function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase()
    .replace(/7[\s‐‑–—-]*(?:eleven|11)/g, '711')
    .replace(/family\s+mart/g, 'familymart')
    .replace(/pc\s+home/g, 'pchome')
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function priceOf(item: ShopItem, payment: Payment) {
  return payment === 'coins' ? item.costCoins : item.costPoints;
}

export function available(item: ShopItem, price: number) {
  return item.active !== false && item.stockQty !== 0 && Number.isSafeInteger(price) && price > 0;
}

// Build once per catalog refresh. The preview API replaces all descriptions
// with the same disclosure, so it is displayed once and never indexed.
export function indexCatalog(items: ShopItem[]) {
  return items.map(item => {
    const name = normalize(item.name);
    const brand: Brand = item.category === 'voucher_general' && name.includes('pchome')
      ? 'pchome' : item.category;
    const { label, type, aliases } = brands[brand];
    const description = item.demo ? '' : item.description?.trim() ?? '';
    const words = normalize([name, label, type, aliases, description,
      item.category === 'merchandise' ? '' : '禮券 優惠券 電子券'].join(' '));
    const numbers = new Set(name.match(/\d+/g) ?? []);
    if (brand === 'voucher_711') numbers.add('711');
    return { item, brand, description, words, numbers };
  });
}

export type CatalogEntry = ReturnType<typeof indexCatalog>[number];

interface Filters {
  query: string;
  brand: Brand | 'all';
  payment: Payment;
  balance: number;
  onlyAffordable: boolean;
  sort: SortOrder;
}

export function searchCatalog(catalog: CatalogEntry[], filters: Filters) {
  const { payment, balance, brand, onlyAffordable, sort } = filters;
  // A bare number refers to the product (e.g. 小七 100), not its
  // current points price. A unit explicitly searches the corresponding cost.
  const terms = normalize(filters.query).match(/\d+\s*(?:問幣|積分|元)|\d+|[^\d\s]+/gu) ?? [];
  const results = catalog.filter(({ item, brand: itemBrand, words, numbers }) => {
    const price = priceOf(item, payment);
    if (brand !== 'all' && itemBrand !== brand) return false;
    if (onlyAffordable && (!available(item, price) || price > balance)) return false;
    return terms.every(term => {
      if (term.endsWith('問幣') && /^\d/.test(term)) return item.costCoins === parseInt(term, 10);
      if (term.endsWith('積分') && /^\d/.test(term)) return item.costPoints === parseInt(term, 10);
      if (/^\d/.test(term)) {
        const digits = term.replace(/\s*元$/, '');
        return numbers.has(digits) || (itemBrand === 'voucher_711' && ['7', '71'].includes(digits));
      }
      return words.includes(term);
    });
  });
  if (sort !== 'default') {
    const direction = sort === 'ascending' ? 1 : -1;
    results.sort((a, b) => direction * (priceOf(a.item, payment) - priceOf(b.item, payment)));
  }
  return results;
}
