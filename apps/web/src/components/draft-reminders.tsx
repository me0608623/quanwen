'use client';

import { useEffect, useId, useState } from 'react';
import { AlarmClock, Bell, BellOff, ChevronDown } from 'lucide-react';
import { defaultChannels, intervals, leadTimes, type ReminderSettings } from '@/hooks/use-draft-reminders';
import { currentPushDevice, enableDraftPush, pushUnavailable, PushSetupError } from '@/lib/draft-push';
import type { useUnfinished } from '@/hooks/use-unfinished';

type State = ReturnType<typeof useUnfinished>;
const duration = (minutes: number) => minutes < 60 ? minutes + ' 分鐘' : minutes / 60 + ' 小時';
const frequency = (minutes: number) => minutes ? '每 ' + duration(minutes) + '提醒一次' : '只提醒一次';
const control = 'mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base font-normal text-slate-900 focus:outline-teal-700 disabled:bg-slate-50 disabled:text-slate-500';

const names = { inApp: '站內提醒', email: '電子郵件', push: '手機推播' };
const methods = Object.keys(names) as (keyof typeof names)[];
const emailHelp = {
  ready: '寄至帳號已驗證的信箱。',
  unverified: '請先驗證帳號信箱。',
  optedOut: '你已暫停接收電子郵件。',
  unconfigured: '預覽站尚未設定寄件服務。',
};

