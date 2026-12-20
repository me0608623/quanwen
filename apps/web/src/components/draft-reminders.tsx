'use client';

import { useId, useState } from 'react';
import { AlarmClock, Bell, BellOff, ChevronDown } from 'lucide-react';
import { intervals, leadTimes, type ReminderSettings } from '@/hooks/use-draft-reminders';
import type { useUnfinished } from '@/hooks/use-unfinished';

type State = ReturnType<typeof useUnfinished>;
const duration = (minutes: number) => minutes < 60 ? minutes + ' 分鐘' : minutes / 60 + ' 小時';
const frequency = (minutes: number) => minutes ? '每 ' + duration(minutes) + '提醒一次' : '只提醒一次';
const control = 'mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base font-normal text-slate-900 focus:outline-teal-700 disabled:bg-slate-50 disabled:text-slate-500';

function Editor({ initial, reminders, guest, close }: {
  initial: ReminderSettings; reminders: State['reminders']; guest: boolean; close: (saved: boolean) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState(false);
  const { enabled, leadMinutes, repeatMinutes } = draft;
  return (
    <form className="space-y-4 border-t border-slate-200 px-4 py-4 sm:px-5" onSubmit={async e => {
      e.preventDefault();
      if (reminders.saving) return;
      setError(false);
      try { await reminders.save(draft); close(true); } catch { setError(true); }
    }}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold text-slate-900">啟用到期提醒</span>
        <button type="button" role="switch" aria-checked={enabled} aria-label="啟用到期提醒" disabled={reminders.saving}
          onClick={() => setDraft({ ...draft, enabled: !enabled })}
          className="flex min-h-11 items-center gap-2 text-sm font-medium text-slate-700">
          {enabled ? '開啟' : '關閉'}
          <span aria-hidden className={'flex h-6 w-11 items-center rounded-full p-1 ' + (enabled ? 'bg-[#126b8a]' : 'bg-slate-400')}>
            <span className={'h-4 w-4 rounded-full bg-white shadow transition-transform ' + (enabled ? 'translate-x-5' : '')} />
          </span>
        </button>
      </div>
      <fieldset disabled={!enabled || reminders.saving} className="grid gap-4 text-sm font-medium text-slate-700 sm:grid-cols-2">
        <label>提醒時間
          <select aria-label="提醒時間" value={leadMinutes} className={control} onChange={e => {
            const value = Number(e.target.value);
            setDraft({ ...draft, leadMinutes: value, repeatMinutes: repeatMinutes < value ? repeatMinutes : 0 });
          }}>
            {leadTimes.map(n => <option key={n} value={n}>提前 {duration(n)}</option>)}
          </select>
        </label>
        <label>提醒頻率
          <select aria-label="提醒頻率" className={control} value={repeatMinutes}
            onChange={e => setDraft({ ...draft, repeatMinutes: Number(e.target.value) })}>
            {intervals.filter(n => n < leadMinutes).map(n => <option key={n} value={n}>{frequency(n)}</option>)}
          </select>
        </label>
      </fieldset>
      <div className="space-y-1 text-sm leading-6 text-slate-600">
        <p>所有未完成問卷共用此設定，以草稿到期或問卷截止中較早的時間為準。</p>
        <p>{guest ? '訪客設定只保存在這個瀏覽器。開啟清單時會顯示提醒，按「知道了」後才開始計算下次間隔。'
          : '設定會同步到同一帳號。重複提醒會更新通知中心的同一則訊息。本機未同步的草稿僅在清單提醒。'}</p>
        {enabled && leadMinutes === 15 && <p>提前 15 分鐘時只提醒一次。</p>}
        {!enabled && <p>關閉後仍可查看每份問卷的剩餘時間。</p>}
      </div>
      {error && <p role="alert" className="text-sm text-rose-800">{guest
        ? '無法儲存設定，請確認瀏覽器允許本機儲存後再試。' : '無法儲存設定，請檢查連線後重試。'}</p>}
      <div className="flex justify-end gap-3">
        <button type="button" className="min-h-11 px-4 text-sm font-medium text-slate-700"
          disabled={reminders.saving} onClick={() => close(false)}>取消</button>
        <button type="submit" disabled={reminders.saving}
          className="min-h-11 rounded-xl bg-[#126b8a] px-5 text-sm font-semibold text-white hover:bg-[#09546e] disabled:opacity-60">
          {reminders.saving ? '儲存中…' : '儲存設定'}
        </button>
      </div>
    </form>
  );
}

export function DraftReminders({ state }: { state: State }) {
  const { reminders, guest, notice } = state;
  const { settings, error, refetch } = reminders;
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);
  const id = useId();
  const Icon = settings?.enabled === false ? BellOff : Bell;
  return (
    <>
      <div className="mb-4 rounded-2xl border border-slate-200 bg-white">
        <div className="flex items-center justify-between gap-2 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-start gap-3">
            <Icon className="mt-0.5 hidden text-[#126b8a] min-[360px]:block" size={18} aria-hidden />
            <div>
              <p className="text-sm font-semibold text-slate-900">到期提醒</p>
              <p className="mt-1 text-xs leading-5 text-slate-600">{!settings ? (error ? '無法取得提醒設定' : '載入設定中…')
                : settings.enabled ? '提前 ' + duration(settings.leadMinutes) + ' · ' + frequency(settings.repeatMinutes) : '已關閉'}</p>
            </div>
          </div>
          {error && !settings ? (
            <button type="button" onClick={() => void refetch()} className="min-h-11 text-sm font-medium text-[#126b8a]">重試</button>
          ) : <button type="button" aria-expanded={open} aria-controls={id} disabled={!settings || reminders.saving}
            className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-1 text-sm font-semibold text-[#116681] hover:bg-sky-50"
            onClick={() => { setOpen(!open); setSaved(false); }}>
            提醒設定 <ChevronDown aria-hidden size={16} className={open ? 'rotate-180' : ''} />
          </button>}
        </div>
        <div id={id} hidden={!open}>
          {open && settings && <Editor initial={settings} guest={guest} reminders={reminders}
            close={success => { setSaved(success); setOpen(false); }} />}
        </div>
        {saved && <p role="status" className="px-4 pb-3 text-sm text-teal-800 sm:px-5">已儲存提醒設定</p>}
      </div>
      {notice.count > 0 && <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-950">
        <div className="flex items-center gap-3">
          <AlarmClock size={18} aria-hidden className="shrink-0" />
          <p role="status" className="flex-1 leading-6">有 {notice.count} 份問卷即將到期或截止，請優先完成。</p>
          <button type="button" className="min-h-11 shrink-0 font-semibold underline underline-offset-4"
            onClick={() => { try { notice.dismiss(); setFailed(false); } catch { setFailed(true); } }}>知道了</button>
        </div>
        {failed && <p role="alert">無法記錄已讀狀態，請確認瀏覽器允許本機儲存。</p>}
      </div>}
    </>
  );
}
