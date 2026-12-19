import { describe, expect, it } from 'vitest';
import type { ShopItem } from '@/hooks/use-shop';
import { indexCatalog, searchCatalog, type Payment } from './catalog-search';

const base: ShopItem = {
  id: 'small', name: '7-ELEVEN 數位禮券 50', description: '可於超商門市使用',
  category: 'voucher_711', costCoins: 50, costPoints: 100, faceValue: 50,
  stockQty: -1, active: true, demo: false, imageUrl: null, sortOrder: 1,
};
const catalog = indexCatalog([
  base,
  { ...base, id: 'large', name: '7-ELEVEN 100 數位商品禮券', costCoins: 100, costPoints: 200, faceValue: 100 },
  { ...base, id: 'family', name: '全家禮物卡 50', category: 'voucher_familymart', stockQty: 1 },
  { ...base, id: 'coffee', name: '星巴克中杯飲料券', description: '可換購中杯拿鐵', category: 'voucher_starbucks', costCoins: 140, costPoints: 280 },
  { ...base, id: 'online', name: 'PChome 商城禮券 100', description: null, category: 'voucher_general', stockQty: 0 },
]);

const defaults = { brand: 'all', sort: 'default', onlyAffordable: false, balance: 100, payment: 'coins', query: '' } as const;
function search(query: string, payment: Payment = 'coins') {
  return searchCatalog(catalog, { ...defaults, query, payment }).map(entry => entry.item.id);
}

describe('商品搜尋', () => {
  it.each(['７－１１', '7 eleven', '7-ELｅVEN', '7 Eleven', '711', '小七', '統一超商'])('辨識 %s', query => {
    expect(search(query)).toEqual(['small', 'large']);
  });

  it('中英文品牌、商品描述、通路與複合關鍵字', () => {
    expect(search('　Family Mart  ５０　')).toEqual(['family']);
    expect(search('全家50')).toEqual(['family']);
    expect(search('超商 門市 50')).toEqual(['small', 'family']);
    expect(search('STARBUCKS 拿鐵')).toEqual(['coffee']);
    expect(search('咖啡')).toEqual(['coffee']);
    expect(search('pc home 網購')).toEqual(['online']);
    expect(search('小七 便利商店 ５００')).toEqual([]);
    expect(search(' （）　')).toHaveLength(5);
  });

  it('面額和帶單位的價格不混用，不隨付款方式改變面額搜尋結果', () => {
    expect(search('7-11 100', 'points')).toEqual(['large']);
    expect(search('小七100元')).toEqual(['large']);
    expect(search('小七 100 積分')).toEqual(['small']);
    expect(search('小七 １００ 問幣')).toEqual(['large']);
  });

  it('套用庫存與餘額，排序不改變原目錄或同價商品的順序', () => {
    expect(searchCatalog(catalog, { ...defaults, sort: 'descending', onlyAffordable: true })
      .map(entry => entry.item.id)).toEqual(['large', 'small', 'family']);
    expect(searchCatalog(catalog, { ...defaults, onlyAffordable: true, payment: 'points' })
      .map(entry => entry.item.id)).toEqual(['small', 'family']);
    expect(search('')).toEqual(['small', 'large', 'family', 'coffee', 'online']);
  });
});