function Editor({ initial, reminders, guest, close }: {
  initial: ReminderSettings; reminders: State['reminders']; guest: boolean; close: (saved: boolean) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [channels, setChannels] = useState(initial.channels ?? defaultChannels);
  const [move, setMove] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const busy = settingUp || reminders.saving;
  const bind = draft.enabled && channels.push && (!initial.device || move);
  const { enabled, leadMinutes, repeatMinutes } = draft;
  const blocked = pushUnavailable();
  const email = guest ? '僅限已驗證信箱的會員。' : emailHelp[initial.emailStatus ?? 'unconfigured'];
  const descriptions = {
    inApp: guest ? '開啟未完成清單時顯示。' : '通知中心保留每份問卷的最新提醒。',
    email,
    push: blocked ?? (guest ? '使用這個瀏覽器接收推播。' : '每個帳號僅推播至一部裝置。'),
  };
  const empty = enabled && !Object.values(channels).some(Boolean);
  return (
    <form className="space-y-4 border-t border-slate-200 px-4 py-4 sm:px-5" onSubmit={async e => {
      e.preventDefault();
      if (busy || empty) return;
      setError('');
      setSettingUp(true);
      try {
        const subscription = bind ? await enableDraftPush(setProgress) : undefined;
        setProgress('');
        const selected = enabled ? channels : initial.channels ?? defaultChannels;
        await reminders.save({ enabled, leadMinutes, repeatMinutes, channels: selected,
          ...(subscription && { subscription }) });
        close(true);
      } catch (err) {
        setError(err instanceof PushSetupError ? err.message : bind
          ? '無法儲存這部裝置的推播訂閱。請確認網路與瀏覽器儲存權限後再試。' : '無法儲存設定，請確認連線及瀏覽器儲存權限後重試。');
      } finally {
        setProgress('');
        setSettingUp(false);
      }
    }}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold text-slate-900">啟用到期提醒</span>
        <button type="button" role="switch" aria-checked={enabled} aria-label="啟用到期提醒" disabled={busy}
          onClick={() => setDraft({ ...draft, enabled: !enabled })}
          className="flex min-h-11 items-center gap-2 text-sm font-medium text-slate-700">
          {enabled ? '開啟' : '關閉'}
          <span aria-hidden className={'flex h-6 w-11 items-center rounded-full p-1 ' + (enabled ? 'bg-[#126b8a]' : 'bg-slate-400')}>
            <span className={'h-4 w-4 rounded-full bg-white shadow transition-transform ' + (enabled ? 'translate-x-5' : '')} />
          </span>
        </button>
      </div>
      <fieldset disabled={!enabled || busy} className="text-sm text-slate-700 disabled:opacity-60">
        <legend className="mb-2 font-medium">通知方式（可複選）</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {methods.map(key => {
            const checked = channels[key];
            const disabled = !checked && (key === 'email' ? guest || initial.emailStatus !== 'ready' : key === 'push' && !!blocked);
            return <label key={key} className={'flex items-start gap-2.5 rounded-xl border p-3 ' +
              (checked ? 'cursor-pointer border-[#126b8a] bg-sky-50/70' : disabled ? 'bg-slate-50' : 'cursor-pointer border-slate-300')}>
              <input type="checkbox" aria-label={names[key]} checked={checked} disabled={disabled}
                className="mt-0.5 size-4 shrink-0 accent-[#126b8a]" onChange={e => {
                  setChannels({ ...channels, [key]: e.target.checked });
                  setError('');
                }} />
              <span><span className="font-semibold">{names[key]}</span>
                <span className="mt-0.5 block text-xs leading-5 text-slate-600">{descriptions[key]}</span></span>
            </label>;
          })}
        </div>
        {channels.push && initial.device && !blocked && <label className="mt-2 flex min-h-11 items-center gap-2">
          <input type="checkbox" aria-label="重新綁定到這部裝置，取代原推播訂閱" checked={move} className="size-4 accent-[#126b8a]" onChange={e => setMove(e.target.checked)} />
          重新綁定到這部裝置，取代原推播訂閱
        </label>}
        {empty && <p role="alert" className="mt-2 text-rose-800">請選擇至少一種通知方式，或關閉到期提醒。</p>}
      </fieldset>
      <fieldset disabled={!enabled || busy} className="grid gap-4 text-sm font-medium text-slate-700 sm:grid-cols-2">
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
        <p>以草稿到期或問卷截止中較早的時間為準。各通知方式依所選頻率分別提醒。</p>
        {(channels.push || channels.email) && <p>僅提醒已同步的草稿，通知不含問卷名稱與答案。
          {guest && '訪客推播僅適用於在此瀏覽器開始填答的問卷。'}
          {bind && '儲存時請允許通知。這部裝置只會接收最後綁定的帳號或訪客提醒。'}</p>}
        {enabled && leadMinutes === 15 && <p>提前 15 分鐘時只提醒一次。</p>}
        {!enabled && <p>關閉後仍可查看每份問卷的剩餘時間。</p>}
      </div>
      {busy && progress && <p role="status" className="text-sm leading-6 text-[#116681]">{progress}</p>}
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
      <div className="flex justify-end gap-3">
        <button type="button" className="min-h-11 px-4 text-sm font-medium text-slate-700"
          disabled={busy} onClick={() => close(false)}>取消</button>
        <button type="submit" disabled={busy || empty}
          className="min-h-11 rounded-xl bg-[#126b8a] px-5 text-sm font-semibold text-white hover:bg-[#09546e] disabled:opacity-60">
          {busy ? (bind && !reminders.saving ? '正在啟用推播…' : '儲存中…') : '儲存設定'}
        </button>
      </div>
    </form>
  );
}

function PushCheck({ reminders, now }: Pick<State, 'reminders' | 'now'>) {
  const [error, setError] = useState('');
  const test = reminders.settings?.test;
  const device = reminders.settings?.device;
  const [here, setHere] = useState<boolean | null>(null);
  useEffect(() => {
    let disposed = false;
    // Checking a saved binding never requests permission or takes it from another browser.
    void currentPushDevice().then(current => {
      if (!disposed) setHere(!!current && current === device);
    }).catch(() => { if (!disposed) setHere(null); });
    return () => { disposed = true; };
  }, [device]);
  const age = test ? Math.max(0, now - test.requestedAt) : Infinity;
  const waiting = age < 300000;
  const message = !test || !waiting ? '確認這部裝置能收到通知。每 5 分鐘可測試一次。'
    : test.displayed ? '裝置已回報顯示測試通知。'
    : test.accepted === false ? '推播未確認送達，請檢查通知權限或重新綁定裝置。'
    : age >= 120000 ? '尚未收到裝置回報，請檢查網路與通知設定。'
    : test.accepted ? '推播服務已受理，等候裝置回報。' : '正在等候推播服務回覆。';
  return <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-slate-200 px-4 py-3 sm:px-5">
    <div className="min-w-0 flex-1 basis-48">
      {here !== null && <p className="mb-1 text-sm font-medium leading-6 text-slate-800">
        {here ? '手機推播已綁定這部裝置' : '這個瀏覽器尚未綁定。如需改用這部裝置，請在提醒設定中重新綁定。'}
      </p>}
      <p role="status" className="text-sm leading-6 text-slate-700">{message}</p>
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    </div>
    <button type="button" disabled={waiting || reminders.testing || reminders.saving}
      className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-medium text-[#116681] disabled:text-slate-500"
      onClick={async () => {
        setError('');
        try { await reminders.testPush(); }
        catch (err) { setError(err instanceof PushSetupError ? err.message : '無法確認測試結果，請稍後重新整理。'); }
      }}>
      {reminders.testing ? '正在傳送…' : waiting ? Math.ceil((300000 - age) / 60000) + ' 分鐘後可重試' : '傳送測試推播'}
    </button>
  </div>;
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
              {settings?.enabled && <p className="text-xs leading-5 text-slate-600">
                {methods.filter(k => (settings.channels ?? defaultChannels)[k]).map(k => names[k]).join('、') || '請重新選擇通知方式'}
              </p>}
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
        {!open && settings?.enabled && settings.channels?.push && settings.device &&
          <PushCheck key={settings.device} reminders={reminders} now={state.now} />}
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
