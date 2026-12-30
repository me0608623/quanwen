'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Clock3, RefreshCw, Ticket } from 'lucide-react';
import type { AvailableSurvey } from '@/hooks/use-responses';
import type { UnfinishedSurvey } from '@/hooks/use-unfinished';
import { api } from '@/lib/api';
import { estimateFillMinutes } from '@/lib/fill-time';
import { timeFit } from '@/lib/time-fit';
import { requestResume } from '@/lib/draft-storage';
import { timeLeft } from '@/components/unfinished-list';
import { wenCoins } from '@/lib/rewards';
import { usePickEvents } from './use-pick-events';
import styles from './task-picks.module.css';

// History, background refetches and prerenders are not task-list visits.
export function useTaskVisit(member?: string) {
  useEffect(() => {
    if (!member) return;
    let day = '';
    const visible = () => {
      if (document.visibilityState !== 'visible') return;
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
      if (today === day) return;
      day = today;
      void api.post('/tasks/visit', {}, { timeout: 5000, validateStatus: () => true })
        .catch(() => { day = ''; });
    };
    visible();
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, [member]);
}

// Only load shared UI code. Fetching a particular survey here could record an
// unintentional view or start the respondent's timer before opening the form.
export function useWarmForm(enabled: boolean) {
  useEffect(() => {
    if (!enabled || typeof window.requestIdleCallback !== 'function') return;
    const network = (navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }).connection;
    if (network?.saveData || (network?.effectiveType && network.effectiveType !== '4g')) return;
    const job = window.requestIdleCallback(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void import('@/components/survey-editor/SurveyRendererSurveyJS').catch(() => undefined);
      }
    });
    return () => window.cancelIdleCallback(job);
  }, [enabled]);
}

const budgets = [0, 3, 5, 10];
function duration(task: AvailableSurvey) {
  return task.estimatedMinutes || (task.questionCount ? estimateFillMinutes(task.questionCount) : null);
}

// Preserve the server's audience checks and interest/region/category order.
// Do not infer new interests from answer values or treat a draw as guaranteed.
export function shortlist(tasks: AvailableSurvey[], drafts: UnfinishedSurvey[], limit: number, now: number) {
  const pending = new Set(drafts.map(d => d.id));
  const eligible = tasks.filter(t =>
    !pending.has(t.id) && !t.externalUrl && !(t.isBrandSurvey && t.couponTitle) &&
    t.completedCount < t.targetCount && (!t.expiresAt || Date.parse(t.expiresAt) > now));
  return limit ? timeFit(eligible, duration, limit).fits : eligible;
}

export function ResumeTask({ item, now, count, view }: {
  item: UnfinishedSurvey; now: number; count: number; view: () => void;
}) {
  return <div className={styles.resume}>
    <div className="min-w-0 flex-1">
      <button type="button" onClick={view} className="py-1 text-sm underline underline-offset-4">
        未完成問卷（{count}）
      </button>
      <p className="truncate font-bold">{item.title}</p>
      <p className="text-sm">已答 {item.answered} / {item.total} 題 · {timeLeft(item.expiresAt-now)}後{item.closesFirst ? '截止' : '到期'}
        {item.unsynced && ' · 本機尚未同步'}</p>
    </div>
    <Link href={'/tasks/'+item.id} prefetch={false} className={styles.go}
      onClick={e => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) requestResume(item.id, false); }}>
      繼續填答 <ArrowRight size={16} aria-hidden />
    </Link>
  </div>;
}

type Skip = { id: string; until: number };
const skipPeriod = 24 * 60 * 60 * 1000;

function readSkips(key: string, now: number): Skip[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.slice(-100).filter(item => typeof item?.id === 'string' &&
      Number.isFinite(item.until) && item.until > now && item.until <= now + skipPeriod + 60000);
  } catch { return []; }
}

type Props = { filteredByPage?: boolean; member: string; tasks: AvailableSurvey[]; drafts: UnfinishedSurvey[]; now: number };

