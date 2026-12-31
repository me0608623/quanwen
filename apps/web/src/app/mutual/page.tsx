'use client';

import { useHydrated } from '@/hooks/use-hydrated';
import p from '@/components/paper/workspace.module.css';
import { MatchHighlight } from '@/components/feedback/match-notice';
import { PaperPage, Metric } from '@/components/paper/workspace';
import * as Dialog from '@radix-ui/react-dialog';
import {
  BookOpen,
  Plus,
  X,
  CircleCheck,
  CircleX,
  Clock3,
  Handshake,
  Star,
  Timer,
  TimerOff,
} from 'lucide-react';
import { InlineIcon } from '@/components/icons/inline-icon';
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useMatchMutualByCode,
  useReEnqueueMutual,
  useMyMutualPairs,
  useMutualPool,
  useMutualPoolStats,
  useMyMutualStats,
  type MutualPair,
  type MutualPoolItem,
} from '@/hooks/use-mutual';
import { extractApiError } from '@/lib/extract-error';
import { useAppToast } from '@/components/ui/app-toast';

const ACTION_LABEL: Record<MutualPair['nextAction'], { label: string; tone: string }> = {
  wait_match: { label: '配對中', tone: 'bg-paper-peach text-paper-brown border-paper-peach' },
  fill_other: { label: '輪到你填', tone: 'bg-paper-forest/10 text-paper-forest border-paper-sage/30' },
  review_pending: { label: '等候人工複核', tone: 'bg-paper-peach text-paper-brown border-paper-peach' },
  wait_other_fill: { label: '等對方填', tone: 'bg-paper-line text-paper-ink border-paper-line' },
  unlocked: { label: '已解鎖', tone: 'bg-paper-leaf text-paper-forest border-paper-leaf' },
  expired_or_dead: { label: '結束', tone: 'bg-paper-line text-paper-muted border-paper-line' },
};

const STATUS_LABEL: Partial<Record<MutualPair['status'], { label: string; tone: string }>> = {
  cancelled: { label: '審核退件', tone: 'bg-red-100 text-red-700 border-red-200' },
  expired: { label: '超時', tone: 'bg-paper-line text-paper-muted border-paper-edge' },
};

function formatRemaining(expiresAt: string | null): string {
  if (!expiresAt) return '';
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (ms <= 0) return '已超時';
  const hours = Math.floor(ms / (1000 * 60 * 60));
  if (hours < 1) return '剩 ' + Math.ceil(ms / 60000) + ' 分鐘';
  if (hours >= 24) return `剩 ${Math.floor(hours / 24)} 天`;
  return `剩 ${hours} 小時`;
}

