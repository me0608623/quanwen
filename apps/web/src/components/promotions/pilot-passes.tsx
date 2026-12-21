'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/datetime';
import { extractApiError } from '@/lib/extract-error';
import { field } from './enterprise';
import { primary, secondary } from './pilot-common';

const path = '/promotions/pilot-passes';
const normalize = (str: string) => str.toUpperCase().replace(/[\s-]/g, '');
const grouped = (str: string) => str.match(/.{1,4}/g)?.join('-') ?? '';
const card = 'rounded-xl border border-teal-200 bg-teal-50/60 p-3 text-sm text-slate-800';
const keyStyle = 'select-all break-all font-mono text-base font-bold text-teal-950';

function Copy({ value }: { value: string }) {
  const [note, setNote] = useState('複製');
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <code className={keyStyle}>{grouped(value)}</code>
      <button
        type="button"
        className={secondary}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(grouped(value));
            setNote('已複製');
          } catch {
            setNote('請長按選取複製');
          }
        }}
      >
        {note}
      </button>
    </div>
  );
}

export function TesterPass() {
  const [alias, setAlias] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [survey, setSurvey] = useState('');
  const cache = useQueryClient();
  async function act(kind: 'identity' | 'claim') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (kind === 'identity') setAlias((await api.post(path + '/identity', {})).data.alias);
      else {
        const { data } = await api.post(path + '/claim', { code });
        setSurvey(data.surveyId);
        setCode('');
        void cache.invalidateQueries({ queryKey: ['tasks'] });
      }
    } catch (e) {
      setError(extractApiError(e, '暫時無法確認邀請，請稍後再試。'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className={card}>
      <summary className="cursor-pointer font-semibold text-teal-900">
        <KeyRound size={17} className="mx-1 inline" />
        封閉試填 · 輸入邀請碼
      </summary>
      <div className="mt-3 space-y-3">
        <p>將試填代號交給邀請你的店家。店家只會看到代號，無須提供姓名或信箱。</p>
        {alias ? (
          <Copy value={alias} />
        ) : (
          <button type="button" className={secondary} disabled={busy} onClick={() => act('identity')}>
            取得我的試填代號
          </button>
        )}
        <form
          className="border-t border-teal-200 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (/^[A-F0-9]{20}$/.test(code)) void act('claim');
          }}
        >
          <label>
            店家提供的邀請碼
            <input
              className={field + ' font-mono'}
              aria-label="封閉試填邀請碼"
              placeholder="輸入或貼上 20 碼"
              autoComplete="off"
              maxLength={30}
              value={code}
              onChange={(e) => {
                setCode(normalize(e.target.value));
                setSurvey('');
                setError('');
              }}
            />
          </label>
          <button className={primary + ' mt-2'} disabled={busy || !/^[A-F0-9]{20}$/.test(code)}>
            加入封閉試填
          </button>
        </form>
        {error && (
          <p role="alert" className="text-red-800">
            {error}
          </p>
        )}
        {survey && (
          <div role="status">
            <p>已加入。填答仍須符合問卷受眾與名額限制。</p>
            <Link className={primary + ' mt-2'} href={'/tasks/' + survey}>
              開啟試填問卷
            </Link>
          </div>
        )}
      </div>
    </details>
  );
}

type Entry = {
  id: string;
  alias: string;
  expiresAt: string;
  state: 'waiting' | 'expired' | 'claimed';
};
export function IssuePass({ id }: { id: string }) {
  const url = path + '/' + id;
  const [alias, setAlias] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Entry & { code: string }>();
  const list = useQuery({
    queryKey: ['merchant-pilot', 'passes', id],
    queryFn: async () => (await api.get<Entry[]>(url)).data,
  });
  async function act(passId?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (passId) {
        await api.post(url + '/cancel', { passId });
        if (result?.id === passId) setResult(undefined);
      } else {
        const { data } = await api.post(url + '/issue', { alias });
        setResult({ ...data, alias });
        setAlias('');
      }
    } catch (e) {
      setError(extractApiError(e, '請檢查代號或稍後重試。'));
    } finally {
      setBusy(false);
      void list.refetch();
    }
  }
  const entries = Array.isArray(list.data) ? list.data : [];
  return (
    <section aria-label="邀請試填" className={card + ' space-y-3'}>
      <h3 className="font-semibold text-teal-950">封閉試填 · 邀請填答者</h3>
      <p>
        請對方從「填問卷賺獎勵」取得試填代號。每組邀請碼限指定帳號使用一次，最長保留 7 天，額滿即停止收件。
      </p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (/^[0-9A-F]{12}$/.test(alias)) void act();
        }}
      >
        <label className="min-w-0 grow">
          試填代號
          <input
            aria-label="填答者試填代號"
            className={field + ' font-mono'}
            autoComplete="off"
            placeholder="12 碼"
            maxLength={18}
            value={alias}
            onChange={(e) => {
              setAlias(normalize(e.target.value));
              setError('');
            }}
          />
        </label>
        <button className={primary} disabled={busy || !/^[0-9A-F]{12}$/.test(alias)}>
          產生邀請碼
        </button>
      </form>
      {error && (
        <p role="alert" className="text-red-800">
          {error}
        </p>
      )}
      {result && (
        <div role="status" className="space-y-1 rounded-lg bg-white p-3">
          <p>請將以下邀請碼私下交給 {grouped(result.alias)}，離開後無法再次查看。</p>
          <Copy key={result.id} value={result.code} />
          <p>有效至 {formatDateTime(result.expiresAt)}</p>
          <button className={secondary} onClick={() => setResult(undefined)}>
            隱藏邀請碼
          </button>
        </div>
      )}
      <details>
        <summary className="cursor-pointer py-2">
          邀請紀錄 · 已加入 {entries.filter((x) => x.state === 'claimed').length} 人，待使用{' '}
          {entries.filter((x) => x.state === 'waiting').length} 人
        </summary>
        <button className={secondary} disabled={list.isFetching} onClick={() => list.refetch()}>
          更新邀請紀錄
        </button>
        {entries.map((item) => (
          <div
            key={item.id}
            className="flex flex-wrap items-center justify-between gap-2 border-t border-teal-200 py-2"
          >
            <span>
              {grouped(item.alias)} ·{' '}
              {{ waiting: '待使用', expired: '已過期', claimed: '已加入' }[item.state]}
            </span>
            {item.state === 'waiting' && (
              <button type="button" className={secondary} disabled={busy} onClick={() => act(item.id)}>
                取消邀請碼
              </button>
            )}
          </div>
        ))}
      </details>
      {list.isError && <p role="alert">邀請紀錄暫時無法讀取。</p>}
    </section>
  );
}
