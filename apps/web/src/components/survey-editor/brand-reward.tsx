'use client';

export const emptyBrand = { enabled: false, title: '', until: '' };
type Brand = typeof emptyBrand;
export function brandFields(brand: Brand, available: boolean) {
  if (!available || !brand.enabled) return { isBrandSurvey: false };
  return { isBrandSurvey: true, couponTitle: brand.title.trim() || undefined,
    couponExpiresAt: brand.until ? new Date(brand.until).toISOString() : undefined };
}

export function BrandReward({ value, onChange, disabled }: {
  value: Brand; onChange: (v: Brand) => void; disabled?: boolean;
}) {
  const input = 'mt-1 block w-full min-w-0 rounded-lg border bg-background p-2 text-sm';
  return <fieldset disabled={disabled} className="mx-1 my-3 min-w-0 space-y-3 rounded-xl border bg-card p-3 text-sm">
    <label className="flex min-h-10 items-center gap-2 font-medium">
      <input aria-label="加發企業優惠券" type="checkbox" checked={value.enabled} onChange={e => onChange({ ...value, enabled: e.target.checked })} />
      加發企業優惠券
    </label>
    {value.enabled && <>
      <p className="text-xs leading-5 text-muted-foreground">{process.env.NEXT_PUBLIC_CLOSED_BETA==='1' ? '請先在會員服務完成企業認證。每位通過審核的填答者取得一張專屬券，限本企業核銷一次。' : <>發布前需完成<a className="underline" href="/dashboard/promotions" target="_blank" rel="noopener">企業認證</a>。每位會員通過審核後可領一張，限本企業核銷一次。</>}</p>
      <label className="block">優惠內容與使用條件<input aria-label="優惠內容與使用條件" className={input} maxLength={200} value={value.title} placeholder="例如 飲品滿兩杯折 30 元，每人限用一次"
        onChange={e => onChange({ ...value, title: e.target.value })}/></label>
      <label className="block">用券期限（須晚於問卷截止）<input aria-label="用券期限" type="datetime-local" className={input} value={value.until}
        onChange={e => onChange({ ...value, until: e.target.value })}/></label>
    </>}
  </fieldset>;
}