export function TaskPicks({ member, tasks, drafts, now, filteredByPage = false }: Props) {
  const key = 'qw:task-minutes:' + member;
  const [storedLimit, setLimit] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key));
      return budgets.includes(saved) ? saved : 0;
    } catch { return 0; }
  });
  const limit = filteredByPage ? 0 : storedLimit;
  const [selected, setSelected] = useState('');
  const skipKey = 'qw:task-skips:' + member;
  const [skipped, setSkipped] = useState(() => readSkips(skipKey, now));
  const active = skipped.filter(item => item.until > now);
  const hidden = new Set(active.map(item => item.id));
  const candidates = shortlist(tasks, drafts, limit, now);
  const picks = candidates.filter(item => !hidden.has(item.id))
    .sort((a,b)=>(a.recommendation?.pick?.order ?? Infinity)-(b.recommendation?.pick?.order ?? Infinity));
  const saveSkips = (items: Skip[]) => {
    setSelected('');
    setSkipped(items);
    try { localStorage.setItem(skipKey, JSON.stringify(items)); } catch { /* Session only */ }
  };
  const index = Math.max(0, picks.findIndex(s => s.id === selected));
  const task = picks[index];
  const slot = task?.recommendation?.pick;
  const { card, click } = usePickEvents(task?.id,slot?.ticket);
  const reason = slot && {
    personal:'', urgent:'即將截止或仍需更多回覆', new:'近三天新上架',
    discovery:'探索不同類別', random:'隨機探索',
  }[slot.source];
  const minutes = task && duration(task);
  const reasons = task?.recommendation?.reasons.slice(0, 2) ?? [];
  if (limit && task) reasons.unshift('符合你選的填答時間');
  if (reason) reasons.unshift(reason);
  if (!limit && !task && !active.length) return null;
  const change = (value: number) => {
    setSelected('');
    setLimit(value);
    try { localStorage.setItem(key, String(value)); } catch { /* Session only */ }
  };
  const shortest = limit && !task ? timeFit(shortlist(tasks, drafts, 0, now).filter(item => !hidden.has(item.id)), duration, limit).next ?? 0 : 0;
  const nextBudget = shortest ? budgets.find(value => value >= shortest) ?? 0 : 0;
  return <section className={styles.picks} aria-label="個人化推薦">
    <div className={styles.heading}>
      <h2>今日推薦</h2>
      {!filteredByPage && <label><Clock3 size={18} aria-hidden/>
        <select aria-label="推薦填答時間" value={limit} onChange={e => change(Number(e.target.value))}>
          {budgets.map(value => <option key={value} value={value}>{value ? value+' 分鐘內' : '不限時間'}</option>)}
        </select>
      </label>}
    </div>
    {task ? <div ref={card} className={styles.pick}>
      <div aria-live="polite" aria-atomic="true" className="min-w-0">
        <h3>{task.title}</h3>
        <div className={styles.meta}>
          {minutes && <span><Clock3 size={17} aria-hidden/>約 {minutes} 分鐘</span>}
          <span className={styles.reward}><Ticket size={17} aria-hidden/>
            {task.rewardMode === 'lottery' ? '抽獎機會' : task.rewardPoints > 0 ? wenCoins(task.rewardPoints) : '無問幣獎勵'}
          </span>
        </div>
        <p>{reasons.length ? reasons.slice(0,2).join(' · ') : limit ? '符合你選的填答時間' :
          minutes && minutes <= 3 ? '短問卷，適合利用零碎時間' : '符合目前的填答資格'}</p>
      </div>
      <div className={styles.actions}>
        {picks.length > 1 && <button type="button" onClick={() => setSelected(picks[(index+1)%picks.length].id)}>
          <RefreshCw aria-hidden size={15}/>換一份
        </button>}
        <button type="button" onClick={() => saveSkips([...active.slice(-99), { id: task.id, until: Date.now() + skipPeriod }])}>
          略過一天
        </button>
        <Link className={styles.go} href={'/tasks/'+task.id} onClick={click} prefetch={false} aria-label={'開始填答「'+task.title+'」'}>
          開始填答 <ArrowRight aria-hidden size={17}/>
        </Link>
      </div>
    </div> : <div className={styles.pick}>
      <p role="status">{candidates.length ? '已略過符合條件的推薦' : limit ? '目前沒有符合時間的推薦' : '暫時沒有新的推薦'}，仍可瀏覽下方所有問卷。</p>
      {!!limit && <button className={styles.go} onClick={() => change(0)}>不限時間</button>}
      {!!nextBudget && <button className={styles.go} onClick={() => change(nextBudget)}>改看 {nextBudget} 分鐘內</button>}
    </div>}
    {!!active.length && <div className={styles.skipped}>
      <span role="status">本機已略過 {hidden.size} 份，24 小時後恢復推薦</span>
      <button type="button" onClick={() => saveSkips([])}>復原略過</button>
    </div>}
  </section>;
}
