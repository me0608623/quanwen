'use client';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import s from './center.module.css';
type Status = {
  version: string;
  fields: string[];
  duplicates: number;
  repeated?: number;
  altered: number;
  missing: number;
  mapping?: { positions: number[]; ignored: number };
};
type Health = {
  failures: number;
  scanned: string | null;
  state: Status | null;
  outline: null | { number: number; label: string; kind: string }[];
  log: {
    id: string;
    at: string;
    summary: Partial<Status> & {
      status: string;
      rows?: number;
      held?: number;
      accepted?: number;
      message?: string;
    };
  }[];
};
const time = (date: string) => new Date(date).toLocaleString('zh-TW', { hour12: false });
type Incident = {
  issue: string;
  issue_kind: 'missing' | 'altered';
  source_row: number | null;
  detected_at: string;
  seen_at: string | null;
  suffix: string | null;
  paid: boolean;
  verified: boolean;
};
function Conflicts({ url, member }: { url: string; member: string }) {
  const [page, go] = useState(0),
    [error, fail] = useState(''),
    [busy, marking] = useState(false);
  const q = useQuery({
    queryKey: ['external', member, url, 'conflicts', page],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{ items: Incident[]; more: boolean }>(url + '/conflicts', {
        params: { page },
        signal,
      });
      if (
        !Array.isArray(data?.items) ||
        data.items.some(
          (i) => !i || typeof i.issue !== 'string' || !['missing', 'altered'].includes(i.issue_kind),
        )
      )
        throw new Error('來源異動格式錯誤');
      return data;
    },
    refetchInterval: 60000,
    retry: 1,
  });
  async function mark(issue: string) {
    marking(true);
    fail('');
    try {
      await api.post(url + '/conflicts/' + issue + '/acknowledge');
      await q.refetch();
    } catch {
      fail('異動狀態可能已更新，請重新整理。');
    } finally {
      marking(false);
    }
  }
  return (
    <section className={s.sub} aria-label="來源衝突處理">
      <strong>來源衝突處理</strong>
      <p>請比對原表單，還原後補同步。標記已查看只記錄查核進度，不解除暫緩、不改動獎勵。</p>
      {q.isError ? (
        <button className={s.back} onClick={() => void q.refetch()}>
          重新讀取異動
        </button>
      ) : !q.data ? (
        <p>讀取異動中…</p>
      ) : (
        <ol className={s.history}>
          {q.data.items.map((v) => (
            <li key={v.issue}>
              <b>
                {v.issue_kind === 'missing' ? '來源缺漏' : '內容改寫'} · {v.issue.slice(0, 8)}
              </b>
              <p>
                {time(v.detected_at)}
                {v.source_row ? ' · 上次所在列 ' + v.source_row : ''}
                {v.suffix ? ' · 識別碼末六碼 ' + v.suffix : ''}
              </p>
              <p>
                {v.paid ? '已入帳，保留既有分錄' : v.verified ? '已核對，請查核開獎資格' : '尚未通過核對'}
              </p>
              {v.seen_at ? (
                <p>已查看 · {time(v.seen_at)}</p>
              ) : (
                <button type="button" className={s.back} disabled={busy} onClick={() => void mark(v.issue)}>
                  標記已查看
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      {error && <p role="alert">{error}</p>}
      {(page > 0 || q.data?.more) && (
        <div className={s.row}>
          <button className={s.back} disabled={!page} onClick={() => go(page - 1)}>
            上一批
          </button>
          <span>第 {page + 1} 頁</span>
          <button className={s.back} disabled={!q.data?.more} onClick={() => go(page + 1)}>
            下一批
          </button>
        </div>
      )}
    </section>
  );
}

export function SyncDesk({ member, url, closed }: { member: string; url: string; closed: boolean }) {
  const [open, set] = useState(false);
  const q = useQuery({
    queryKey: ['external', member, url, 'health'],
    enabled: open,
    queryFn: async ({ signal }) => (await api.get<Health>(url + '/health', { signal })).data,
    refetchInterval: open && !closed ? 60000 : false,
    retry: 1,
  });
  const data = q.data,
    state = data?.state;
  return (
    <details onToggle={(e) => set(e.currentTarget.open)} className={s.note}>
      <summary className={s.back}>同步紀錄與來源檢查</summary>
      {open &&
        (!data ? (
          q.isError ? (
            <button onClick={() => void q.refetch()}>讀取失敗，重新載入</button>
          ) : (
            <p>讀取中…</p>
          )
        ) : (
          <div className={s.sub}>
            {data.failures > 0 && (
              <p role="alert">
                已連續失敗 {data.failures}{' '}
                次。請檢查權限與欄名，修正後按「補同步全部回覆」。暫時性錯誤最多間隔 60 分鐘重試。
              </p>
            )}
            {state ? (
              <>
                <strong>版本 {state.version}</strong>
                {data.scanned && <p>最近完整掃描 · {time(data.scanned)}</p>}
                {state.mapping && (
                  <p>
                    回覆編號、識別碼、交卷時間依序對應第 {state.mapping.positions.join('、')} 欄。已排除{' '}
                    {state.mapping.ignored} 個附加欄位。
                  </p>
                )}
                <p>
                  已改寫 {state.altered} 筆 · 未找到 {state.missing} 筆 · 本頁重複編號或識別碼{' '}
                  {state.duplicates} 次
                </p>
                {!!state.repeated && (
                  <p>跨頁比對發現 {state.repeated} 筆重複使用識別碼的回覆，重複作答不會再次發獎。</p>
                )}
                {(state.altered > 0 || state.missing > 0) && <Conflicts member={member} url={url} />}
                {state.fields.length > 0 && (
                  <p>與初次連線不同 · {state.fields.join('、')}。請先還原題目，再重新同步。</p>
                )}
                {(state.altered > 0 || state.missing > 0) && (
                  <p>保留首次紀錄，已發獎勵不自動追回。變動中的待核對回覆須先還原並補同步。</p>
                )}
              </>
            ) : (
              <p>
                {closed
                  ? '這項活動結算前沒有可供比對的掃描紀錄。'
                  : '等待首次掃描。舊活動從第一次完成比對時建立基準。'}
              </p>
            )}
            {!!data.outline?.length && (
              <details>
                <summary>首次辨識的題目（{data.outline.length}）</summary>
                {data.outline.map((q) => (
                  <p key={q.number}>
                    Q{q.number} ·{' '}
                    {
                      (
                        {
                          single: '單選',
                          multi: '複選／主題',
                          scale: '量尺',
                          presence: '答題狀態',
                        } as Record<string, string>
                      )[q.kind]
                    }{' '}
                    · {q.label}
                  </p>
                ))}
              </details>
            )}
            <strong>最近紀錄（最多 40 筆）</strong>
            <ol className={s.history}>
              {data.log.map(({ id, at, summary: m }) => (
                <li key={id}>
                  <b>{m.status}</b> · {time(at)}
                  {m.version && (
                    <p>
                      讀取 {m.rows} 筆 · 通過 {m.accepted} · 暫緩 {m.held} · {m.version}
                    </p>
                  )}
                  {m.fields?.length ? <p>{m.fields.join('、')}</p> : null}
                  {m.message && <p>{m.message}</p>}
                </li>
              ))}
            </ol>
          </div>
        ))}
    </details>
  );
}
