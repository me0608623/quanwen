import { ShopCatalog } from '@/components/shop/shop-catalog';

export default async function ShopPage({ searchParams }: { searchParams: Promise<{ payment?: string }> }) {
  const { payment } = await searchParams;
  return (
    <main className="mx-auto max-w-6xl px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
      <ShopCatalog initialPayment={payment === 'points' ? 'points' : 'coins'} />
    </main>
  );
}
