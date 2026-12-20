'use client';
import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { extractApiError } from '@/lib/extract-error';
import { action, card, day, field, outline, useGrowth } from './common';

type Offer = {
  name: string;
  enterprise: string;
  version: number;
  purpose: string;
  eligible: boolean;
  consent: string | null;
};
type Consent = { id: string; createdAt: string; expiresAt: string; purpose: string; name: string };
type Campaign = { id: string; title: string; enabled: boolean; total: number };
const err = (e: unknown) => (
  <p role="alert" className="text-red-700">
    {extractApiError(e)}
  </p>
);

export function LeadOffer({ survey }: { survey: string }) {
  const q = useGrowth<{ offer: Offer | null }>('offers/' + survey, survey);
  const [consent, setConsent] = useState(false);
  const [contact, setContact] = useState('');
  const info = q.data?.offer;
  const grant = useMutation({
    mutationFn: async () => {
      if (!info || !consent || !contact.trim()) return;
      await api.post('/growth/offers/' + survey, {
        enterprise: info.enterprise,
        name: info.name,
        version: info.version,
        consent,
        contact: contact.trim(),
      });
      setConsent(false);
      setContact('');
      await q.refetch();
    },
  });
  useEffect(() => {
    if (!info || info.eligible || info.consent) return;
    const timer = setInterval(() => void q.refetch(), 6000);
    const end = setTimeout(() => clearInterval(timer), 60000);
    return () => {
      clearInterval(timer);
      clearTimeout(end);
    };
  }, [info, q.refetch]);
  if (!info) return null;
  return (
    <section className={card + ' mx-auto my-4 max-w-lg text-left'}>
      <h2 className="text-base font-bold text-slate-950">{info.name} · 自願聯絡</h2>
      {info.consent ? (
        <p role="status">
          已授權。你可以到
          <Link href="/growth#consents" className="font-semibold text-teal-800 underline">
            聯絡授權管理
          </Link>
          隨時撤回。
        </p>
      ) : !info.eligible ? (
        <p>
          品質審核通過後，可回到這裡選擇是否留下聯絡方式。
          <button className="min-h-11 underline" onClick={() => q.refetch()}>
            更新資格
          </button>
        </p>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            grant.mutate();
          }}
        >
          <p>{info.purpose} 不提供也能照常領取符合資格的獎勵與優惠券。資料獨立存放，不會附在答卷或匯出檔。</p>
          <label className="block font-semibold">
            電子郵件或手機號碼
            <input
              type="text"
              autoComplete="off"
              className={field}
              required
              maxLength={160}
              placeholder="電子郵件或 09 開頭的 10 碼手機"
              value={contact}
              onChange={(e) => setContact(e.target.value)}
            />
          </label>
          <label className="flex items-start gap-2">
            <input
              className="mt-1 size-4 shrink-0"
              type="checkbox"
              checked={consent}
              required
              onChange={(e) => setConsent(e.target.checked)}
            />
            我同意提供以上聯絡資料給{info.name}，可在「聯絡授權管理」撤回。聯絡完成、撤回或到期後刪除。
          </label>
          <button className={action} disabled={grant.isPending || !consent || !contact.trim()}>
            同意並提供聯絡方式
          </button>
          {grant.isError && err(grant.error)}
        </form>
      )}
    </section>
  );
}

export function ConsentManager({ id }: { id: string }) {
  const q = useGrowth<Consent[]>('consents', id);
  const revoke = useMutation({
    mutationFn: async (key: string) => {
      await api.post('/growth/consents/' + key + '/withdraw');
      await q.refetch();
    },
  });
  return (
    <section className={card + ' scroll-mt-20'} id="consents">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-950">
        <ShieldCheck size={20} aria-hidden="true" />
        聯絡授權管理
      </h2>
      <p>撤回後，平台會刪除該筆聯絡資料。已領取的獎勵和優惠券不受影響。</p>
      {q.isPending && <p>正在讀取授權紀錄…</p>}
      {q.isError && (
        <button className={outline} onClick={() => q.refetch()}>
          重試載入
        </button>
      )}
      {q.data?.length === 0 && <p>目前沒有有效授權。</p>}
      {q.data?.map((row) => (
        <div key={row.id} className="space-y-2 border-t pt-3">
          <strong>{row.name}</strong>
          <p>{row.purpose}</p>
          <p className="text-xs">
            同意日 {day(row.createdAt)} · 到期日 {day(row.expiresAt)}
          </p>
          <button className={outline} disabled={revoke.isPending} onClick={() => revoke.mutate(row.id)}>
            撤回授權並刪除資料
          </button>
        </div>
      ))}
      {revoke.isError && err(revoke.error)}
      {revoke.isSuccess && <p role="status">已撤回授權並刪除聯絡資料。</p>}
    </section>
  );
}

