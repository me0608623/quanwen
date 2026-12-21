'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Clock3, RefreshCw, Ticket } from 'lucide-react';
import type { AvailableSurvey } from '@/hooks/use-responses';
import type { UnfinishedSurvey } from '@/hooks/use-unfinished';
import { api } from '@/lib/api';
import { estimateFillMinutes } from '@/lib/fill-time';
import { requestResume } from '@/lib/draft-storage';
import { timeLeft } from '@/components/unfinished-list';
import { wenCoins } from '@/lib/rewards';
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

const budgets = [0, 3, 5, 10];
function duration(task: AvailableSurvey) {
  return task.estimatedMinutes || (task.questionCount ? estimateFillMinutes(task.questionCount) : null);
}

// Preserve the server's audience checks and interest/region/category order.
// Do not infer new interests from answer values or treat a draw as guaranteed.
export function shortlist(tasks: AvailableSurvey[], drafts: UnfinishedSurvey[], limit: number, now: number) {
  const pending = new Set(drafts.map(d => d.id));
  return tasks.filter(t => {
    const minutes = duration(t);
    return !pending.has(t.id) && !t.externalUrl && !(t.isBrandSurvey && t.couponTitle) &&
      t.completedCount < t.targetCount && (!t.expiresAt || Date.parse(t.expiresAt) > now) &&
      (!limit || (minutes != null && minutes <= limit));
  });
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

type Props = { member: string; tasks: AvailableSurvey[]; drafts: UnfinishedSurvey[]; now: number };

export function TaskPicks({ member, tasks, drafts, now }: Props) {
  const key = 'qw:task-minutes:' + member;
  const [limit, setLimit] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key));
      return budgets.includes(saved) ? saved : 0;
    } catch { return 0; }
  });
  const [selected, setSelected] = useState('');
  const picks = shortlist(tasks, drafts, limit, now);
  const index = Math.max(0, picks.findIndex(s => s.id === selected));
  const task = picks[index];
  const minutes = task && duration(task);
  const reasons = task?.recommendation?.reasons.slice(0, 2) ?? [];
  if (!limit && !task) return null;
  const change = (value: number) => {
    setSelected('');
    setLimit(value);
    try { localStorage.setItem(key, String(value)); } catch { /* Session only */ }
  };
  return <section className={styles.picks} aria-label="個人化推薦">
    <div className={styles.heading}>
      <h2>為你挑選</h2>
      <label><Clock3 size={18} aria-hidden/>
        <select aria-label="推薦填答時間" value={limit} onChange={e => change(Number(e.target.value))}>
          {budgets.map(value => <option key={value} value={value}>{value ? value+' 分鐘內' : '不限時間'}</option>)}
        </select>
      </label>
    </div>
    {task ? <div className={styles.pick}>
      <div aria-live="polite" aria-atomic="true" className="min-w-0">
        <h3>{task.title}</h3>
        <div className={styles.meta}>
          {minutes && <span><Clock3 size={17} aria-hidden/>約 {minutes} 分鐘</span>}
          <span className={styles.reward}><Ticket size={17} aria-hidden/>
            {task.rewardMode === 'lottery' ? '抽獎機會' : task.rewardPoints > 0 ? wenCoins(task.rewardPoints) : '無問幣獎勵'}
          </span>
        </div>
        <p>{reasons.length ? reasons.join(' · ') : limit ? '符合你選的填答時間' :
          minutes && minutes <= 3 ? '短問卷，適合利用零碎時間' : '符合目前的填答資格'}</p>
      </div>
      <div className={styles.actions}>
        {picks.length > 1 && <button type="button" onClick={() => setSelected(picks[(index+1)%picks.length].id)}>
          <RefreshCw aria-hidden size={15}/>換一份
        </button>}
        <Link className={styles.go} href={'/tasks/'+task.id} prefetch={false} aria-label={'開始填答「'+task.title+'」'}>
          開始填答 <ArrowRight aria-hidden size={17}/>
        </Link>
      </div>
    </div> : <div className={styles.pick}>
      <p role="status">目前沒有符合時間的推薦，仍可瀏覽下方所有問卷。</p>
      <button className={styles.go} onClick={() => change(0)}>不限時間</button>
    </div>}
  </section>;
}
