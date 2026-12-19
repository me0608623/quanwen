import Link from 'next/link';
import { ShopCatalog } from '@/components/shop/shop-catalog';

export default async function ShopPage({ searchParams }: { searchParams: Promise<{ payment?: string }> }) {
  const { payment } = await searchParams;
  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
      <ShopCatalog initialPayment={payment === 'points' ? 'points' : 'coins'} />
      <Link href="/dashboard/shop" className="block text-center text-sm font-medium text-teal-800 underline">
        查看 AI 方案與 VIP 積分兌換
      </Link>
    </main>
  );
}
