import { ExternalCenter } from '@/components/external/center';
export const metadata = { title: '外部問卷獎勵與抽獎' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ExternalCenter id={(await params).id} />;
}
