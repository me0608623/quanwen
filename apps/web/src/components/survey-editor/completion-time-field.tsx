import { estimateFillMinutes } from '@/lib/fill-time';

export function validMinutes(value: string) {
  return value === '' || (Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 180);
}

export function CompletionTimeField({ value, onChange, count, disabled = false }: {
  value: string; onChange: (value: string) => void; count: number; disabled?: boolean;
}) {
  const seconds = Number(value) * 20;
  const duration = [seconds >= 60 && Math.floor(seconds / 60) + ' 分', seconds % 60 > 0 && seconds % 60 + ' 秒'].filter(Boolean).join(' ');
  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
      <label htmlFor="completion-time" className="block text-sm font-medium">基本填答時間（分鐘）</label>
      <div className="flex flex-wrap items-center gap-3">
        <input id="completion-time" type="number" min={1} max={180} step={1} inputMode="numeric"
          className="w-32 rounded-md border border-input bg-background px-3 py-2 text-sm"
          placeholder="選填" value={value} disabled={disabled} aria-describedby="completion-hint"
          aria-invalid={!validMinutes(value)} onChange={e => onChange(e.target.value)} />
        {!disabled && count > 0 && <button type="button" className="text-sm text-primary underline"
          onClick={() => onChange(String(estimateFillMinutes(count)))}>套用題數估算（{estimateFillMinutes(count)} 分鐘）</button>}
        {!disabled && value && <button type="button" className="text-sm text-muted-foreground" onClick={() => onChange('')}>清除時間</button>}
      </div>
      <p id="completion-hint" aria-live="polite" className="text-xs leading-5 text-muted-foreground">
        {!validMinutes(value) ? '請輸入 1 至 180 的整數。' : value
          ? <>完整作答少於 {duration}（基本時間的三分之一）會送複核。跳題時按可見題數調整，速度本身不會導致退件。</>
          : '填入認真完成整份問卷至少需要的時間。留白時只顯示題數估算，不啟用此項複核。'}
      </p>
    </div>
  );
}
