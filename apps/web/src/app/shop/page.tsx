import { PaperPage } from '@/components/paper/workspace';
import { ShopCatalog } from '@/components/shop/shop-catalog';

export default async function ShopPage({ searchParams }: { searchParams: Promise<{ payment?: string }> }) {
  const { payment } = await searchParams;
  return (
    <PaperPage paper="shop" title="獎勵商店" description="用問幣或積分，兌換喜歡的禮券與好物。">
      <ShopCatalog initialPayment={payment === 'points' ? 'points' : 'coins'} />
    </PaperPage>
  );
}