function formatRelative(at: string | null | undefined): string {
  if (!at) return '';
  const ms = Date.now() - new Date(at).getTime();
  if (ms < 60_000) return '剛剛';
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins} 分鐘前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小時前`;
  const days = Math.floor(hours / 24);
  return `${days} 天前`;
}

function MutualShell({ children }: { children: React.ReactNode }) {
  return (
    <PaperPage
      paper="mutual"
      title="互惠問卷"
      description="站內問卷在雙方通過審核後解鎖回答。外部問卷以截圖確認進度。"
    >
      {children}
    </PaperPage>
  );
}

export default function MutualPage() {
  const { showToast, toastNode } = useAppToast();
  const router = useRouter();
  const [matchCode, setMatchCode] = useState('');
  const { data: pairs, isLoading, error, failureCount } = useMyMutualPairs();
  const matchByCode = useMatchMutualByCode();
  const pages = useMutualPool();
  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];
  const poolItems = [...new Map(items.map((item) => [item.id, item])).values()];
  const client = useQueryClient();
  const [selection, choose] = useState<{ code: string; item?: MutualPoolItem } | null>(null);
  const [refreshing, refresh] = useState(false);
  const [problem, report] = useState('');
  const [pull, setPull] = useState(false);
  useEffect(() => {
    // Let the page handle vertical refresh instead of reloading the entire site.
    const el = document.documentElement;
    const previous = el.style.overscrollBehaviorY;
    el.style.overscrollBehaviorY = 'contain';
    return () => {
      el.style.overscrollBehaviorY = previous;
    };
  }, []);
  const touch = useRef<number | null>(null);
  const [trigger, rememberTrigger] = useState<HTMLElement | null>(null);
  const update = async () => {
    if (refreshing) return;
    refresh(true);
    try {
      await client.refetchQueries(
        { queryKey: ['mutual'], type: 'active' },
        { throwOnError: true, cancelRefetch: false },
      );
      showToast('已更新互惠進度與配對池', 'success');
    } catch {
      showToast('暫時無法更新，請稍後再試', 'error');
    } finally {
      refresh(false);
    }
  };
  const requestMatch = (code: string) => {
    if (!code.trim() || matchByCode.isPending) return;
    report('');
    rememberTrigger(document.activeElement as HTMLElement | null);
    choose({
      code: code.trim(),
      item: poolItems.find((item) => [item.id, item.surveyId].includes(code.trim())),
    });
  };
  const { data: pool } = useMutualPoolStats();
  const { data: myStats } = useMyMutualStats();
  const hydrated = useHydrated();

  if (!hydrated || isLoading) {
    return (
      <MutualShell>
        {toastNode}
        {hydrated && failureCount > 0 && (
          <div
            role="status"
            aria-live="polite"
            className="mb-4 rounded-lg border border-paper-peach bg-paper-peach p-3 text-sm text-paper-brown"
          >
            連線中斷，正在重試... ({failureCount}/3)
          </div>
        )}
        <div className="space-y-3" aria-hidden>
          {[0, 1, 2].map((i) => (
            <div key={i} className="animate-pulse rounded-xl border border-paper-line bg-background p-4">
              <div className="h-4 w-1/3 rounded bg-paper-sand" />
              <div className="mt-2 h-3 w-1/2 rounded bg-paper-sand" />
            </div>
          ))}
        </div>
      </MutualShell>
    );
  }

  if (error && !pairs) {
    return (
      <MutualShell>
        {toastNode}
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
          <p>連線失敗，3 次重試後仍無法載入。</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-3 rounded-md border border-destructive/40 bg-background px-3 py-1.5 text-xs font-semibold text-destructive hover:bg-destructive/5"
          >
            重新整理
          </button>
        </div>
      </MutualShell>
    );
  }

  const list = pairs ?? [];
  const waiting = list.filter((p) => p.status === 'waiting');
  // The API only counts completed, expired and cancelled pairs in this rate.
  const hasClosedPairs =
    myStats && (myStats.byStatus.both_done || myStats.byStatus.expired || myStats.byStatus.cancelled);
  const active = list.filter((p) => ['matched', 'a_done', 'b_done'].includes(p.status));
  const urgent = (pair: MutualPair) => (pair.expiresAt ? Date.parse(pair.expiresAt) : Infinity);
  active.sort(
    (a, b) =>
      Number(b.nextAction === 'fill_other') - Number(a.nextAction === 'fill_other') || urgent(a) - urgent(b),
  );
  const done = list.filter((p) => p.status === 'both_done');
  const cancelled = list.filter((p) => p.status === 'cancelled');
  const expired = list.filter((p) => p.status === 'expired');

  const handleMatchByCode = async (code: string) => {
    if (matchByCode.isPending) return;
    const trimmed = code.trim();
    if (!trimmed) return;
    try {
      const result = await matchByCode.mutateAsync(trimmed);
      router.push(`/mutual/${result.pairId}`);
    } catch (err) {
      report(extractApiError(err, '配對沒有完成，請確認編號是否仍在配對池中。'));
      void client.invalidateQueries({ queryKey: ['mutual'] });
    }
  };

  return (
    <MutualShell>
      {toastNode}
      {error && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-between gap-3 rounded-lg border border-paper-peach bg-paper-peach p-3 text-sm text-paper-brown"
        >
          <span>連線中斷，顯示上次資料。</span>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="shrink-0 rounded-md border border-paper-edge bg-white px-3 py-1 text-xs font-semibold hover:bg-paper-peach"
          >
            重新整理
          </button>
        </div>
      )}
      <MatchDialog
        selected={selection}
        pending={matchByCode.isPending}
        problem={problem}
        close={() => {
          choose(null);
          trigger?.focus();
        }}
        submit={handleMatchByCode}
      />
      <div
        className={p.exchange}
        onTouchStart={(e) => {
          touch.current = window.scrollY <= 0 && e.touches.length === 1 ? e.touches[0].clientY : null;
        }}
        onTouchMove={(e) => {
          if (e.touches.length !== 1 || window.scrollY > 0) touch.current = null;
          setPull(touch.current !== null && e.touches[0].clientY - touch.current > 78);
        }}
        onTouchEnd={() => {
          if (pull) void update();
          setPull(false);
          touch.current = null;
        }}
        onTouchCancel={() => {
          setPull(false);
          touch.current = null;
        }}
      >
        <nav aria-label="麵包屑" className="flex flex-wrap items-center gap-3 text-sm">
          <Link href="/dashboard" className="inline-flex min-h-11 items-center underline underline-offset-4">
            我的問卷
          </Link>
          <span aria-hidden>›</span>
          <span aria-current="page">互惠問卷</span>
          <button type="button" className={p.button + ' ml-auto'} disabled={refreshing} onClick={update}>
            {refreshing ? '更新中…' : pull ? '放開即可更新' : '更新配對池'}
          </button>
        </nav>
        {!error && <MatchHighlight pairs={active} />}
        <div className={p.toolbar}>
          <div className={p.poolNote}>
            <Handshake size={22} aria-hidden />
            {pool && (
              <>
                <span>
                  目前 <strong>{pool.waiting}</strong> 份問卷在配對池中
                </span>
                {pool.myWaiting > 0 && <span>你有 {pool.myWaiting} 份等配對</span>}
                <span className="text-sm text-paper-muted">每 30 秒配對一次</span>
              </>
            )}
          </div>
          <div className={p.actions}>
            <RulesModal />
            <Link href="/dashboard/surveys/import?mode=mutual" className={p.button}>
              匯入互惠問卷
            </Link>
            <Link href="/dashboard/surveys/new?mode=mutual" className={p.primary}>
              <Plus size={18} aria-hidden />
              建立互惠問卷
            </Link>
          </div>
        </div>

        {/* My stats */}
        {myStats && myStats.total > 0 && (
          <div className={p.metrics}>
            <Metric label="累計配對" value={myStats.total} />
            <Metric tone="complete" label="已解鎖" value={myStats.byStatus.both_done ?? 0} />
            <Metric
              label="進行中"
              value={
                (myStats.byStatus.matched ?? 0) +
                (myStats.byStatus.a_done ?? 0) +
                (myStats.byStatus.b_done ?? 0)
              }
            />
            <Metric
              tone="review"
              label="結案互填完成率"
              value={hasClosedPairs ? `${myStats.successRate}%` : '—'}
            />
          </div>
        )}

        {active.length > 0 && (
          <Section
            title={
              <>
                {' '}
                <InlineIcon icon={Timer} /> 進行中
              </>
            }
            subtitle="查看彼此的填答進度與下一步"
          >
            {active.map((p) => (
              <PairCard key={p.id} pair={p} />
            ))}
          </Section>
        )}

        {waiting.length > 0 && (
          <Section
            title={
              <>
                {' '}
                <InlineIcon icon={Clock3} /> 配對中
              </>
            }
            subtitle="系統每 30 秒尋找一次互惠夥伴"
          >
            {waiting.map((p) => (
              <PairCard key={p.id} pair={p} />
            ))}
          </Section>
        )}

        <details className="text-sm text-paper-muted">
          <summary
            title="期限最長 72 小時，點開查看評分規則"
            className="flex min-h-11 cursor-pointer items-center underline underline-offset-4"
          >
            如何判斷互惠期限與信譽？
          </summary>
          配對時間最長 72 小時，若問卷提早截止，以較早時間為準。信譽僅供參考。相同會員對同一人 24
          小時內重複評分，不重複增減信譽。
        </details>
        <section className={p.codeBox}>
          <div>
            <h2 className="text-sm font-bold tracking-wide">指定互惠問卷編號</h2>
            <p className="text-xs text-paper-muted">
              可輸入朋友給你的互惠編號，或下方列表中的問卷
              ID，系統會選用你等待最久、填答方式相同的互惠問卷。站內問卷與外部連結分開配對。
            </p>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              requestMatch(matchCode);
            }}
            className={p.codeForm}
          >
            <input
              value={matchCode}
              onChange={(e) => setMatchCode(e.target.value)}
              aria-label="輸入互惠編號或問卷 ID"
              placeholder="輸入互惠編號或問卷 ID"
              className="min-w-0 flex-1 rounded-md border border-paper-line bg-background px-3 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={matchByCode.isPending || !matchCode.trim()}
              className={`${p.primary} ${p.match}`}
            >
              {matchByCode.isPending ? '配對中...' : '指定填寫'}
            </button>
          </form>
        </section>

        <Section title="可選擇的互惠問卷" subtitle="選擇後可先確認配對條件。雙方都需要有同類型的問卷在排隊。">
          {pages.isError && (
            <p role="alert" className="text-sm text-red-800">
              配對池無法更新，請稍後重試。
            </p>
          )}
          {pages.isLoading ? (
            <p role="status">載入配對池…</p>
          ) : poolItems.length > 0 ? (
            poolItems.map((item) => (
              <PoolCard
                key={item.id}
                item={item}
                isPending={matchByCode.isPending}
                onSelect={() => requestMatch(item.id)}
              />
            ))
          ) : (
            !pages.isError && (
              <div className="rounded-lg border border-paper-line bg-paper-sand/30 p-4 text-sm text-paper-muted">
                目前沒有可配對的互惠問卷。
                {pool?.myWaiting
                  ? '你的問卷已在排隊，可把上方的互惠編號分享給有同類型問卷的朋友。'
                  : '請先建立或匯入自己的問卷，選擇互惠並發布。'}
              </div>
            )
          )}
          {pages.hasNextPage && (
            <NextBatch
              loading={pages.isFetching}
              manual={pages.isError}
              load={() => void pages.fetchNextPage({ cancelRefetch: false })}
            />
          )}
        </Section>

        {list.length === 0 && poolItems.length > 0 && <EmptyState />}
      </div>

      {done.length > 0 && (
        <Section
          title={
            <>
              {' '}
              <InlineIcon icon={CircleCheck} /> 已解鎖
            </>
          }
          subtitle="雙方都已完成，可看對方填答"
        >
          {done.map((p) => (
            <PairCard key={p.id} pair={p} />
          ))}
        </Section>
      )}

      {cancelled.length > 0 && (
        <Section
          title={
            <>
              {' '}
              <InlineIcon icon={CircleX} /> 審核退件
            </>
          }
          subtitle="填答未通過品質審核，配對已取消"
        >
          {cancelled.map((p) => (
            <PairCard key={p.id} pair={p} />
          ))}
        </Section>
      )}

      {expired.length > 0 && (
        <Section
          title={
            <>
              {' '}
              <InlineIcon icon={TimerOff} /> 超時
            </>
          }
          subtitle="配對期限內未完成，問卷仍開放時可重新排隊"
        >
          {expired.map((p) => (
            <PairCard key={p.id} pair={p} />
          ))}
        </Section>
      )}
    </MutualShell>
  );
}

function NextBatch({ loading, manual, load }: { loading: boolean; manual: boolean; load: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const fetchMore = useRef(load);
  useEffect(() => {
    fetchMore.current = load;
  }, [load]);
  useEffect(() => {
    const target = button.current;
    if (!target || manual || loading || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          observer.disconnect();
          fetchMore.current();
        }
      },
      { rootMargin: '120px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [manual, loading]);
  return (
    <button ref={button} className={p.button} disabled={loading} onClick={load}>
      {loading ? '載入中…' : manual ? '重試載入' : '載入更多問卷'}
    </button>
  );
}

function MatchDialog({
  selected,
  pending,
  problem,
  close,
  submit,
}: {
  selected: { code: string; item?: MutualPoolItem } | null;
  pending: boolean;
  problem: string;
  close: () => void;
  submit: (code: string) => Promise<void>;
}) {
  const item = selected?.item;
  return (
    <Dialog.Root
      open={!!selected}
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-paper-ink/40" />
        <Dialog.Content
          data-paper="mutual"
          className={
            p.dialog +
            ' fixed left-1/2 top-1/2 z-[61] max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto break-words p-6'
          }
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <Dialog.Title className="text-xl font-bold">確認互惠配對</Dialog.Title>
          <Dialog.Description className="text-sm leading-6">
            系統將選擇你等待最久且符合條件的問卷。配對後雙方須在 72
            小時內完成互填，任一問卷較早截止時，以該時間為準。互惠不發問幣。
          </Dialog.Description>
          <p className="font-bold">{item?.surveyTitle ?? selected?.code}</p>
          {item?.deadline && (
            <p className="text-sm">對方問卷截止時間 {new Date(item.deadline).toLocaleString('zh-TW')}</p>
          )}
          <div className="space-y-2 rounded-xl bg-paper-sand p-4 text-sm leading-6">
            {!item?.external && <p>站內填答須雙方都通過品質審核，才會解鎖彼此的回答。</p>}
            {(!item || item.external) && (
              <p>外部問卷須上傳截圖。對方可能立即看到你的回答，券問無法控制外部平台。</p>
            )}
          </div>
          {problem && (
            <p role="alert" className="text-sm text-red-800">
              {problem}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-3">
            <Dialog.Close disabled={pending} className={p.button}>
              返回列表
            </Dialog.Close>
            <button
              className={p.primary}
              disabled={pending || !!problem}
              onClick={() => selected && void submit(selected.code)}
            >
              {pending ? '正在配對…' : '確認並配對'}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Section({
  title,
  subtitle,
  children,
}: {
  title: React.ReactNode;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <section className={p.section}>
      <div>
        <h2 className="text-sm font-bold tracking-wide">{title}</h2>
        <p className="text-xs text-paper-muted">{subtitle}</p>
      </div>
      <div className={p.list}>{children}</div>
    </section>
  );
}

function RulesModal() {
  return (
    <Dialog.Root>
      <Dialog.Trigger className={p.button}>
        <BookOpen size={18} aria-hidden />
        互惠問卷規則
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-paper-ink/40" />
        <Dialog.Content
          data-paper="mutual"
          className={`${p.dialog} fixed left-1/2 top-1/2 z-[61] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 p-6`}
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="text-lg font-bold">互惠問卷規則</Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-paper-muted">
                雙方都持有互惠問卷，互相完成對方問卷並通過 AI 品質審核後，同時解鎖彼此填答。
              </Dialog.Description>
            </div>
            <Dialog.Close className={p.button} aria-label="關閉互惠問卷規則">
              <X size={18} aria-hidden />
            </Dialog.Close>
          </div>
          <ol className="mt-4 space-y-3 text-sm text-paper-muted">
            <li>
              <span className="font-semibold text-paper-ink">1.</span>{' '}
              先發佈一份類型為互惠的問卷，問卷會進入配對池。
            </li>
            <li>
              <span className="font-semibold text-paper-ink">2.</span>{' '}
              可等待系統自動配對，也可從列表選別人的問卷，或輸入朋友提供的互惠編號。
            </li>
            <li>
              <span className="font-semibold text-paper-ink">3.</span> 配對最長 72
              小時，以較早截止的問卷為限。你送出填答後，對方可以在「進行中」查看進度。
            </li>
            <li>
              <span className="font-semibold text-paper-ink">4.</span>{' '}
              站內問卷在雙方通過審核後解鎖答案，任一方退件會取消配對。外部問卷則在雙方上傳截圖後開放互評。截圖無法保證填答品質，請遮住個資。
            </li>
          </ol>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PairCard({ pair }: { pair: MutualPair }) {
  const retry = useReEnqueueMutual();
  const { showToast, toastNode } = useAppToast();
  const completed = Number(!!pair.self.filledAt) + Number(!!pair.other?.filledAt);
  const action = STATUS_LABEL[pair.status] ?? ACTION_LABEL[pair.nextAction];
  const canFill = pair.nextAction === 'fill_other';
  const canView = pair.nextAction === 'unlocked' || pair.nextAction === 'review_pending';
  const remaining = formatRemaining(pair.expiresAt);
  const otherAlreadyFilledMine = canFill && !!pair.self.filledAt;

  return (
    <div className={p.row}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex items-center gap-2 flex-wrap">
            <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${action.tone}`}>
              {action.label}
            </span>
            {remaining && pair.status !== 'waiting' && pair.status !== 'both_done' && (
              <span className="text-[11px] text-paper-muted">{remaining}</span>
            )}
            <span className="text-[11px] text-paper-muted">
              {pair.matchedAt
                ? `配對於 ${formatRelative(pair.matchedAt)}`
                : `發佈於 ${formatRelative(pair.createdAt)}`}
            </span>
          </div>

          {toastNode}
          {pair.other && !['expired', 'cancelled'].includes(pair.status) && (
            <div className="my-3 flex flex-wrap items-center gap-3 text-xs">
              <progress
                className="h-2 w-28 accent-teal-800"
                aria-label="雙方提交進度"
                max={2}
                value={completed}
              />
              <span>已提交 {completed} / 2</span>
              {pair.expiresAt && pair.status !== 'both_done' && (
                <span>
                  截止{' '}
                  {new Date(pair.expiresAt).toLocaleString('zh-TW', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </span>
              )}
            </div>
          )}
          <p className="text-xs text-paper-muted">我的問卷</p>
          <p className="font-semibold truncate">{pair.self.surveyTitle}</p>
          <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-paper-muted">
            <span className="rounded border border-paper-line bg-paper-sand px-1.5 py-0.5 break-all font-mono">
              互惠編號 {pair.id}
            </span>
            {pair.status === 'waiting' && (
              <button
                type="button"
                className="px-2 text-sm underline"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(pair.id);
                    showToast('已複製互惠編號', 'success');
                  } catch {
                    showToast('無法複製，請長按編號手動複製', 'error');
                  }
                }}
              >
                複製編號
              </button>
            )}
          </div>

          {otherAlreadyFilledMine && (
            <div className="mt-3 rounded-md border border-paper-accent/30 bg-paper-deep/10 px-3 py-2 text-xs font-medium text-paper-accent">
              對方已送出填答。雙方通過審核後即可查看回答。
            </div>
          )}

          {pair.other ? (
            <>
              <p className="mt-2 text-xs text-paper-muted">
                對方 ({pair.other.displayName}) 的問卷
                {pair.other.reputationScore !== null && (
                  <span className="ml-2 inline-flex items-center gap-0.5 rounded bg-paper-line px-1.5 py-0.5 text-[10px] font-medium text-paper-ink">
                    <InlineIcon icon={Star} /> {pair.other.reputationScore}
                  </span>
                )}
              </p>
              <p className="text-sm truncate">{pair.other.surveyTitle}</p>
            </>
          ) : (
            <p className="mt-2 text-xs text-paper-muted italic">尚未配對到對手</p>
          )}
        </div>

        <div className="shrink-0 flex flex-col items-end gap-2">
          {pair.status === 'expired' && (
            <>
              <button
                type="button"
                className={p.button}
                disabled={retry.isPending || retry.isSuccess}
                onClick={() => retry.mutate(pair.self.surveyId)}
              >
                {retry.isSuccess ? '已重新排隊' : retry.isPending ? '排隊中…' : '重新排隊'}
              </button>
              {retry.isError && (
                <span role="alert" className="max-w-52 text-xs text-red-700">
                  {extractApiError(retry.error, '請確認問卷仍開放且未在排隊。')}
                </span>
              )}
            </>
          )}
          {canFill && (
            <Link
              href={`/mutual/${pair.id}`}
              className="rounded-md bg-paper-resume px-3 py-1.5 text-xs font-bold text-white hover:bg-paper-resume-hover"
            >
              去填寫 →
            </Link>
          )}
          {canView && (
            <Link
              href={`/mutual/${pair.id}`}
              className="rounded-md border border-paper-edge bg-paper-tint px-3 py-1.5 text-xs font-bold text-paper-deep hover:bg-paper-foil"
            >
              {pair.nextAction === 'review_pending' ? '查看進度' : '查看填答'}
            </Link>
          )}
          {pair.nextAction === 'wait_other_fill' && (
            <span className="text-[11px] text-paper-muted italic">等待對方完成填答與審核</span>
          )}
        </div>
      </div>
    </div>
  );
}