export function MerchantLeads({ id }: { id: string }) {
  const q = useGrowth<Campaign[]>('campaigns', id);
  const [selected, setSelected] = useState('');
  const current = q.data?.find((x) => x.id === selected) ?? q.data?.[0];
  const toggle = useMutation({
    mutationFn: async (c: Campaign) => {
      await api.post('/growth/campaigns/' + c.id, { enabled: !c.enabled });
      await q.refetch();
    },
  });
  return (
    <section className={card}>
      <h2 className="text-lg font-bold text-slate-950">潛在客戶名單</h2>
      <p>可在已發布的品牌問卷交卷頁邀請填答者留下聯絡方式。每人限聯絡一次，不得轉售或與答案比對。</p>
      {q.isError && (
        <button className={outline} onClick={() => q.refetch()}>
          重試讀取名單
        </button>
      )}
      {q.data?.length === 0 && <p>發布附有優惠券的品牌問卷後，即可在這裡開啟邀請。</p>}
      {current && (
        <>
          <label className="block max-w-full font-medium">
            品牌問卷
            <select className={field} value={current.id} onChange={(e) => setSelected(e.target.value)}>
              {q.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>聯絡邀請{current.enabled ? '已開啟' : '已關閉'}</span>
            <button className={outline} onClick={() => toggle.mutate(current)} disabled={toggle.isPending}>
              {current.enabled ? '關閉聯絡邀請' : '開啟聯絡邀請'}
            </button>
          </div>
          {toggle.isError && err(toggle.error)}
          <LeadList key={current.id} id={current.id} owner={id} />
        </>
      )}
    </section>
  );
}

function LeadList({ id, owner }: { id: string; owner: string }) {
  const q = useGrowth<Consent[]>('campaigns/' + id, owner);
  const [visible, setVisible] = useState<{ id: string; contact: string }>();
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!visible) return;
    const hide = () => setVisible(undefined);
    const timer = setTimeout(hide, 30000);
    document.addEventListener('visibilitychange', hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [visible]);
  const change = useMutation({
    mutationFn: async ({ lead, choice }: { lead: string; choice: string }) => {
      setVisible(undefined);
      setNotice('');
      const { data } = await api.post('/growth/leads/' + lead, { action: choice });
      if (choice === 'reveal') setVisible({ id: lead, contact: data.contact });
      else {
        await q.refetch();
        setNotice('聯絡資料已刪除。');
      }
    },
    onError: () => {
      void q.refetch();
    },
  });
  return (
    <div className="space-y-3 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>有效授權 {q.data?.length ?? 0} 筆</strong>
        <button
          className={outline}
          onClick={() => {
            setVisible(undefined);
            void q.refetch();
          }}
        >
          更新名單
        </button>
      </div>
      {q.isError && <p role="alert">讀取失敗，請更新名單。</p>}
      {q.data?.map((row, i) => (
        <div key={row.id} className="space-y-2 rounded-xl bg-slate-50 p-4">
          <p className="font-medium">
            聯絡授權 {i + 1} · {day(row.expiresAt)} 到期
          </p>
          <p className="text-xs leading-5">{row.purpose}</p>
          {visible?.id === row.id && (
            <p className="select-all break-all font-semibold text-teal-900">{visible.contact}</p>
          )}
          <div className="flex flex-wrap gap-2">
            {visible?.id !== row.id ? (
              <button
                className={outline}
                disabled={change.isPending}
                onClick={() => change.mutate({ lead: row.id, choice: 'reveal' })}
              >
                查看 30 秒
              </button>
            ) : (
              <button className={outline} onClick={() => setVisible(undefined)}>
                隱藏聯絡方式
              </button>
            )}
            <button
              className={outline}
              disabled={change.isPending}
              onClick={() => change.mutate({ lead: row.id, choice: 'contacted' })}
            >
              已聯絡並刪除
            </button>
            <button
              className={outline}
              disabled={change.isPending}
              onClick={() => change.mutate({ lead: row.id, choice: 'remove' })}
            >
              移除資料
            </button>
          </div>
        </div>
      ))}
      {change.isError && err(change.error)}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
