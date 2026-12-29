import Link from 'next/link';
import { dateLabel, type MemberProgress } from '@/lib/hub';
import { journey } from '@/lib/journey';
import p from './paper.module.css';

const status = {
  draft: '草稿',
  published: '收集中',
  paused: '已暫停',
  closed: '已截止',
};
export function NextStep({ info, now }: { info: MemberProgress; now: number }) {
  const step = journey(info);
  const next = info.thresholds.find((t) => info.score < t.score);
  const level = ['起步', '穩定', '進階', '卓越'][info.thresholds.filter((t) => info.score >= t.score).length];
  return (
    <>
      <section className={p.path}>
        <div>
          <small>{info.creator ? '發問卷' : '填問卷'}　／　下一步</small>
          <h2>{step.title}</h2>
          <p>{step.hint}</p>
          <Link prefetch={false} className={p.go} href={step.href}>
            繼續前往 →
          </Link>
        </div>
        <div>
          <small>我的里程碑</small>
          <div className={p.row}>
            {step.badges.length
              ? step.badges.map((b) => (
                  <span className={p.badge} key={b}>
                    {b}
                  </span>
                ))
              : '完成第一份問卷，留下你的第一個紀錄。'}
          </div>
          {info.creator ? (
            <>
              <p>
                草稿 {info.drafts} 份 · 開放填答 {info.published} 份
              </p>
              <div className={p.row}>
                <Link prefetch={false} href="/dashboard/surveys/new#templates">
                  從範本開始
                </Link>
                <Link prefetch={false} href="/dashboard">
                  管理問卷
                </Link>
              </div>
            </>
          ) : (
            <>
              <strong>
                信譽 {info.score} 分 · {level}
              </strong>
              <progress aria-label="填答信譽" value={info.score} max={100} />
              <small>
                {next
                  ? '達 ' + next.score + ' 分可符合 ' + next.amount + ' 問幣任務的信譽門檻。'
                  : '已符合所有獎勵級距的信譽門檻。'}
                仍須符合各問卷條件。
              </small>
            </>
          )}
        </div>
      </section>
      {info.creator ? (
        <section className={p.card}>
          <h2>近期問卷</h2>
          {!info.projects.length && <p>設定填答對象與回收目標，發布前先試算獎勵預算。</p>}
          {info.projects.map((q) => {
            const days = q.deadline ? Math.ceil((Date.parse(q.deadline) - now) / 86400000) : null;
            const path = '/dashboard/surveys/' + q.id;
            return (
              <div key={q.id} className={p.item}>
                <strong>{q.title}</strong>　{status[q.status]}
                {q.status === 'draft' ? (
                  <div>
                    <Link prefetch={false} href={path + '?edit=1'}>
                      繼續編輯
                    </Link>
                  </div>
                ) : (
                  <>
                    <progress
                      aria-label={q.title + '回收進度'}
                      value={q.completed}
                      max={Math.max(1, q.target)}
                    />
                    <div>
                      回收 {q.completed} / {q.target} 份{' '}
                      {q.status === 'published' &&
                        days !== null &&
                        (days > 0 ? ' · 剩 ' + days + ' 天' : ' · 已到期')}
                    </div>
                    {q.coupon && (
                      <small>
                        {q.coupon} · 發出 {q.issued} · 已核銷 {q.used} · 過期 {q.expired} · 尚可發{' '}
                        {q.status === 'published' &&
                        (!q.expires || Date.parse(q.expires) > now) &&
                        (days === null || days > 0)
                          ? Math.max(0, q.target - q.issued)
                          : 0}{' '}
                        張
                      </small>
                    )}
                    <Link prefetch={false} href={path + '/stats'}>
                      查看統計與分析
                    </Link>
                  </>
                )}
              </div>
            );
          })}
        </section>
      ) : (
        <section className={p.card}>
          <div id="records" className={p.row}>
            <strong>累計填答 {info.submitted} 份</strong> 已通過 {info.approved} · 待複核或申訴 {info.pending}
            <Link prefetch={false} href="/tasks?tab=history">
              查看填答與申訴進度
            </Link>
          </div>
          <div id="saved" className={p.row}>
            <Link prefetch={false} href="/unfinished">
              雲端未完成 {info.drafts}
            </Link>
            <Link prefetch={false} href="/tasks?view=saved">
              查看收藏 {info.saved}
            </Link>
            <Link prefetch={false} href="/tasks?view=later">
              稍後填答
            </Link>
          </div>
          <small>僅列出目前可參與的任務。換裝置時，請以同一帳號登入續答。</small>
        </section>
      )}
    </>
  );
}