function PoolCard({
  item,
  isPending,
  onSelect,
}: {
  item: MutualPoolItem;
  isPending: boolean;
  onSelect: () => void;
}) {
  return (
    <div className={p.row}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 break-words">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px] text-paper-muted">
            <span className="rounded border border-paper-line bg-paper-sand px-1.5 py-0.5 break-all font-mono">
              互惠編號 {item.id}
            </span>
            <span className="rounded border border-paper-line bg-paper-sand px-1.5 py-0.5 break-all font-mono">
              問卷 ID {item.surveyId}
            </span>
            {item.category && <span>{item.category}</span>}
          </div>
          <p className="font-semibold">{item.surveyTitle}</p>
          <p className="mt-1 text-sm text-paper-muted">
            {item.external ? '外部連結 · 須提供截圖' : '站內填答 · 雙方通過審核後解鎖'}
            {item.estimatedMinutes ? ' · 約 ' + item.estimatedMinutes + ' 分鐘' : ''}
            {item.deadline && ' · ' + formatRemaining(item.deadline)}
          </p>
          {item.surveyDescription && (
            <p className="mt-1 line-clamp-2 text-sm text-paper-muted">{item.surveyDescription}</p>
          )}
          <p className="mt-2 text-xs text-paper-muted">
            發佈者 {item.owner.displayName}
            {item.owner.reputationScore !== null && (
              <span className="ml-2 rounded bg-paper-line px-1.5 py-0.5 font-medium text-paper-ink">
                信譽 {item.owner.reputationScore}
              </span>
            )}
            <span className="ml-2">發佈於 {formatRelative(item.createdAt)}</span>
          </p>
        </div>
        <button type="button" onClick={onSelect} disabled={isPending} className={`${p.primary} ${p.match}`}>
          確認配對條件
        </button>
      </div>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="mt-6 border-t border-paper-line py-6 text-center">
      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-paper-deep/10 text-2xl">
        <InlineIcon icon={Handshake} size={26} />
      </div>
      <h2 className="mb-2 text-base font-bold">還沒有互惠配對</h2>
      <p className="mx-auto mb-6 max-w-sm text-sm text-paper-muted">
        到「發問卷」建立一份問卷，類型選「互惠」，系統就會自動幫你配對另一個有問卷的人。
      </p>
      <Link
        href="/dashboard/surveys/new?mode=mutual"
        className="inline-block rounded-md bg-paper-deep px-4 py-2 text-sm font-semibold text-white hover:bg-paper-deep/90"
      >
        建立互惠問卷
      </Link>
    </div>
  );
}
