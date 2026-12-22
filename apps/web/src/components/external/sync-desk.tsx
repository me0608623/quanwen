'use client';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import s from './center.module.css';
type Status = {
  version: string;
  fields: string[];
  duplicates: number;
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
