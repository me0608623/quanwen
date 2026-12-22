'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChartNoAxesColumn, ChevronDown, NotebookText, RefreshCw } from 'lucide-react';
import { useMe } from '@/hooks/use-auth';
import { api } from '@/lib/api';
import { extractApiError } from '@/lib/extract-error';
import p from '@/components/paper/workspace.module.css';
import s from './center.module.css';
import r from './report.module.css';

type Campaign = {
  id: string;
  google: boolean;
  collecting: boolean;
  connected: boolean;
  verified: number;
  last_sync: string | null;
  sync_error: string | null;
  settled_at: string | null;
};
const kinds = { single: '單選', multi: '可複選', scale: '量尺', presence: '僅計份數' };
type Question = {
  number: number;
  title: string;
  answered: number;
  missing: number;
  kind: keyof typeof kinds;
  average: number | null;
  unclassified: number;
  options: { label: string; count: number; percent: number | null }[];
};
type Report = { total: number; questions: Question[]; changed: boolean };
type Insight = {
  model: string;
  reason?: string;
  total: number;
  items: { number: number; title: string; evidence: string; action: string }[];
};

export function ExternalReport({
  campaign: c,
  refresh,
}: {
  campaign: Campaign;
  refresh: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={r.report}>
      <button className={r.trigger} aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChartNoAxesColumn size={20} aria-hidden />
        逐題統計與 AI 洞察
        <ChevronDown size={18} aria-hidden />
      </button>
      {open && <ReportBody c={c} refresh={refresh} />}
    </div>
  );
}
function ReportBody({ c, refresh }: { c: Campaign; refresh: () => Promise<void> }) {
  const { data: me } = useMe();
  const base = '/external/' + c.id;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const stats = useQuery({
    queryKey: ['external', me?.id, 'statistics', c.id],
    enabled: !!me && c.collecting,
    queryFn: async ({ signal }) => (await api.get<Report>(base + '/statistics', { signal })).data,
    refetchInterval: c.google && c.connected ? 60000 : false,
    retry: 1,
  });
  async function update(table?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (table !== undefined) {
        const { data } = await api.post(base + '/statistics/import', { table });
        setNotice(`已新增 ${data.added} 份，略過 ${data.ignored} 份未核對或已統計的回覆。`);
      } else {
        await api.post(base + '/statistics/enable');
      }
      await refresh();
    } catch (e) {
      setError(extractApiError(e, '無法更新統計，請稍後再試。'));
    } finally {
      setBusy(false);
    }
  }
  const data = stats.data;
  return (
    <div className={r.body}>
      {c.google &&
        !c.collecting &&
        (c.connected ? (
          <div className={r.box}>
            <h3>彙整這份 Google 表單</h3>
            <p>
              確認已告知填答者後再啟用。系統會回查已核對的答卷，記錄題名、選項與合計數。簡答、聯絡資料和檔案只計份數，不保存個別答案。已發放的問幣不受影響。
            </p>
            <button className={p.primary} disabled={busy} onClick={() => void update()}>
              啟用逐題統計
            </button>
          </div>
        ) : (
          <p>
            {c.settled_at ? '本活動結算前未啟用統計，無法從 Google 回補答卷。' : '請先完成 Google 授權。'}
          </p>
        ))}
      {!c.google && (
        <details className={r.manual}>
          <summary>從試算表匯入已核對的回覆</summary>
          <form
            className={r.box}
            onSubmit={(e) => {
              e.preventDefault();
              void update(String(new FormData(e.currentTarget).get('table') ?? ''));
            }}
          >
            <p>
              複製試算表欄位，首欄為「外部回覆編號」。數字題填 0 到 10 的整數。選擇題在題名後列出選項，以 |
              分隔，未填留空。
            </p>
            <pre>{'外部回覆編號\t評分\t偏好[紅茶|綠茶]\nR-001\t8\t紅茶|綠茶'}</pre>
            <label>
              貼上含標題列的資料
              <textarea
                name="table"
                required
                spellCheck={false}
                autoComplete="off"
                rows={4}
                maxLength={75000}
              />
            </label>
            <p className={s.hint}>
              一次最多 50 題、500
              列。請勿貼入個資、識別碼或自由文字。只採用每個已核對編號首次匯入的資料，無法覆寫，不會再次發獎。
            </p>
            <button className={p.button} disabled={busy}>
              匯入統計
            </button>
          </form>
        </details>
      )}
      {c.collecting && c.google && c.connected && !c.sync_error && !c.last_sync && data?.total === 0 && (
        <p role="status">已啟用統計，等待下次自動同步。也可以按「立即同步」回補已核對的回覆。</p>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {c.collecting && (
        <>
          <div className={s.actions}>
            <strong>
              已統計 {data?.total ?? '—'} 份 · 已核對 {c.verified} 份
            </strong>
            <button className={s.back} disabled={stats.isFetching} onClick={() => void stats.refetch()}>
              <RefreshCw size={15} />
              更新統計
            </button>
          </div>
          {stats.isError ? (
            <p role="alert">無法取得統計，請重新整理。</p>
          ) : !data ? (
            <p role="status">讀取統計中…</p>
          ) : (
            <>
              {data.changed && (
                <p role="alert">
                  題目或選項已變更，或超出統計上限。已保留原有統計，請核對外部表單。獎勵仍會照常核對。
                </p>
              )}
              {data.total < c.verified && (
                <p className={s.hint}>
                  另有 {c.verified - data.total} 份尚未納入。
                  {c.google
                    ? '同步完成後仍有差異，請檢查原始表單是否曾被修改或刪除回覆。'
                    : '請匯入其他已核對回覆。'}
                </p>
              )}
              {!data.total ? (
                <p>尚未收到可統計的答卷。</p>
              ) : !data.questions.length ? (
                <p>這份表單沒有識別碼以外的題目。</p>
              ) : (
                <>
                  <Insights key={data.total} total={data.total} base={base} />
                  <p className={s.hint}>
                    題號依原表單順序，略過識別碼，矩陣逐列計算。比例以各題有作答的人數為分母，複選合計可超過
                    100%。
                  </p>
                  {data.questions.map((q) => (
                    <QuestionChart key={q.number} q={q} />
                  ))}
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
function Insights({ total, base }: { total: number; base: string }) {
  const [model, setModel] = useState('glm-4.7-flash'),
    [busy, setBusy] = useState(false);
  const [insight, setInsight] = useState<Insight>(),
    [error, setError] = useState('');
  async function analyze() {
    if (busy) return;
    setBusy(true);
    setError('');
    setInsight(undefined);
    try {
      setInsight((await api.post<Insight>(base + '/insights', { model, total }, { timeout: 115000 })).data);
    } catch (e) {
      setError(extractApiError(e, '洞察暫時無法產生，請更新統計後再試。'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={r.box} aria-label="AI 洞察">
      <h3>
        <NotebookText size={18} />
        AI 洞察
      </h3>
      <p>模型依匿名統計挑選重點和後續建議，數字直接取自逐題統計。題目、選項文字及原始答案不會送給模型。</p>
      {total < 5 && <p className={s.hint}>目前只有 {total} 份，適合檢查收樣與題目設定，請勿推論整體偏好。</p>}
      <div className={r.tools}>
        <label>
          洞察模型
          <select
            value={model}
            onChange={(e) => {
              setModel(e.target.value);
              setInsight(undefined);
            }}
            disabled={busy}
          >
            <option value="glm-4.7-flash">GLM-4.7-Flash（免費）</option>
            <option value="glm-4.5-flash">GLM-4.5-Flash（免費）</option>
          </select>
        </label>
        <button className={p.primary} disabled={busy} onClick={() => void analyze()}>
          {busy ? '分析中…' : '產生 AI 洞察'}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {insight && (
        <div role="status" className={r.findings}>
          <strong>
            {insight.model === 'local' ? insight.reason + '，顯示本地摘要' : '使用模型 ' + insight.model} ·{' '}
            {insight.total} 份
          </strong>
          {insight.items.map((item) => (
            <div key={item.number}>
              <b>
                Q{item.number}　{item.title}
              </b>
              <p>{item.evidence}</p>
              <p>{item.action}</p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
function QuestionChart({ q }: { q: Question }) {
  return (
    <section className={r.question} aria-label={'Q' + q.number + ' ' + q.title}>
      <span className={s.meta}>
        Q{q.number}　{kinds[q.kind]}
      </span>
      <h3>{q.title}</h3>
      <p className={s.hint}>
        已答 {q.answered} 人 · 未填或未顯示 {q.missing} 人
        {q.unclassified > 0 && ' · 未分類 ' + q.unclassified + ' 人（不計入平均）'}
      </p>
      {q.average !== null && <strong>平均 {q.average} 分</strong>}
      {q.options.map((o, index) => (
        <div key={index} className={r.option}>
          <span>{o.label}</span>
          <b>
            {o.count} 人 · {o.percent === null ? '—' : o.percent + '%'}
          </b>
          <span className={r.track} aria-hidden>
            <span style={{ width: (o.percent ?? 0) + '%' }} />
          </span>
        </div>
      ))}
    </section>
  );
}
