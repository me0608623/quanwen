'use client';
import { importChunks } from './import-chunks';
import { Mapper } from './mapper';
import { ReportProgress } from '../stats/report-progress';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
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
  research: boolean;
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
  cached?: boolean;
  generatedAt?: string;
  reportId?: string;
  revision?: string;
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
  const [table, setTable] = useState('');
  const [provider, setProvider] = useState('native'),
    [source, load] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const stats = useQuery({
    queryKey: ['external', me?.id, 'statistics', c.id],
    enabled: !!me && c.collecting && !c.research,
    queryFn: async ({ signal }) => (await api.get<Report>(base + '/statistics', { signal })).data,
    refetchInterval: c.google && c.connected ? 60000 : false,
    retry: 1,
  });
  const [checkpoint, progress] = useState<{ table: string; done: number; added: number; ignored: number }>();
  async function update(table?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (table !== undefined) {
        const chunks = importChunks(table);
        const data =
          checkpoint?.table === table ? { ...checkpoint } : { table, done: 0, added: 0, ignored: 0 };
        for (let i = data.done; i < chunks.length; i++) {
          setNotice('正在匯入第 ' + (i + 1) + ' / ' + chunks.length + ' 批，已新增 ' + data.added + ' 份。');
          const next = await api.post(
            base + '/statistics/import',
            { table: chunks[i], ...(chunks.length > 1 && { batch: true }) },
            { timeout: 60000 },
          );
          data.added += next.data.added;
          data.ignored += next.data.ignored;
          data.done = i + 1;
          progress({ ...data });
        }
        progress(undefined);
        setNotice(
          c.research
            ? `已匯入 ${data.added} 份來源回覆，略過 ${data.ignored} 份已匯入的編號。`
            : `已新增 ${data.added} 份，略過 ${data.ignored} 份未核對或已統計的回覆。`,
        );
      } else {
        await api.post(base + '/statistics/enable');
      }
      await refresh();
    } catch (e) {
      setNotice('');
      setError(
        e instanceof Error && /[一-龥]/.test(e.message)
          ? e.message
          : extractApiError(e, '無法更新統計，請稍後再試。'),
      );
      if (table !== undefined) await refresh().catch(() => undefined);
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
          <summary>{c.research ? '從試算表匯入來源回覆' : '從試算表匯入已核對的回覆'}</summary>
          <form
            className={r.box}
            onSubmit={(e) => {
              e.preventDefault();
              if (source) return;
              void update(String(new FormData(e.currentTarget).get('table') ?? ''));
            }}
          >
            <p>
              複製試算表欄位，首欄為「外部回覆編號」。數字題填 0 到 10 的整數。選擇題在題名後列出選項，以 |
              分隔，未填留空。
            </p>
            <pre>{'外部回覆編號\t評分\t偏好[紅茶|綠茶]\nR-001\t8\t紅茶|綠茶'}</pre>
            <label>
              匯入來源
              <select
                value={provider}
                disabled={busy}
                onChange={(e) => {
                  setProvider(e.target.value);
                  load('');
                  setTable('');
                  setNotice('');
                  setError('');
                }}
              >
                <option value="native">券問標準欄位</option>
                <option value="cake">SurveyCake</option>
                <option value="ms">Microsoft Forms</option>
              </select>
            </label>
            <label>
              從 CSV 或 Excel 載入
              <input
                type="file"
                accept=".csv,.xlsx"
                disabled={busy}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setTable('');
                  load('');
                  setNotice('');
                  setBusy(true);
                  setError('');
                  try {
                    const { readTable } = await import('./sheet');
                    const v = await readTable(file);
                    if (provider === 'native') setTable(v);
                    else load(v);
                    setNotice('已在裝置載入 ' + (v.split('\n').length - 1) + ' 列，請檢查欄位再匯入。');
                  } catch (err) {
                    setError(
                      err instanceof Error && /[一-龥]/.test(err.message)
                        ? err.message
                        : '讀取失敗，請使用 UTF-8 CSV 或無公式的 XLSX。',
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
              />
            </label>
            {source && (
              <Mapper
                provider={provider}
                source={source}
                research={c.research}
                done={(v) => {
                  setTable(v);
                  load('');
                  setNotice('已排除未選欄位，請確認下方資料後再匯入。');
                }}
              />
            )}
            <p className={s.hint}>
              單選欄用「飲品(紅茶|綠茶)」，複選欄用「偏好[紅茶|綠茶]」。矩陣每列一欄。
              {c.research &&
                '開放題請以「意見{主題}」命名，只會保留主題分類。可將「券問識別碼」放在第二欄核對媒合來源。'}
            </p>
            <label>
              貼上含標題列的資料
              <textarea
                name="table"
                disabled={busy || !!source}
                value={table}
                onChange={(e) => setTable(e.target.value)}
                required
                spellCheck={false}
                autoComplete="off"
                rows={4}
                maxLength={2000000}
              />
            </label>
            <p className={s.hint}>
              最多 50 題、10,000 列，每批最多 500
              列。關閉頁面後可重選同一檔案，已匯入的編號會略過。請勿貼入個資。
              {c.research
                ? '來源分析會納入所有已匯入的不同編號，包含未核對樣本。'
                : '只採用已核對的回覆，請勿匯入識別碼或自由文字。'}
              首次匯入後無法覆寫，不會再次發獎。
            </p>
            <button className={p.button} disabled={busy || !!source}>
              {checkpoint?.table === table && !busy
                ? '繼續匯入（已完成 ' + checkpoint.done + ' 批）'
                : '匯入統計'}
            </button>
          </form>
        </details>
      )}
      {c.collecting && c.google && c.connected && !c.sync_error && !c.last_sync && data?.total === 0 && (
        <p role="status">已啟用統計，等待下次自動同步。也可以按「立即同步」回補已核對的回覆。</p>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {me?.id && <ReportProgress kind="external" subject={c.id}/>}
      {me?.id && <VersionList key={me.id + base} base={base} member={me.id} />}
      {c.research && <Research base={base} member={me?.id} connected={c.connected} />}
      {c.collecting && !c.research && (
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
type SavedInsight = Insight & {
  scope: 'basic' | Scope;
  revision: string;
  reportId: string;
  generatedAt: string;
};
function VersionList({ base, member }: { base: string; member: string }) {
  const [page, setPage] = useState(0),
    [open, show] = useState(false),
    [busy, work] = useState(false),
    [error, fail] = useState('');
  const [style, setStyle] = useState('academic');
  const query = useQuery({
    queryKey: ['external-history', base, member, page],
    enabled: open,
    retry: 1,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{ items: SavedInsight[]; more: boolean }>(base + '/reports', {
        params: { page },
        signal,
      });
      if (
        !Array.isArray(data?.items) ||
        data.items.some(
          (i) =>
            !i ||
            typeof i.revision !== 'string' ||
            typeof i.generatedAt !== 'string' ||
            !Array.isArray(i.items),
        )
      )
        throw new Error('歷史資料格式錯誤');
      return data;
    },
  });
  async function save(v: SavedInsight, format: string) {
    if (busy) return;
    work(true);
    fail('');
    try {
      const { data } = await api.get<Blob>(base + '/reports/' + v.reportId, {
        params: { style, format },
        responseType: 'blob',
      });
      if (!data?.size) throw Error();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(data);
      link.download = '券問_' + v.generatedAt.slice(0, 10) + '_' + v.revision.slice(0, 8) + '.' + format;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch {
      fail('下載未完成，請重新整理歷史版本。');
    } finally {
      work(false);
    }
  }
  return (
    <div className={r.callout}>
      <button
        type="button"
        aria-expanded={open}
        className={s.back}
        onClick={() => {
          show(!open);
          setPage(0);
        }}
      >
        歷史洞察與下載
      </button>
      {open && (
        <section aria-label="已保存的洞察" className={r.body}>
          <p>每次產生洞察後保存當時的摘要。舊版不含逐人資料，重新下載不扣額度。</p>
          <div className={r.tools}>
            <label>
              歷史報告用途
              <select value={style} onChange={(e) => setStyle(e.target.value)}>
                <option value="academic">學術研究</option>
                <option value="business">企業決策</option>
              </select>
            </label>
            <button className={s.back} onClick={() => void query.refetch()}>
              更新歷史版本
            </button>
          </div>
          {query.isError ? (
            <p role="alert">無法讀取已儲存的洞察，請重試。</p>
          ) : query.isFetching ? (
            <p>讀取版本中…</p>
          ) : !query.data?.items.length ? (
            <p>這一頁尚無洞察。</p>
          ) : (
            query.data.items.map((v) => (
              <details key={v.reportId} className={r.manual}>
                <summary>
                  {new Date(v.generatedAt).toLocaleString('zh-TW')} ·{' '}
                  {v.scope === 'basic' ? '基本統計' : scopes[v.scope]} · {v.total} 份 ·{' '}
                  {v.model === 'local' ? '本地摘要' : v.model}
                </summary>
                <div className={r.box}>
                  <p>資料版本 {v.revision.slice(0, 12)}</p>
                  {v.items.map((item) => (
                    <div key={item.number}>
                      <strong>
                        Q{item.number}　{item.title}
                      </strong>
                      <p>{item.evidence}</p>
                      <p>{item.action}</p>
                    </div>
                  ))}
                  <div className={r.tools}>
                    {(v.scope === 'basic' ? ['txt'] : ['pdf', 'docx', 'xlsx', 'txt']).map((f) => (
                      <button key={f} className={p.button} disabled={busy} onClick={() => void save(v, f)}>
                        下載 {f.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
              </details>
            ))
          )}
          {error && <p role="alert">{error}</p>}
          {(page > 0 || query.data?.more) && (
            <div className={r.tools}>
              <button className={s.back} disabled={!page} onClick={() => setPage(page - 1)}>
                較新版本
              </button>
              <span>第 {page + 1} 頁</span>
              <button
                className={s.back}
                disabled={!query.data?.more || query.isFetching}
                onClick={() => setPage(page + 1)}
              >
                較舊版本
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function Insights({
  total,
  base,
  scope,
  study,
  revision,
  attach,
}: {
  total: number;
  base: string;
  scope?: Scope;
  study?: object;
  revision?: string;
  attach?: (v?: Insight) => void;
}) {
  const [model, setModel] = useState('glm-4.7-flash'),
    [busy, setBusy] = useState(false);
  const [insight, setInsight] = useState<Insight>(),
    [error, setError] = useState('');
  const cache = useQueryClient();
  async function analyze() {
    if (busy) return;
    setBusy(true);
    setError('');
    setInsight(undefined);
    attach?.();
    try {
      const result = (
        await api.post<Insight>(
          base + '/insights',
          { model, total, ...(scope && { scope, study, revision }) },
          { timeout: 115000 },
        )
      ).data;
      setInsight(result);
      attach?.(result);
    } catch (e) {
      setError(extractApiError(e, '未確認生成結果，請先查看歷史洞察，避免重複生成。'));
    } finally {
      void cache.invalidateQueries({ queryKey: ['external-history', base] });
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
              attach?.();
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
            {insight.total} 份{insight.cached ? ' · 沿用同版本結果，未再扣額度' : ''}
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

const scopes = { valid: '核對有效', matched: '券問媒合', all: '全部來源回覆' };
type Scope = keyof typeof scopes;
type Benchmark = { question: number; shares: number[]; outcome?: number };
type Study = Report & {
  weighting: {
    group: number;
    outcome: number;
    n: number;
    excluded: number;
    unit: string;
    effective: number | null;
    range: number[] | null;
    values: { label: string; raw: number; weighted: number }[];
    notes: string[];
  } | null;
  analysis: {
    purpose: string;
    route: string;
    power: string;
    ids: number[];
    quality: { number: number; summary: string; notes: string[] }[];
    cautions: string[];
    focus: string[];
    model: string[];
    factors: string[];
    profiles: string[];
  };
  scope: Scope;
  counts: Record<Scope, number>;
  revision: string;
  guide: {
    academic: string;
    business: string;
    method: string;
    bias: string;
    warnings: string[];
    decision: string;
    effect: string;
  };
  balance: {
    question: number;
    baseline: string;
    n: number;
    rows: { label: string; actual: number | null; target: number | null; gap: number | null }[];
  } | null;
  findings: string[];
  cross: {
    x: number;
    y: number;
    n: number;
    totals: number[];
    matrix: number[][];
    means: (number | null)[];
  } | null;
};
function Research({ base, member, connected }: { base: string; member?: string; connected: boolean }) {
  const [scope, select] = useState<Scope>('valid');
  const [pair, setPair] = useState<number[]>([]),
    [scales, choose] = useState<number[]>([]);
  const [busy, working] = useState(false),
    [error, fail] = useState('');
  const [benchmark, setBenchmark] = useState<Benchmark>();
  const [reverse, reverseScores] = useState<number[]>([]);
  const [style, setStyle] = useState('academic');
  const [attachment, attach] = useState<Insight>();
  const [purpose, goal] = useState('explore'),
    [effect, size] = useState(0.5),
    [power, target] = useState(0.8),
    [groups, split] = useState(2);
  const params = {
    purpose,
    effect,
    power,
    groups,
    scope,
    x: pair[0],
    y: pair[1],
    scales,
    reverse,
    benchmark,
  };
  const q = useQuery({
    enabled: !!member,
    queryKey: ['external', member, 'study', base, params],
    queryFn: async ({ signal }) => (await api.post<Study>(base + '/study', params, { signal })).data,
    refetchInterval: connected ? 60000 : false,
    retry: 1,
  });
  const d = q.data,
    c = d?.cross;
  const axes = d?.questions.filter((t) => t.options.length) ?? [],
    numeric = axes.filter((t) => t.kind === 'scale');
  const reportId = d && d.revision === attachment?.revision ? attachment?.reportId : undefined;
  async function save(format: string) {
    if (busy) return;
    working(true);
    fail('');
    try {
      const { data } = await api.post<Blob>(
        base + '/export',
        {
          ...params,
          format,
          style,
          revision: d?.revision,
          reportId: format === 'sav' ? undefined : reportId,
        },
        { responseType: 'blob' },
      );
      if (!data?.size) throw Error();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(data);
      a.download = `券問_${scopes[scope]}.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch {
      fail('匯出失敗，請更新統計。可從歷史洞察重新下載已保存的版本。');
    } finally {
      working(false);
    }
  }
  return (
    <section className={r.body} aria-label="進階研究分析">
      <div className={s.actions}>
        <h3>研究樣本</h3>
        <button className={s.back} onClick={() => void q.refetch()}>
          <RefreshCw size={15} />
          更新統計
        </button>
      </div>
      <div className={r.scope}>
        {(Object.keys(scopes) as Scope[]).map((k) => (
          <button
            key={k}
            aria-pressed={scope === k}
            onClick={() => {
              select(k);
              fail('');
            }}
          >
            {scopes[k]}
            <strong>{d?.counts[k] ?? '—'} 份</strong>
          </button>
        ))}
      </div>
      <p className={s.hint}>
        來源按活動期間同步或匯入的回覆編號計算，可能含重複作答。媒合按可對應的領碼人去重，有效限通過核對者。三組樣本互相包含。
      </p>
      {q.isError ? (
        <p role="alert">無法讀取分析，請更新統計。</p>
      ) : !d ? (
        <p role="status">計算中…</p>
      ) : (
        <>
          {d.changed && <p role="alert">題目結構有變動或超出上限，已暫停新增統計。</p>}
          {!d.total ? (
            <p>這組暫時沒有可分析的回覆。</p>
          ) : (
            <>
              <div className={r.box}>
                <label>
                  報告用途
                  <select value={style} onChange={(e) => setStyle(e.target.value)}>
                    <option value="academic">學術研究</option>
                    <option value="business">企業決策</option>
                  </select>
                </label>
                <h3>{style === 'academic' ? '學術研究摘要' : '企業行動建議'}</h3>
                <p>{style === 'academic' ? d.guide.academic : d.guide.business}</p>
                {style === 'business' && <p>{d.guide.decision}</p>}
                <p className={s.hint}>
                  資料版本 {d.revision.slice(0, 12)} ·{' '}
                  {reportId ? '已附加同版本洞察。可從歷史洞察重新下載。' : '可直接匯出，或先在下方產生洞察。'}
                </p>
                {reportId && (
                  <button className={s.back} onClick={() => attach(undefined)}>
                    取消附加洞察
                  </button>
                )}
              </div>
              <div className={s.row}>
                {[
                  ['docx', '可編輯 Word'],
                  ['pdf', '研究報告 PDF'],
                  ['xlsx', '統計 Excel'],
                  ['sav', 'SPSS 資料檔'],
                ].map(([format, title]) => (
                  <button className={p.button} disabled={busy} key={format} onClick={() => void save(format)}>
                    {title}
                  </button>
                ))}
              </div>
              {error && <p role="alert">{error}</p>}
              <p className={s.hint}>
                下載內容依目前樣本和問題設定產生。SPSS
                包含打亂順序的編碼資料，不含識別碼及開放題原文，請妥善保管。
              </p>
              <section className={r.box} aria-label="研究設計">
                <MethodGuide
                  axes={axes}
                  apply={(intent, xy, ids) => {
                    goal(intent);
                    setPair(xy);
                    choose(ids);
                    reverseScores([]);
                    attach(undefined);
                  }}
                />
                <div className={r.tools}>
                  <label>
                    研究目的
                    <select value={purpose} onChange={(e) => goal(e.target.value)}>
                      <option value="explore">了解整體分布</option>
                      <option value="compare">比較群體差異</option>
                      <option value="predict">找出預測因子</option>
                      <option value="scale">檢查量表結構</option>
                      <option value="segment">探索客群</option>
                    </select>
                  </label>
                  <label>
                    探索群數
                    <select value={groups} onChange={(e) => split(+e.target.value)}>
                      <option value="2">2 群</option>
                      <option value="3">3 群</option>
                    </select>
                  </label>
                </div>
                <strong>{d.analysis.route}</strong>
                <p className={s.hint}>
                  {d.analysis.ids.length ? '採用 Q' + d.analysis.ids.join('、Q') + '。' : '沒有適用量尺。'}
                  未勾選時採前九道量尺，可在交叉分析下方勾選。多元迴歸以指定結果題或預設最後一道量尺作結果。
                </p>
                <div>
                  {d.analysis.focus.map((v, i) => (
                    <p key={i}>{v}</p>
                  ))}
                </div>
                <details>
                  <summary className={s.back}>樣本數與檢定力</summary>
                  <div className={r.tools}>
                    <label>
                      預期效果量 d
                      <select value={effect} onChange={(e) => size(+e.target.value)}>
                        {[0.2, 0.5, 0.8, 1].map((x) => (
                          <option key={x} value={x}>
                            {x}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      目標檢定力
                      <select value={power} onChange={(e) => target(+e.target.value)}>
                        {[0.8, 0.9, 0.95].map((x) => (
                          <option key={x} value={x}>
                            {x * 100}%
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <p>{d.analysis.power}</p>
                </details>
                <details>
                  <summary className={s.back}>題目品質與 95% 信賴區間</summary>
                  <p className={s.hint}>
                    措辭提示供人工確認。量尺採平均數 t
                    區間，選項列最高比例，並列時取第一項。母體偏差需另行檢查。
                  </p>
                  {d.analysis.quality.map((q) => (
                    <div key={q.number} className={r.question}>
                      <strong>{d.questions[q.number - 1].title}</strong>
                      <p>{q.summary}</p>
                      {q.notes.map((x) => (
                        <p key={x}>{x}</p>
                      ))}
                    </div>
                  ))}
                </details>
                <QuestionDesk key={d.revision} d={d} />
              </section>
              <Composition d={d} apply={setBenchmark} benchmark={benchmark} />
              {c && (
                <div className={r.box}>
                  <h3>交叉分析與檢定</h3>
                  <p className={s.note}>建議方法 · {d.guide.method}</p>
                  <div className={r.tools}>
                    {(['x', 'y'] as const).map((axis, i) => (
                      <label key={axis}>
                        {i ? '結果題' : '分組或預測題'}
                        <select
                          value={c[axis]}
                          onChange={(e) => {
                            const n = Number(e.target.value),
                              other = i ? c.x : c.y;
                            setPair(n === other ? [c.y, c.x] : i ? [c.x, n] : [n, c.y]);
                          }}
                        >
                          {axes.map((t) => (
                            <option key={t.number} value={t.number}>
                              Q{t.number} {t.title}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                  <p className={s.hint}>
                    兩題單選檢查類別關聯。單選搭量尺比較組別平均。兩題量尺計算相關及線性迴歸。
                  </p>
                  <div className={r.grid} tabIndex={0} role="region" aria-label="交叉次數表">
                    <table>
                      <thead>
                        <tr>
                          <th>
                            Q{c.x} ＼ Q{c.y}
                          </th>
                          <th>人數</th>
                          {d.questions[c.y - 1].options.map((o, i) => (
                            <th key={i}>{o.label}</th>
                          ))}
                          {d.questions[c.y - 1].kind === 'scale' && <th>平均</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {c.matrix.map((row, i) => (
                          <tr key={i}>
                            <th>{d.questions[c.x - 1].options[i].label}</th>
                            <td>{c.totals[i]}</td>
                            {row.map((v, j) => (
                              <td key={j}>{v}</td>
                            ))}
                            {d.questions[c.y - 1].kind === 'scale' && <td>{c.means[i] ?? '—'}</td>}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {numeric.length >= 2 && (
                    <fieldset className={r.checks}>
                      <legend>量表信度</legend>
                      <p className={s.hint}>勾選 2 到 20 道同一概念、同方向的量尺題，僅納入完整作答。</p>
                      {numeric.map((t) => (
                        <label key={t.number}>
                          <input
                            type="checkbox"
                            disabled={!scales.includes(t.number) && scales.length >= 20}
                            checked={scales.includes(t.number)}
                            onChange={(e) => {
                              choose(
                                e.target.checked
                                  ? [...scales, t.number]
                                  : scales.filter((n) => n !== t.number),
                              );
                              if (!e.target.checked) reverseScores(reverse.filter((n) => n !== t.number));
                            }}
                          />
                          Q{t.number} {t.title}
                        </label>
                      ))}
                      {scales.length >= 2 && (
                        <details>
                          <summary className={s.back}>反向題與計分方向</summary>
                          <p>只調整信度計算，其他統計仍採原始分數。</p>
                          {scales.map((n) => (
                            <label key={n}>
                              <input
                                type="checkbox"
                                checked={reverse.includes(n)}
                                onChange={(ev) =>
                                  reverseScores(
                                    ev.target.checked ? [...reverse, n] : reverse.filter((v) => v !== n),
                                  )
                                }
                              />
                              Q{n} 反向計分
                            </label>
                          ))}
                        </details>
                      )}
                    </fieldset>
                  )}
                </div>
              )}
              <div className={r.findings}>
                <h3>
                  {scopes[d.scope]} · {d.total} 份
                </h3>
                {d.guide.warnings.map((v) => (
                  <p key={v} className={s.hint}>
                    {v}
                  </p>
                ))}
                {d.findings.map((v, i) => (
                  <p key={i}>{v}</p>
                ))}
              </div>
              {!!d.questions.length && (
                <Insights
                  key={d.revision}
                  total={d.total}
                  base={base}
                  scope={scope}
                  study={params}
                  revision={d.revision}
                  attach={attach}
                />
              )}
              <p className={s.hint}>
                比例以每題有作答人數為分母。複選及文字主題可重複計入不同選項。主題為本地關鍵字分類，請抽樣複核。
              </p>
              {d.questions.map((t) => (
                <QuestionChart q={t} key={t.number} />
              ))}
            </>
          )}
        </>
      )}
    </section>
  );
}

function MethodGuide({
  axes,
  apply,
}: {
  axes: Question[];
  apply: (intent: string, pair: number[], ids: number[]) => void;
}) {
  const [intent, setIntent] = useState('means');
  const numeric = axes.filter((q) => q.kind === 'scale').map((q) => q.number);
  const groups = axes.filter((q) => q.kind === 'single').map((q) => q.number);
  const choices = [
    {
      id: 'means',
      title: '不同客群的平均評分有差異嗎？',
      method: 'Welch t 檢定或單因子變異數分析',
      goal: 'compare',
      pair: [groups[0], numeric[0]],
      needs: '一題單選與一題量尺',
    },
    {
      id: 'ratio',
      title: '兩個類別的選擇有關聯嗎？',
      method: '卡方獨立性檢定',
      goal: 'compare',
      pair: [groups[0], groups[1]],
      needs: '兩題單選',
    },
    {
      id: 'relate',
      title: '兩項評分會一起升降嗎？',
      method: 'Pearson 相關與簡單線性迴歸',
      goal: 'compare',
      pair: [numeric[0], numeric[1]],
      needs: '兩題量尺',
    },
    {
      id: 'predict',
      title: '哪些因素有助預測評分？',
      method: '多元線性迴歸',
      goal: 'predict',
      pair: [numeric[0], numeric.at(-1)],
      needs: '至少三題量尺',
    },
    {
      id: 'scale',
      title: '一組題目能一致測量同一概念嗎？',
      method: '內部一致性與探索性因素分析',
      goal: 'scale',
      pair: [numeric[0], numeric[1]],
      needs: '至少兩題同一概念的量尺',
    },
    {
      id: 'segment',
      title: '能依評分找出不同客群嗎？',
      method: '標準化 K-means',
      goal: 'segment',
      pair: [numeric[0], numeric[1]],
      needs: '至少兩題量尺',
    },
  ];
  const selected = choices.find((x) => x.id === intent)!;
  const possible = selected.pair.every(Boolean) && (intent !== 'predict' || numeric.length >= 3);
  const ids =
    intent === 'predict'
      ? [...numeric.slice(0, -1).slice(0, 8), numeric.at(-1)!]
      : ['scale', 'segment'].includes(intent)
        ? numeric.slice(0, 9)
        : [];
  return (
    <details className={r.callout}>
      <summary>統計方法選擇精靈</summary>
      <label>
        想回答的問題
        <select value={intent} onChange={(e) => setIntent(e.target.value)}>
          {choices.map((c) => (
            <option value={c.id} key={c.id}>
              {c.title}
            </option>
          ))}
        </select>
      </label>
      <strong>{selected.method}</strong>
      {possible ? (
        <>
          <p>
            建議先採用 Q{(ids.length ? ids : selected.pair).join('、Q')}
            。套用後可在下方調整題號，反向計分會重設。
          </p>
          <button
            type="button"
            className={p.button}
            onClick={() => apply(selected.goal, selected.pair as number[], ids)}
          >
            套用建議題組
          </button>
        </>
      ) : (
        <p>這個方法需要{selected.needs}，目前沒有合適的題組。</p>
      )}
    </details>
  );
}

function Composition({
  d,
  apply,
  benchmark,
}: {
  d: Study;
  apply: (b?: Benchmark) => void;
  benchmark?: Benchmark;
}) {
  const active = !!benchmark,
    b = d.balance,
    w = d.weighting;
  const [n, set] = useState(b?.question);
  const [err, fail] = useState('');
  if (!b) return <p className={s.hint}>{d.guide.bias}</p>;
  const singles = d.questions.filter(
    (q) => q.kind === 'single' && q.options.length >= 2 && q.options.length <= 100,
  );
  const q = singles.find((t) => t.number === n) ?? singles[0];
  return (
    <section className={r.box}>
      <h3>樣本組成與偏差</h3>
      <p>{d.guide.bias}</p>
      <p className={s.hint}>排除未答與未分類。請以可信的母體比例設定目標。比例接近仍無法保證樣本具代表性。</p>
      <div className={r.grid} role="region" aria-label="樣本比例差距" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>Q{b.question}</th>
              <th>樣本 %</th>
              <th>{b.baseline} %</th>
              <th>差距（百分點）</th>
            </tr>
          </thead>
          <tbody>
            {b.rows.map((v, i) => (
              <tr key={i}>
                <th>{v.label}</th>
                <td>{v.actual ?? '—'}</td>
                <td>{v.target ?? '—'}</td>
                <td>{v.gap ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {benchmark && (
        <div className={r.callout}>
          <label>
            樣本加權結果題
            <select
              value={benchmark.outcome ?? ''}
              onChange={(ev) => apply({ ...benchmark, outcome: Number(ev.target.value) || undefined })}
            >
              <option value="">只比較樣本組成</option>
              {d.questions
                .filter(
                  (t) => t.number !== benchmark.question && t.kind !== 'presence' && t.options.length > 0,
                )
                .map((t) => (
                  <option key={t.number} value={t.number}>
                    Q{t.number} {t.title}
                  </option>
                ))}
            </select>
          </label>
          {w && (
            <>
              <strong>
                依 Q{w.group} 分層 · 有效 {w.n} 份，排除 {w.excluded} 份
              </strong>
              {w.range && (
                <>
                  <p>
                    Kish 有效樣本數 {w.effective}，權重範圍 {w.range.join(' 至 ')}。
                  </p>
                  <div className={r.grid} tabIndex={0} role="region" aria-label="加權結果比較">
                    <table>
                      <thead>
                        <tr>
                          <th>Q{w.outcome}</th>
                          <th>原始</th>
                          <th>加權後</th>
                        </tr>
                      </thead>
                      <tbody>
                        {w.values.map((v, i) => (
                          <tr key={i}>
                            <th>{v.label}</th>
                            <td>
                              {v.raw}
                              {w.unit}
                            </td>
                            <td>
                              {v.weighted}
                              {w.unit}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              {w.notes.map((note) => (
                <p key={note} className={s.hint}>
                  {note}
                </p>
              ))}
            </>
          )}
        </div>
      )}
      {active && (
        <button className={s.back} onClick={() => apply()}>
          移除目標比例
        </button>
      )}
      {q && (
        <details className={r.manual}>
          <summary>設定母體目標比例</summary>
          <form
            key={q.number}
            className={r.box}
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              const shares = q.options.map((_, i) => Number(form.get('p' + i)));
              if (Math.abs(shares.reduce((a, b) => a + b, 0) - 100) > 0.00001)
                return fail('目標比例合計須為 100%。');
              fail('');
              apply({ question: q.number, shares });
            }}
          >
            <label>
              比較題目
              <select
                value={q.number}
                onChange={(e) => {
                  set(Number(e.target.value));
                  fail('');
                }}
              >
                {singles.map((t) => (
                  <option key={t.number} value={t.number}>
                    Q{t.number} {t.title}
                  </option>
                ))}
              </select>
            </label>
            {q.options.map((o, i) => (
              <label key={i}>
                {o.label} 目標 %
                <input
                  type="number"
                  required
                  min="0"
                  max="100"
                  step="0.01"
                  name={'p' + i}
                  defaultValue={active && b.question === q.number ? (b.rows[i]?.target ?? '') : ''}
                />
              </label>
            ))}
            {err && <p role="alert">{err}</p>}
            <button className={p.button}>套用目標比例</button>
          </form>
        </details>
      )}
    </section>
  );
}

function respond(d: Study, raw: string): string[] {
  const text = raw.trim().normalize('NFKC'),
    a = d.analysis;
  const ids = [...new Set([...text.matchAll(/(?:q\s*|第\s*)(\d+)/gi)].map((m) => +m[1]))];
  if (ids.some((n) => !d.questions[n - 1])) return ['找不到這個題號，請確認逐題統計。'];
  if (/檢定力|樣本量|還需要|多少份才/.test(text)) return [a.power];
  if (/偏差|代表性|組成/.test(text)) return [d.guide.bias];
  if (/分群|客群/.test(text)) return a.profiles;
  if (/因素|因子分析/.test(text)) return a.factors;
  if (/多元|預測因子/.test(text)) return a.model;
  if (/顯著|差異|相關|方法|交叉|關聯|檢定/.test(text)) {
    if (ids.some((n) => n !== d.cross?.x && n !== d.cross?.y))
      return ['請在下方交叉分析選擇對應的兩道題，再重新提問。'];
    return [d.guide.academic, ...d.findings];
  }
  if (/品質|誘導|問題在哪/.test(text))
    return a.cautions.length ? a.cautions : ['規則未偵測到措辭或分布警示，仍建議人工檢視。'];
  if (ids.length)
    return ids.slice(0, 5).flatMap((n) => {
      const q = d.questions[n - 1];
      return [
        a.quality[n - 1].summary,
        ...a.quality[n - 1].notes,
        ...(q.kind !== 'scale'
          ? q.options.map((o) => o.label + ' · ' + o.count + ' 人（' + (o.percent ?? '—') + '%）')
          : []),
      ];
    });
  if (/漏|未填|缺失/.test(text)) {
    const max = Math.max(...d.questions.map((q) => q.missing));
    return max
      ? d.questions
          .filter((q) => q.missing === max)
          .map((q) => 'Q' + q.number + ' 未填 ' + max + ' 份，含可能未顯示的題目。')
      : ['本批樣本各題皆有作答。'];
  }
  if (/樣本|幾份|多少份/.test(text)) return [scopes[d.scope] + ' ' + d.total + ' 份。'];
  if (/建議|行動/.test(text)) return [d.guide.business, a.route];
  return ['目前可查詢題號、缺漏、偏差、檢定、迴歸與分群。請附上題號或選用範例。'];
}
function QuestionDesk({ d }: { d: Study }) {
  const [value, change] = useState(''),
    [answers, show] = useState<string[]>([]);
  const ask = (text: string) => {
    change(text);
    show(respond(d, text));
  };
  return (
    <div className={r.findings}>
      <h3>問這份報告</h3>
      <p className={s.hint}>依目前樣本與分析設定在裝置上查詢，不傳送問題或扣除 AI 額度。</p>
      <form
        className={r.tools}
        onSubmit={(e) => {
          e.preventDefault();
          ask(value);
        }}
      >
        <label>
          統計問題
          <input
            value={value}
            maxLength={150}
            onChange={(e) => {
              change(e.target.value);
              show([]);
            }}
            placeholder="例如 Q1 的分布如何？"
          />
        </label>
        <button disabled={!value.trim()} className={p.primary}>
          查詢結果
        </button>
      </form>
      <div className={s.row}>
        {['哪題漏答最多？', '差異顯著嗎？', '樣本有偏差嗎？'].map((x) => (
          <button key={x} className={s.back} onClick={() => ask(x)}>
            {x}
          </button>
        ))}
      </div>
      <div role="status">
        {answers.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
      </div>
    </div>
  );
}
